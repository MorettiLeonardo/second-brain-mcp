import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { createTestHarness } from "wrangler";
import {
  app,
  authorizeUrl,
  Browser,
  call,
  changeOwner,
  connect,
  fetchWorker,
  logs,
  MCP_URL,
  ORIGIN,
  OWNER,
  signInAtGitHub,
  start,
  stop,
  STRANGER,
  worker,
  workerConfig,
} from "./support.ts";

before(start);
after(stop);

const grants = async () => (await (await worker.getEnv()).OAUTH_KV.list({ prefix: "grant:" })).keys;
const post = (token: string | undefined, body: string, headers: Record<string, string> = {}) =>
  fetchWorker(MCP_URL, {
    method: "POST",
    body,
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...(token && { Authorization: `Bearer ${token}` }),
      ...headers,
    },
  });
const listTools = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" });

test("the health check says nothing about the server", async () => {
  const response = await fetchWorker(`${ORIGIN}/health`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: "ok" });
});

test("the server answers only at its own HTTPS address", async () => {
  for (const origin of ["http://notes.test", "https://other.test"]) {
    for (const path of ["/health", "/mcp", "/oauth/token", "/.well-known/oauth-authorization-server"]) {
      assert.equal((await fetchWorker(origin + path)).status, 404, origin + path);
    }
    assert.equal((await fetchWorker(authorizeUrl().replace(ORIGIN, origin))).status, 404);
  }
});

