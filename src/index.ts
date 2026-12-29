import "reflect-metadata";
import { OAuthResourceServer } from "@cloudflare/workers-oauth-provider";
import { NestFactory } from "@nestjs/core";
import { httpServerHandler } from "cloudflare:node";
import { AppModule } from "./app.module.ts";
import { authorizationServer, MCP_URL } from "./auth/authorization-server.ts";
import { config } from "./config.ts";
import { McpService } from "./mcp/mcp.service.ts";
import { MeaningIndex } from "./notes/meaning-index.ts";

const MAX_TOKEN_REQUEST_BYTES = 100_000;

// Runs once when Cloudflare starts the Worker, not on every request.
const app = await NestFactory.create(AppModule, {
  logger: ["error", "warn"],
  abortOnError: false, // throw instead of ending the process, which Workers don't have
});
await app.init();
const nest = httpServerHandler(app.getHttpServer());

const mcp = new OAuthResourceServer({
  resourceMetadata: { resource: MCP_URL, authorization_servers: [config.PUBLIC_URL] },
  validateToken: (env) => async (resource, token) => {
    const access = await authorizationServer.validateToken(resource, token, env);
    // The owner and the revoked apps are checked on every request, so a change applies at once.
    if (access?.userId !== config.OWNER_GITHUB_ID) return null;
    const grantId = token.split(":")[1]; // tokens are user:grant:secret
    const revoked = await env.DB.prepare("SELECT 1 FROM revoked_access WHERE grant_id = ?").bind(grantId).first();
    return revoked ? null : access;
  },
  handler: app.get<McpService>(McpService),
});

export default {
  fetch(request, env, ctx) {
    const { origin, pathname } = new URL(request.url);
    // Answers only at its own address. That also refuses plain HTTP once deployed.
    if (origin !== config.PUBLIC_URL) return new Response(`This server is at ${config.PUBLIC_URL}\n`, { status: 404 });
    if (/^\/(mcp|\.well-known\/oauth-protected-resource)(\/|$)/.test(pathname)) return mcp.fetch(request, env, ctx);
    if (/^\/(oauth|\.well-known)\//.test(pathname)) {
      // The library reads the whole body, whatever its size. The other routes have limits of their own.
      const length = Number(request.headers.get("Content-Length") ?? Infinity);
      if (request.body && length > MAX_TOKEN_REQUEST_BYTES) return new Response(null, { status: 413 });
      return authorizationServer.fetch(request, env, ctx);
    }
    return nest.fetch!(request, env, ctx);
  },
  // Finishes what the update after a change could not: long notes, and anything that failed.
  async scheduled() {
    await app.get<MeaningIndex>(MeaningIndex).sync("any");
  },
} satisfies ExportedHandler<Env>;
