import { Module } from "@nestjs/common";
import { env } from "cloudflare:workers";
import { HealthController } from "./health/health.controller.ts";
import { NotesService } from "./notes/notes.service.ts";

@Module({
  controllers: [HealthController],
  providers: [{ provide: "DB", useFactory: () => env.DB }, NotesService],
})
export class AppModule {}
