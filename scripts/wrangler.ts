import { execFileSync } from "node:child_process";

/** Runs Wrangler on the deployed server, or where the flags say, such as --local. */
export function wrangler(flags: string[], ...command: string[]) {
  return execFileSync("wrangler", [...command, ...(flags.length ? flags : ["--remote"])], {
    encoding: "utf8",
    maxBuffer: 1024 ** 3,
    stdio: ["ignore", "pipe", "inherit"],
  });
}

/** Runs one SQL statement and returns its rows. */
export function sql(flags: string[], query: string) {
  return JSON.parse(wrangler(flags, "d1", "execute", "DB", "--json", "--command", query))[0].results;
}
