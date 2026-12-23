import { createHash } from "node:crypto";
import { BadGatewayException } from "@nestjs/common";
import { z } from "zod";
import { config } from "../config.ts";

const CALLBACK_URL = `${config.PUBLIC_URL}/callback`;

/** Requests no scopes, so GitHub only confirms who the person is. */
export function githubSignInUrl(state: string, verifier: string) {
  const query = new URLSearchParams({
    client_id: config.GITHUB_CLIENT_ID,
    redirect_uri: CALLBACK_URL,
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
    allow_signup: "false",
  });
  return `https://github.com/login/oauth/authorize?${query}`;
}

/** Returns the numeric ID of the account that signed in. The GitHub token is used once and dropped. */
export async function githubUserId(code: string, verifier: string) {
  const { access_token } = await fetchJson(
    z.object({ access_token: z.string() }),
    new Request("https://github.com/login/oauth/access_token", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json" },
      body: JSON.stringify({
        client_id: config.GITHUB_CLIENT_ID,
        client_secret: config.GITHUB_CLIENT_SECRET,
        redirect_uri: CALLBACK_URL,
        code,
        code_verifier: verifier,
      }),
    }),
  );
  const user = await fetchJson(
    z.object({ id: z.number().int() }),
    new Request("https://api.github.com/user", {
      headers: { Accept: "application/json", Authorization: `Bearer ${access_token}`, "User-Agent": "second-brain-mcp" },
    }),
  );
  return String(user.id);
}

// GitHub reports some failures with status 200, so the shape of the answer decides.
async function fetchJson<T>(schema: z.ZodType<T>, request: Request) {
  const response = await fetch(request);
  const body: any = await response.json().catch(() => null);
  const parsed = schema.safeParse(body);
  if (parsed.success) return parsed.data;
  // The code names what to fix, such as incorrect_client_credentials.
  console.error(`GitHub refused the sign-in: status ${response.status}, ${body?.error ?? "no error code"}`);
  throw new BadGatewayException("GitHub could not confirm who you are.");
}
