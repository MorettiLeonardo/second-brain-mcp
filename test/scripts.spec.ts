import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test, type TestContext } from "node:test";
import { promisify } from "node:util";

const run = promisify(execFile);
const wrangler = (...args: string[]) => run("node_modules/.bin/wrangler", args);

/** A temporary folder with a local database in it, and the flags that make the scripts use that one. */
async function workspace(t: TestContext, rows: string) {
  const dir = mkdtempSync(join(tmpdir(), "second-brain-test-"));
  t.after(() => rmSync(dir, { recursive: true }));
  const local = ["--local", "--persist-to", join(dir, "state")];
  const sql = async (text: string) => {
    writeFileSync(join(dir, "rows.sql"), text);
    await wrangler("d1", "execute", "DB", ...local, "--file", join(dir, "rows.sql"));
  };
  await sql(readdirSync("migrations").sort().map((file) => readFileSync(join("migrations", file), "utf8")).join("\n") + rows);
  return { dir, local, sql };
}

describe("scripts", { concurrency: true }, () => {
  test("npm run export writes every note, replaces nothing and stays inside the folder", async (t) => {
    const { dir, local, sql } = await workspace(
      t,
      `INSERT INTO note_versions (path, version, content) VALUES
         ('ideias/café.md', 1, 'old'), ('ideias/café.md', 2, 'It''s "new" 🌱' || char(10)),
         ('deleted.md', 1, 'gone'), ('deleted.md', 2, NULL);
       WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 150)
         INSERT INTO note_versions (path, version, content) SELECT 'many/' || i || '.md', 1, 'note ' || i FROM n;`,
    );
    const save = (folder: string) => run("npm", ["run", "--silent", "export", "--", join(dir, folder), ...local]);

    assert.match((await save("out")).stdout, /Exported 151 notes/);
    const cafe = join(dir, "out/ideias/café.md");
    assert.equal(readFileSync(cafe, "utf8"), 'It\'s "new" 🌱\n');
    assert.equal(readFileSync(join(dir, "out/many/150.md"), "utf8"), "note 150");
    assert.deepEqual(readdirSync(join(dir, "out")).sort(), ["ideias", "many"]);

    writeFileSync(cafe, "edited by hand");
    await assert.rejects(save("out"), /EEXIST.*café\.md/);
    assert.equal(readFileSync(cafe, "utf8"), "edited by hand");

    // The server never stores such a path. The script must not depend on that.
    await sql("INSERT INTO note_versions (path, version, content) VALUES ('../escaped.md', 1, 'x');");
    await assert.rejects(save("out2"), /Refusing to write outside/);
    assert.equal(existsSync(join(dir, "escaped.md")), false);
  });

  test("npm run access lists apps and revokes every sign-in of only the chosen one", async (t) => {
    // The grant of an app that was revoked before, and that KV brought back.
    const { dir, local } = await workspace(t, "INSERT INTO revoked_access (grant_id) VALUES ('revoked-long-ago');");
    const access = (...args: string[]) => run("npm", ["run", "--silent", "access", "--", ...args, ...local]);
    await assert.rejects(access("revoke"), /Usage/);

    const grant = (id: string, clientId: string) => ({ key: `grant:42:${id}`, value: "{}", metadata: { clientId } });
    writeFileSync(
      join(dir, "grants.json"),
      JSON.stringify([
        grant("--claude-sign-in", "https://claude.ai/app.json"), // looks like a flag
        grant("chatgpt-sign-in-", "https://chatgpt.com/app.json"),
        grant("claude-signed-in", "https://claude.ai/app.json"),
        grant("revoked-long-ago", "https://revoked.example/app.json"),
        { key: "transaction:x", value: "a sign-in that was not finished" },
      ]),
    );
    await wrangler("kv", "bulk", "put", join(dir, "grants.json"), "--binding", "OAUTH_KV", ...local);
    const { stdout: table } = await access();
    assert.match(table, /--claude-sign-in.*claude\.ai[^]*chatgpt-sign-in-.*chatgpt\.com/);
    assert.doesNotMatch(table, /revoked\.example|transaction/);

    assert.match((await access("revoke", "--claude-sign-in")).stdout, /Revoked --claude-sign-in, claude-signed-in\./);
    const [{ stdout: keys }, { stdout: rows }] = await Promise.all([
      wrangler("kv", "key", "list", "--binding", "OAUTH_KV", "--prefix", "grant:", ...local),
      wrangler("d1", "execute", "DB", ...local, "--json", "--command", "SELECT grant_id FROM revoked_access ORDER BY 1"),
    ]);
    assert.deepEqual(JSON.parse(keys).map((key: { name: string }) => key.name).sort(), [
      "grant:42:chatgpt-sign-in-",
      "grant:42:revoked-long-ago",
    ]);
    assert.deepEqual(JSON.parse(rows)[0].results.map((row: { grant_id: string }) => row.grant_id), [
      "--claude-sign-in",
      "claude-signed-in",
      "revoked-long-ago",
    ]);
    await assert.rejects(access("revoke", "--claude-sign-in"), /No access with the id --claude-sign-in/);
  });

  test("npm run deleted lists deleted notes and erases only the chosen one", async (t) => {
    const { local } = await workspace(
      t,
      `INSERT INTO note_versions (id, path, version, content) VALUES
         (1, 'kept.md', 1, 'text'),
         (2, 'restored.md', 1, 'text'), (3, 'restored.md', 2, NULL), (4, 'restored.md', 3, 'text'),
         (5, 'Secret.md', 1, 'text'), (6, 'secret.md', 2, NULL),
         (7, 'x'' OR 1 OR ''.md', 1, 'text'), (8, 'x'' OR 1 OR ''.md', 2, NULL),
         (9, 'indexed.md', 1, 'text'), (10, 'indexed.md', 2, NULL);
       INSERT INTO note_vectors (note_id, total, done) VALUES (1, 1, 1), (9, 1, 1);`,
    );
    const deleted = (...args: string[]) => run("npm", ["run", "--silent", "deleted", "--", ...args, ...local]);
    const { stdout: table } = await deleted();
    assert.match(table, / 6 .*secret\.md[^]* 8 .*x' OR 1 OR '\.md/);
    assert.doesNotMatch(table, /kept|restored/);

    await assert.rejects(deleted("erase", "secret.md"), /Usage/);
    await assert.rejects(deleted("erase", "3"), /No deleted note has the number 3/); // restored since then
    await assert.rejects(deleted("erase", "1"), /No deleted note has the number 1/); // never deleted
    await assert.rejects(deleted("erase", "10"), /still being removed from search/); // or its vectors would stay forever
    assert.match((await deleted("erase", "8")).stdout, /Erased x' OR 1 OR '\.md for good/);
    await deleted("erase", "6");
    const { stdout } = await wrangler("d1", "execute", "DB", ...local, "--json", "--command", "SELECT id FROM note_versions ORDER BY id");
    assert.deepEqual(JSON.parse(stdout)[0].results.map((row: { id: number }) => row.id), [1, 2, 3, 4, 9, 10]);
  });
});
