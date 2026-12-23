import { OAuthAuthorizationServer } from "@cloudflare/workers-oauth-provider";
import { config } from "../config.ts";

export const MCP_URL = `${config.PUBLIC_URL}/mcp`;

/**
 * Issues and checks access tokens. It serves /oauth/token and the discovery documents;
 * AuthController serves /authorize and /callback.
 *
 * Apps identify themselves with a metadata document on their own domain, which Claude and ChatGPT
 * support. Open registration is left off, so strangers can't store client records here. An app
 * that needs it would take one more option: clientRegistrationEndpoint: "/oauth/register".
 */
export const authorizationServer = new OAuthAuthorizationServer({
  issuer: config.PUBLIC_URL,
  resources: [MCP_URL],
  clientIdMetadataDocumentEnabled: true,
  accessTokenTTL: 60 * 60, // 1 hour, then the app refreshes it
  refreshTokenIdleTTL: 30 * 24 * 60 * 60, // an app unused for 30 days has to sign in again
});
