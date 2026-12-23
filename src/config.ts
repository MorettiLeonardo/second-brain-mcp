import { env } from "cloudflare:workers";
import { z } from "zod";

const settings = z
  .object({
    PUBLIC_URL: z
      .url({ protocol: /^https?$/ })
      .refine((url) => new URL(url).origin === url, "Use only the origin, such as https://notes.example.com"),
    OWNER_GITHUB_ID: z.string().regex(/^\d+$/, "Use the numeric GitHub user ID, not the username"),
    GITHUB_CLIENT_ID: z.string().min(1, "Missing"),
    GITHUB_CLIENT_SECRET: z.string().min(1, "Missing"),
  })
  .safeParse(env);

// Runs at startup, so a missing or malformed value stops the server instead of weakening it.
if (!settings.success) {
  throw new Error(`Fix these settings, described in .dev.vars.example:\n${z.prettifyError(settings.error)}`);
}

export const config = settings.data;
