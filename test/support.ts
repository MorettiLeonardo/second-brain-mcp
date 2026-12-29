import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import {
  Client,
  type ClientOptions,
  type OAuthClientProvider,
  StreamableHTTPClientTransport,
  UnauthorizedError,
} from "@modelcontextprotocol/client";
import { createTestHarness } from "wrangler";

export const ORIGIN = "https://notes.test";
export const MCP_URL = `${ORIGIN}/mcp`;
export const OWNER = 42;
export const STRANGER = 666;

/** The metadata document of the app that connects. Tests change it to play other apps. */
export const app = {
  client_id: "https://app.example/client.json",
  client_name: "Test App",
  redirect_uris: ["http://localhost/callback"],
  token_endpoint_auth_method: "none",
};

export const workerConfig = (secrets: Record<string, string> = {}) => ({
  configPath: "./wrangler.jsonc",
  secrets: {
    PUBLIC_URL: ORIGIN,
    OWNER_GITHUB_ID: String(OWNER),
    GITHUB_CLIENT_ID: "github-app",
    GITHUB_CLIENT_SECRET: "github-secret",
    ...secrets,
  },
  bindingOverrides: { AI: "cloudflare-ai", VECTORS: "cloudflare-ai" },
});

const cloudflareAi = { config: { name: "cloudflare-ai", main: "./test/cloudflare-ai.ts", compatibility_date: "2026-12-01" } };

// Runs the bundle that would be deployed, in the Workers runtime, with a temporary database.
const server = createTestHarness({ workers: [workerConfig(), cloudflareAi] });
export const worker = server.getWorker<Env>();
export const fetchWorker = worker.fetch as unknown as typeof fetch;

export async function start() {
  await server.listen();
  await worker.applyD1Migrations("DB");
}
export const stop = () => server.close();
export const logs = () => server.getLogs().map((entry) => entry.message).join("\n");
export const changeOwner = (owner: number) => server.update({ workers: [workerConfig({ OWNER_GITHUB_ID: String(owner) }), cloudflareAi] });

/** What Vectorize holds. The path can also make the stand-in fail, recover, or bring old vectors back. */
export async function vectors(path = "/", ids?: string[]) {
  const response = await server.getWorker("cloudflare-ai").fetch(`http://ai.test${path}`, {
    ...(ids && { method: "POST", body: JSON.stringify(ids) }),
  });
  return (await response.json()) as { ids: string[]; largestRequest: number };
}

// ---------- The outside world. Everything the Worker fetches ends up here. ----------

const githubCodes = new Map<string, { user: number; challenge: string | null }>();

globalThis.fetch = async (input, init) => {
  const request = new Request(input, init);
  if (request.url === app.client_id) return Response.json(app);
  if (request.url === "https://github.com/login/oauth/access_token") {
    const body = (await request.json()) as Record<string, string>;
    const issued = githubCodes.get(body.code);
    githubCodes.delete(body.code);
    const challenge = createHash("sha256").update(body.code_verifier).digest("base64url");
    // GitHub answers 200 even when it refuses.
    if (body.client_secret !== "github-secret" || !issued || issued.challenge !== challenge) {
      return Response.json({ error: "bad_verification_code" });
    }
    return Response.json({ access_token: `token-of-${issued.user}` });
  }
  if (request.url === "https://api.github.com/user") {
    return Response.json({ id: Number(request.headers.get("Authorization")?.split("token-of-")[1]), login: "someone" });
  }
  throw new Error(`Tests must not reach the internet: ${request.url}`);
};

/** The person signs in at GitHub, which sends them back with a code. */
export function signInAtGitHub(location: string | null, user: number) {
  assert.ok(location);
  const url = new URL(location);
  assert.equal(url.origin + url.pathname, "https://github.com/login/oauth/authorize");
  const code = randomUUID();
  githubCodes.set(code, { user, challenge: url.searchParams.get("code_challenge") });
  return `${url.searchParams.get("redirect_uri")}?${new URLSearchParams({ code, state: url.searchParams.get("state")! })}`;
}

