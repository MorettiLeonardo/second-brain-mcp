// Shows which apps can reach the notes, or cuts one off:
//   npm run access
//   npm run access -- revoke <id>
// Works on the deployed server. Add --local for the one `npm run dev` uses.
import { execFileSync } from "node:child_process";

interface Grant {
  name: string; // grant:<user>:<id>
  expiration?: number;
  metadata?: { clientId?: string };
}

const args = process.argv.slice(2);
const firstFlag = args.findIndex((arg) => arg.startsWith("--"));
const [command, id] = firstFlag < 0 ? args : args.slice(0, firstFlag);
const flags = firstFlag < 0 ? ["--remote"] : args.slice(firstFlag);
if (command && (command !== "revoke" || !id)) {
  console.error("Usage: npm run access [-- revoke <id>] [--local]");
  process.exit(1);
}

const wrangler = (...command: string[]) =>
  execFileSync("wrangler", [...command, ...flags], {
    encoding: "utf8",
    maxBuffer: 1024 ** 3,
    stdio: ["ignore", "pipe", "inherit"],
  });
const kv = (...command: string[]) => wrangler("kv", "key", ...command, "--binding", "OAUTH_KV");
const sql = (query: string) => JSON.parse(wrangler("d1", "execute", "DB", "--json", "--command", query))[0].results;

const grantId = (grant: Grant) => grant.name.split(":")[2];
const revoked = new Set(sql("SELECT grant_id FROM revoked_access").map((row: { grant_id: string }) => row.grant_id));
const grants = (JSON.parse(kv("list", "--prefix", "grant:")) as Grant[]).filter((grant) => !revoked.has(grantId(grant)));

if (command === "revoke") {
  const grant = grants.find((grant) => grantId(grant) === id);
  if (!grant) {
    console.error(`No access with the id ${id}.`);
    process.exit(1);
  }
  // This cuts the app off. Without its grant, it also learns that it has to sign in again.
  sql(`INSERT INTO revoked_access (grant_id) VALUES ('${id}')`);
  kv("delete", grant.name);
  console.log(`Revoked ${id}.`);
} else if (grants.length) {
  console.table(
    grants.map((grant) => ({
      id: grantId(grant),
      app: grant.metadata?.clientId,
      "expires if unused": grant.expiration && new Date(grant.expiration * 1000).toISOString().slice(0, 10),
    })),
  );
} else {
  console.log("No app has access.");
}
