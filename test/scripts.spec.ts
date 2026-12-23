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
  await sql(readFileSync("migrations/0001_notes.sql", "utf8") + rows);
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
});