test("a request without a valid token is refused and told where to sign in", async () => {
  for (const token of [undefined, "made-up", `${OWNER}:made:up`]) {
    const response = await post(token, listTools);
    assert.equal(response.status, 401);
    assert.match(response.headers.get("WWW-Authenticate")!, /resource_metadata="https:\/\/notes\.test\/\.well-known\//);
  }
});

test("discovery offers what Claude and ChatGPT need, and no open registration", async () => {
  const metadata = (await (await fetchWorker(`${ORIGIN}/.well-known/oauth-authorization-server`)).json()) as any;
  assert.equal(metadata.issuer, ORIGIN);
  assert.equal(metadata.client_id_metadata_document_supported, true);
  assert.ok(metadata.token_endpoint_auth_methods_supported.includes("none"));
  assert.deepEqual(metadata.code_challenge_methods_supported, ["S256"]);
  assert.equal(metadata.authorization_response_iss_parameter_supported, true);
  assert.equal(metadata.registration_endpoint, undefined);
  assert.equal((await fetchWorker(`${ORIGIN}/oauth/register`, { method: "POST", body: "{}" })).status, 404);
});

test("an app has to use PKCE and the code flow, and ask for this server", async () => {
  const wrong: Record<string, string>[] = [
    { code_challenge: "" },
    { code_challenge_method: "plain" },
    { response_type: "token" },
    { resource: "https://other.test/mcp" },
  ];
  for (const changes of wrong) {
    const response = await new Browser().open(authorizeUrl(changes));
    assert.equal(response.status, 302, JSON.stringify(changes));
    assert.match(response.headers.get("Location")!, /^http:\/\/localhost:3456\/callback\?error=/);
  }
});

test("the owner can connect an app, with the current and the previous protocol", async () => {
  for (const mode of ["auto", "legacy"] as const) {
    const { client } = await connect({ versionNegotiation: { mode } });
    assert.equal((await client.listTools()).tools.length, 8);
    await client.close();
  }
});

test("the consent page shows where access goes and does not trust the app's name", async () => {
  const name = app.client_name;
  app.client_name = `<img src=x onerror="alert(1)">`;
  // The Worker caches metadata documents, so a different app needs a different address.
  app.client_id = "https://hostile.example/client.json";
  try {
    const { page, html } = await new Browser().openConsent(authorizeUrl());
    assert.ok(!html.includes("<img"));
    assert.match(html, /hostile\.example/);
    assert.match(html, /<strong>localhost<\/strong>, an app on this computer/);
    assert.match(page.headers.get("Content-Security-Policy")!, /default-src 'none'.*frame-ancestors 'none'/);
    assert.equal(page.headers.get("X-Frame-Options"), "DENY");
    assert.equal(page.headers.get("Cache-Control"), "no-store");
  } finally {
    app.client_name = name;
    app.client_id = "https://app.example/client.json";
  }
});

test("access is only sent to known apps", async () => {
  const cases: [string, number][] = [
    ["https://claude.ai/api/mcp/auth_callback", 200],
    ["https://claude.com/api/mcp/auth_callback", 200],
    ["https://chatgpt.com/connector_platform_oauth_redirect", 200],
    ["https://chatgpt.com/connector/oauth/abc_123-X", 200],
    ["http://127.0.0.1/callback", 200],
    ["https://evil.example/callback", 403],
    ["https://claude.ai.evil.example/api/mcp/auth_callback", 403],
    ["https://claude.ai/api/mcp/auth_callback/../../../share", 403],
    ["https://claude.ai/api/mcp/auth_callback?next=https://evil.example", 403],
    ["https://chatgpt.com/connector/oauth/x/../../../g/evil", 403],
  ];
  const { client_id, redirect_uris } = app;
  app.client_id = "https://many.example/client.json";
  app.redirect_uris = cases.map(([uri]) => uri);
  try {
    for (const [uri, status] of cases) {
      const response = await new Browser().open(authorizeUrl({ redirect_uri: uri }));
      assert.equal(response.status, status, `${uri}: ${await response.text()}`);
      // Errors are reported to the app by redirect, so an invalid request must not get around the list.
      const invalid = await new Browser().open(authorizeUrl({ redirect_uri: uri, response_type: "x" }));
      assert.equal(Boolean(invalid.headers.get("Location")), status === 200, uri);
    }
    // An address the app never declared is refused before that check, and is not redirected to.
    const undeclared = await new Browser().open(authorizeUrl({ redirect_uri: "https://claude.ai/other" }));
    assert.equal(undeclared.status, 400);
    assert.equal(undeclared.headers.get("Location"), null);
  } finally {
    Object.assign(app, { client_id, redirect_uris });
  }
});

test("consent can't be given from another browser, twice, or with an invalid form", async () => {
  const browser = new Browser();
  const { handle } = await browser.openConsent(authorizeUrl());
  const approve = { handle, decision: "approve" };
  assert.equal((await new Browser().open(authorizeUrl(), approve)).status, 400);
  assert.equal((await browser.open(authorizeUrl(), { handle })).status, 400);
  assert.equal((await browser.open(authorizeUrl(), approve)).status, 302);
  assert.equal((await browser.open(authorizeUrl(), approve)).status, 400);
});

test("cancelling tells the app, on the consent page or at GitHub", async () => {
  const browser = new Browser();
  const first = await browser.openConsent(authorizeUrl());
  const denied = await browser.open(authorizeUrl(), { handle: first.handle, decision: "deny" });

  const second = await browser.openConsent(authorizeUrl());
  const approved = await browser.open(authorizeUrl(), { handle: second.handle, decision: "approve" });
  const state = new URL(approved.headers.get("Location")!).searchParams.get("state")!;
  const cancelled = await browser.open(`${ORIGIN}/callback?${new URLSearchParams({ error: "access_denied", state })}`);

  for (const response of [denied, cancelled]) {
    assert.equal(response.status, 302);
    const location = new URL(response.headers.get("Location")!);
    assert.equal(location.origin, "http://localhost:3456");
    assert.equal(location.searchParams.get("error"), "access_denied");
    assert.equal(location.searchParams.get("state"), "app-state");
  }
});

test("the GitHub callback only works once, in the browser that started it", async () => {
  const browser = new Browser();
  const { handle } = await browser.openConsent(authorizeUrl());
  const approved = await browser.open(authorizeUrl(), { handle, decision: "approve" });
  const callback = signInAtGitHub(approved.headers.get("Location"), OWNER);
  assert.equal((await new Browser().open(callback)).status, 400);
  assert.equal((await new Browser().open(`${ORIGIN}/callback?code=x&state=y`)).status, 400);
  assert.equal((await browser.open(callback)).status, 302);
  assert.equal((await browser.open(callback)).status, 400);
});

test("a GitHub code from another sign-in is refused", async () => {
  const [attacker, owner] = [new Browser(), new Browser()];
  const callbacks = [];
  for (const [browser, user] of [[attacker, STRANGER], [owner, OWNER]] as const) {
    const { handle } = await browser.openConsent(authorizeUrl());
    const approved = await browser.open(authorizeUrl(), { handle, decision: "approve" });
    callbacks.push(new URL(signInAtGitHub(approved.headers.get("Location"), user)));
  }
  // The attacker finishes their own sign-in with a code stolen from the owner.
  callbacks[0].searchParams.set("code", callbacks[1].searchParams.get("code")!);
  assert.equal((await attacker.open(callbacks[0])).status, 502);
  assert.match(logs(), /GitHub refused the sign-in: status 200, bad_verification_code/);
  assert.doesNotMatch(logs(), /github-secret|token-of-/);
});

test("another GitHub account gets no access", async () => {
  const before = await grants();
  const response = await new Browser().signIn(authorizeUrl(), STRANGER);
  assert.equal(response.status, 403);
  assert.equal(response.headers.get("Location"), null);
  assert.deepEqual(await grants(), before);
});

test("web pages on other sites can't call the server, and large requests are refused", async () => {
  const { client, saved } = await connect();
  const token = saved.tokens.access_token;
  assert.equal((await post(token, listTools, { Origin: "https://evil.example" })).status, 403);
  assert.equal((await post(token, listTools, { Origin: "http://localhost:6274" })).status, 200);
  assert.equal((await post(token, JSON.stringify({ x: "x".repeat(1_000_001) }))).status, 413);
  await client.close();

  const tokenRequest = (init: RequestInit & { duplex?: "half" }) =>
    fetchWorker(`${ORIGIN}/oauth/token`, { method: "POST", ...init });
  assert.equal((await tokenRequest({ body: "x".repeat(100_001) })).status, 413);
  const unknownLength = new Blob(["grant_type=refresh_token"]).stream();
  assert.equal((await tokenRequest({ body: unknownLength, duplex: "half" })).status, 413);
});

test("an expired access token is refused, and the app can refresh it", async () => {
  const { client, saved } = await connect();
  const { OAUTH_KV } = await worker.getEnv();
  const expired = saved.tokens;
  assert.equal(expired.expires_in, 3600);
  // Cloudflare removes a token's record when its time is up.
  for (const { name } of (await OAUTH_KV.list({ prefix: "token:" })).keys) await OAUTH_KV.delete(name);
  assert.equal((await post(expired.access_token, listTools)).status, 401);

  await call(client, "list_notes");
  assert.notEqual(saved.tokens.access_token, expired.access_token);
  await client.close();
});

test("a revoked app stays out even if KV brings its grant back, and other apps are not affected", async () => {
  const [revoked, other] = [await connect(), await connect()];
  const { DB, OAUTH_KV } = await worker.getEnv();
  const [userId, grantId] = revoked.saved.tokens.access_token.split(":");
  // What `npm run access -- revoke` relies on: IDs look like this, and clientId says whose they are.
  assert.match(grantId, /^[\w-]{16}$/);
  const { metadata } = await OAUTH_KV.getWithMetadata<{ clientId: string }>(`grant:${userId}:${grantId}`);
  assert.equal(metadata?.clientId, app.client_id);
  const renew = (refresh_token: string) =>
    fetchWorker(`${ORIGIN}/oauth/token`, {
      method: "POST",
      body: new URLSearchParams({ grant_type: "refresh_token", refresh_token, client_id: app.client_id }),
    });

  // The first step of `npm run access -- revoke`. The grant is still there, as if it had come back.
  await DB.prepare("INSERT INTO revoked_access (grant_id) VALUES (?)").bind(grantId).run();
  assert.equal((await post(revoked.saved.tokens.access_token, listTools)).status, 401);
  const renewed = (await (await renew(revoked.saved.tokens.refresh_token)).json()) as any;
  assert.equal((await post(renewed.access_token, listTools)).status, 401);
  assert.equal((await post(other.saved.tokens.access_token, listTools)).status, 200);

  // The second step makes renewal fail, which tells the app to ask for a new sign-in.
  await OAUTH_KV.delete(`grant:${userId}:${grantId}`);
  assert.equal((await renew(renewed.refresh_token)).status, 400);
  await revoked.client.close();
  await other.client.close();
});

test("changing the owner locks out the previous one", async () => {
  const { client, saved } = await connect();
  const token = saved.tokens.access_token;
  assert.equal((await post(token, listTools)).status, 200);
  await changeOwner(STRANGER);
  assert.equal((await post(token, listTools)).status, 401);
  await changeOwner(OWNER);
  assert.equal((await post(token, listTools)).status, 200);
  await client.close();
});

test("a wrong setting stops the server, which names it but does not print it", async () => {
  const secrets = { PUBLIC_URL: `${ORIGIN}/`, OWNER_GITHUB_ID: "octocat", GITHUB_CLIENT_ID: "" };
  const server = createTestHarness({ workers: [workerConfig(secrets)] });
  try {
    await assert.rejects(server.listen(), (error: Error) => {
      for (const name of Object.keys(secrets)) assert.match(error.message, new RegExp(name));
      assert.doesNotMatch(error.message, /octocat|github-secret/);
      return true;
    });
  } finally {
    await server.close();
  }
});