// ---------- The person's browser ----------

export class Browser {
  private cookies = new Map<string, string>();

  async open(url: string | URL, form?: Record<string, string>) {
    const response = await fetchWorker(String(url), {
      redirect: "manual",
      headers: { Cookie: [...this.cookies].map(([name, value]) => `${name}=${value}`).join("; ") },
      ...(form && { method: "POST", body: new URLSearchParams(form) }),
    });
    for (const cookie of response.headers.getSetCookie()) {
      const [, name, value] = /^([^=]+)=([^;]*)/.exec(cookie)!;
      this.cookies.set(name, value);
    }
    return response;
  }

  /** Opens the consent page and returns the hidden value its form would send. */
  async openConsent(url: string | URL) {
    const page = await this.open(url);
    const html = await page.text();
    assert.equal(page.status, 200, html);
    return { page, html, handle: /name="handle" value="([^"]+)"/.exec(html)![1] };
  }

  /** Goes through the whole sign-in and returns the last answer, which redirects to the app. */
  async signIn(url: string | URL, user = OWNER) {
    const { handle } = await this.openConsent(url);
    const approved = await this.open(url, { handle, decision: "approve" });
    return this.open(signInAtGitHub(approved.headers.get("Location"), user));
  }
}

/** What an app would open in the browser to ask for access. An empty change leaves the parameter out. */
export function authorizeUrl(changes: Record<string, string> = {}) {
  const parameters = {
    response_type: "code",
    client_id: app.client_id,
    redirect_uri: "http://localhost:3456/callback",
    state: "app-state",
    code_challenge: createHash("sha256").update("app-verifier").digest("base64url"),
    code_challenge_method: "S256",
    resource: MCP_URL,
    ...changes,
  };
  return `${ORIGIN}/authorize?${new URLSearchParams(Object.entries(parameters).filter(([, value]) => value))}`;
}

/** Connects the official MCP client: discovery, consent, GitHub, token exchange, first call. */
export async function connect(options?: ClientOptions) {
  const saved: { url?: URL; verifier?: string; client?: any; tokens?: any; discovery?: any } = {};
  const authProvider: OAuthClientProvider = {
    redirectUrl: "http://localhost:3456/callback",
    clientMetadataUrl: app.client_id,
    clientMetadata: { client_name: app.client_name, redirect_uris: app.redirect_uris },
    clientInformation: () => saved.client,
    saveClientInformation: (client) => void (saved.client = client),
    tokens: () => saved.tokens,
    saveTokens: (tokens) => void (saved.tokens = tokens),
    redirectToAuthorization: (url) => void (saved.url = url),
    saveCodeVerifier: (verifier) => void (saved.verifier = verifier),
    codeVerifier: () => saved.verifier!,
    saveDiscoveryState: (state) => void (saved.discovery = state),
    discoveryState: () => saved.discovery,
  };
  const transport = () => new StreamableHTTPClientTransport(new URL(MCP_URL), { authProvider, fetch: fetchWorker });

  const refused = transport();
  await assert.rejects(new Client({ name: "test", version: "1" }, options).connect(refused), UnauthorizedError);
  const callback = await new Browser().signIn(saved.url!);
  await refused.finishAuth(new URL(callback.headers.get("Location")!).searchParams);

  const client = new Client({ name: "test", version: "1" }, options);
  await client.connect(transport());
  return { client, saved };
}

/** Calls a tool and returns its text. Expects success unless told otherwise. */
export async function call(client: Client, name: string, args: Record<string, unknown> = {}, expectError = false) {
  const result = await client.callTool({ name, arguments: args });
  const text = (result.content as { text: string }[]).map((block) => block.text);
  assert.equal(Boolean(result.isError), expectError, text.join("\n"));
  return text;
}
