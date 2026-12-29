import { Module } from "@nestjs/common";
import { env } from "cloudflare:workers";
import { AuthController } from "./auth/auth.controller.ts";
import { HealthController } from "./health/health.controller.ts";
import { McpService } from "./mcp/mcp.service.ts";
import { MeaningIndex } from "./notes/meaning-index.ts";
import { NotesService } from "./notes/notes.service.ts";

@Module({
  controllers: [AuthController, HealthController],
  providers: [{ provide: "DB", useFactory: () => env.DB }, MeaningIndex, NotesService, McpService],
})
export class AppModule {}
