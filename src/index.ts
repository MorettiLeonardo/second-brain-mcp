import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { httpServerHandler } from "cloudflare:node";
import { AppModule } from "./app.module.ts";
import { authorizationServer } from "./auth/authorization-server.ts";
import { config } from "./config.ts";

const MAX_TOKEN_REQUEST_BYTES = 100_000;

// Runs once when Cloudflare starts the Worker, not on every request.
const app = await NestFactory.create(AppModule, {
  logger: ["error", "warn"],
  abortOnError: false, // throw instead of ending the process, which Workers don't have
});
await app.init();
const nest = httpServerHandler(app.getHttpServer());

export default {
  fetch(request, env, ctx) {
    const { origin, pathname } = new URL(request.url);
    // Answers only at its own address. That also refuses plain HTTP once deployed.
    if (origin !== config.PUBLIC_URL) return new Response(`This server is at ${config.PUBLIC_URL}\n`, { status: 404 });
    if (/^\/(oauth|\.well-known)\//.test(pathname)) {
      // The library reads the whole body, whatever its size. The other routes have limits of their own.
      const length = Number(request.headers.get("Content-Length") ?? Infinity);
      if (request.body && length > MAX_TOKEN_REQUEST_BYTES) return new Response(null, { status: 413 });
      return authorizationServer.fetch(request, env, ctx);
    }
    return nest.fetch!(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
