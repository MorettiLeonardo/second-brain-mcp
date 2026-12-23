import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { AuthorizationError, authorizationErrorRedirect, CimdFetchError } from "@cloudflare/workers-oauth-provider";
import {
  type ArgumentsHost,
  BadRequestException,
  Body,
  Catch,
  Controller,
  type ExceptionFilter,
  ForbiddenException,
  Get,
  Header,
  HttpException,
  Post,
  Redirect,
  Req,
  Res,
  UseFilters,
} from "@nestjs/common";
import { env } from "cloudflare:workers";
import { z } from "zod";
import { config } from "../config.ts";
import { authorizationServer } from "./authorization-server.ts";
import { consentPage } from "./consent-page.ts";
import { githubSignInUrl, githubUserId } from "./github.ts";

// Where the owner's browser, and with it access, may be sent: apps on their computer, and the
// fixed callbacks of Claude and ChatGPT. Anyone can publish an app, so its own list is not enough.
const ALLOWED_REDIRECTS = [
  /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?(\/|$)/,
  /^https:\/\/claude\.(ai|com)\/api\/mcp\/auth_callback$/,
  /^https:\/\/chatgpt\.com\/connector(_platform_oauth_redirect|\/oauth\/[\w-]+)$/,
];
const isAllowedRedirect = (uri = "") => ALLOWED_REDIRECTS.some((allowed) => allowed.test(uri));

const consentForm = z.object({ handle: z.string(), decision: z.enum(["approve", "deny"]) });

/** A person reads these errors in a browser, so they are plain text. */
@Catch(AuthorizationError, CimdFetchError, HttpException)
class SignInErrorFilter implements ExceptionFilter {
  catch(error: AuthorizationError | CimdFetchError | HttpException, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<ServerResponse>();
    if (error instanceof AuthorizationError && error.redirectTo && isAllowedRedirect(error.redirectUri)) {
      res.writeHead(302, { Location: error.redirectTo }).end();
      return;
    }
    const status = error instanceof HttpException ? error.getStatus() : 400;
    const message =
      error instanceof AuthorizationError
        ? (error.description ?? "This sign-in request is not valid.")
        : error instanceof CimdFetchError
          ? "This app could not be verified."
          : error.message;
    res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" });
    res.end(`${message}\n\nTo try again, start from your app.`);
  }
}

/**
 * Signs in the owner: consent page, then GitHub, then an authorization code for the app.
 * The OAuth library keeps the request on the server between steps and ties each step to the
 * browser with a cookie, so a step can't be forged, replayed or continued elsewhere.
 */
@Controller()
@UseFilters(SignInErrorFilter)
export class AuthController {
  private readonly oauth = authorizationServer.getOAuthApi(env);

  @Get("authorize")
  @Header("Content-Type", "text/html; charset=utf-8")
  async askConsent(@Req() req: IncomingMessage, @Res({ passthrough: true }) res: ServerResponse) {
    const request = await this.oauth.parseAuthRequest(webRequest(req));
    const app = await this.oauth.describeConsent(request);
    if (!isAllowedRedirect(app.redirectUri)) {
      throw new ForbiddenException(`This server does not send access to ${app.redirectHost}.`);
    }
    const { handle, headers } = await this.oauth.beginConsent(request);
    // form-action is left out on purpose: browsers apply it to the redirects that follow the form.
    headers.set("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'");
    sendHeaders(res, headers);
    return consentPage(app, handle);
  }

  @Post("authorize")
  @Redirect()
  async answerConsent(
    @Req() req: IncomingMessage,
    @Res({ passthrough: true }) res: ServerResponse,
    @Body() body: unknown,
  ) {
    const form = consentForm.safeParse(body);
    if (!form.success) throw new BadRequestException("This form is not valid.");

    if (form.data.decision === "deny") {
      const denied = await this.oauth.denyConsent(webRequest(req), form.data.handle);
      sendHeaders(res, denied.headers);
      return { url: denied.redirectTo };
    }
    const approved = await this.oauth.approveConsent(webRequest(req), form.data.handle);
    const verifier = randomBytes(32).toString("base64url");
    const upstream = await this.oauth.beginUpstream(approved.request, { data: verifier, headers: approved.headers });
    sendHeaders(res, upstream.headers);
    return { url: githubSignInUrl(upstream.state, verifier) };
  }

  @Get("callback")
  @Redirect()
  async finishSignIn(@Req() req: IncomingMessage, @Res({ passthrough: true }) res: ServerResponse) {
    const callback = webRequest(req);
    const { request, data: verifier, headers } = await this.oauth.finishUpstream<string>(callback);
    sendHeaders(res, headers);

    const code = new URL(callback.url).searchParams.get("code");
    if (!code) return { url: authorizationErrorRedirect(request, "access_denied") }; // cancelled at GitHub

    const userId = await githubUserId(code, verifier);
    if (userId !== config.OWNER_GITHUB_ID) throw new ForbiddenException("These notes belong to someone else.");

    const { redirectTo } = await this.oauth.completeAuthorization({
      request,
      userId,
      metadata: {},
      scope: request.scope,
      props: {},
    });
    return { url: redirectTo };
  }
}

/** The OAuth library takes web requests. It needs the URL and the cookies. */
function webRequest(req: IncomingMessage) {
  return new Request(config.PUBLIC_URL + req.url, { headers: { Cookie: req.headers.cookie ?? "" } });
}

function sendHeaders(res: ServerResponse, headers: Headers) {
  headers.forEach((value, name) => res.appendHeader(name, value));
}
