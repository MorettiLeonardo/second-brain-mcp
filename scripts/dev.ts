// Runs the server on this computer: npm run dev
// Workers AI and Vectorize only exist at Cloudflare, and Wrangler refuses to start offline with them. So this
// leaves them out, and local notes stay on this computer. Search is then by keyword only.
import { execFileSync, spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { experimental_readRawConfig } from "wrangler";

const { ai, vectorize, ...local } = experimental_readRawConfig({ config: "wrangler.jsonc" }).rawConfig;
const CONFIG = "wrangler.local.json"; // ignored by Git. In this folder, because paths in it are relative.
writeFileSync(CONFIG, JSON.stringify(local, null, 2));

execFileSync("wrangler", ["d1", "migrations", "apply", "DB", "--local", "--config", CONFIG], { stdio: "inherit" });
process.exitCode = spawnSync("wrangler", ["dev", "--config", CONFIG, ...process.argv.slice(2)], { stdio: "inherit" }).status ?? 0;
