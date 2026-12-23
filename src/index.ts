import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import { httpServerHandler } from "cloudflare:node";
import { AppModule } from "./app.module.ts";
import { config } from "./config.ts";

// Runs once when Cloudflare starts the Worker, not on every request.
const app = await NestFactory.create(AppModule, {
  logger: ["error", "warn"],
  abortOnError: false, // throw instead of ending the process, which Workers don't have
});
await app.init();
const nest = httpServerHandler(app.getHttpServer());

export default {
  fetch(request, env, ctx) {
    const { origin } = new URL(request.url);
    // Answers only at its own address. That also refuses plain HTTP once deployed.
    if (origin !== config.PUBLIC_URL) return new Response(`This server is at ${config.PUBLIC_URL}\n`, { status: 404 });
    return nest.fetch!(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
