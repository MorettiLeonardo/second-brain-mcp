// Shows which apps can reach the notes, or cuts one off:
//   npm run access
//   npm run access -- revoke <id>
// Works on the deployed server. Add --local for the one `npm run dev` uses.
import { sql, wrangler } from "./wrangler.ts";

interface Grant {
  name: string; // grant:<user>:<id>
  expiration?: number;
  metadata?: { clientId?: string };
}

const args = process.argv.slice(2);
const id = args[0] === "revoke" ? args[1] : undefined; // IDs are random, so one can start with "--" too
const flags = args.slice(id ? 2 : 0);
if ((id && !/^[\w-]{16}$/.test(id)) || (flags[0] && !flags[0].startsWith("--"))) {
  console.error("Usage: npm run access [-- revoke <id>] [--local]");
  process.exit(1);
}

const kv = (...command: string[]) => wrangler(flags, "kv", "key", ...command, "--binding", "OAUTH_KV");
const grantId = (grant: Grant) => grant.name.split(":")[2];
const revoked = new Set(sql(flags, "SELECT grant_id FROM revoked_access").map((row: { grant_id: string }) => row.grant_id));
const grants = (JSON.parse(kv("list", "--prefix", "grant:")) as Grant[]).filter((grant) => !revoked.has(grantId(grant)));

if (id) {
  const grant = grants.find((grant) => grantId(grant) === id);
  if (!grant) {
    console.error(`No access with the id ${id}.`);
    process.exit(1);
  }
  // An app gets a grant each time it signs in, and any of them lets it in. Apps with an address too long
  // for KV to list have no clientId here. They can't be told apart, so they all go together.
  const same = grants.filter((other) => other.metadata?.clientId === grant.metadata?.clientId);
  const ids = same.map(grantId);
  // This cuts the app off. Without its grants, it also learns that it has to sign in again.
  sql(flags, `INSERT INTO revoked_access (grant_id) VALUES ${ids.map((id) => `('${id}')`).join(", ")}`);
  for (const { name } of same) kv("delete", name);
  console.log(`Revoked ${ids.join(", ")}.`);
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
