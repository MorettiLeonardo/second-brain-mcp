import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { Client } from "@modelcontextprotocol/client";
import { call, connect, logs, start, stop, worker } from "./support.ts";

let client: Client;
const ok = (name: string, args?: Record<string, unknown>) => call(client, name, args);
const fails = async (name: string, args: Record<string, unknown>, message: RegExp) =>
  assert.match((await call(client, name, args, true)).join("\n"), message);

before(async () => {
  await start();
  ({ client } = await connect({ versionNegotiation: { mode: "auto" } }));
});
after(async () => {
  await client?.close();
  await stop();
});

test("every tool describes itself, and says whether it changes notes", async () => {
  const { tools } = await client.listTools();
  const readOnly = Object.fromEntries(tools.map((tool) => [tool.name, tool.annotations?.readOnlyHint]));
  assert.deepEqual(readOnly, {
    search_notes: true,
    list_notes: true,
    read_note: true,
    write_note: false,
    edit_note: false,
    move_note: false,
    delete_note: false,
    list_note_versions: true,
  });
  for (const tool of tools) assert.ok(tool.description && tool.inputSchema.properties, tool.name);
});

test("a saved note can be listed, found and read back exactly", async () => {
  const content = "# Horta\n\nPlantar *manjericão* na primavera. 🌱\r\n  indented\n\n";
  assert.match((await ok("write_note", { path: "saved/horta.md", content }))[0], /version 1/);
  assert.deepEqual(await ok("list_notes", { prefix: "saved/" }), ["saved/horta.md"]);
  assert.match((await ok("search_notes", { query: "manjericão" }))[0], /^saved\/horta\.md\n.*manjericão/s);
  const [body, version] = await ok("read_note", { path: "saved/horta.md" });
  assert.equal(body, content);
  assert.match(version, /^version: 1, saved \d{4}-\d\d-\d\dT/);

  await ok("write_note", { path: "saved/empty.md", content: "" });
  assert.match((await ok("read_note", { path: "saved/empty.md" })).join(), /^version: 1/); // no empty block
});

test("replacing a note needs its current version, and old versions can be restored", async () => {
  const path = "versions/plan.md";
  await ok("write_note", { path, content: "first idea" });
  await fails("write_note", { path, content: "blind overwrite" }, /already exists\. To replace it, read it/);
  await ok("write_note", { path, content: "second idea", expected_version: 1 });
  await fails("write_note", { path, content: "stale overwrite", expected_version: 1 }, /has changed since it was read/);
  await fails("write_note", { path: "versions/none.md", content: "x", expected_version: 1 }, /does not exist/);
  assert.equal((await ok("read_note", { path }))[0], "second idea");

  assert.match((await ok("list_note_versions", { path }))[0], /^2: .+\n1: /);
  const [old] = await ok("read_note", { path, version: 1 });
  assert.equal(old, "first idea");
  await fails("read_note", { path, version: 9 }, /not found at version 9/);
  await ok("write_note", { path, content: old, expected_version: 2 });
  assert.equal((await ok("read_note", { path }))[0], "first idea");
});

test("when several apps write at once, exactly one wins", async () => {
  const path = "race.md";
  const create = await Promise.all(
    Array.from({ length: 8 }, (_, i) => client.callTool({ name: "write_note", arguments: { path, content: `n${i}` } })),
  );
  assert.equal(create.filter((result) => !result.isError).length, 1);
  for (const { isError, content } of create) {
    if (isError) assert.match(JSON.stringify(content), /already exists|has changed since it was read/);
  }
  const replace = await Promise.all(
    Array.from({ length: 8 }, (_, i) =>
      client.callTool({ name: "write_note", arguments: { path, content: `r${i}`, expected_version: 1 } }),
    ),
  );
  assert.equal(replace.filter((result) => !result.isError).length, 1);
  assert.match((await ok("read_note", { path }))[1], /^version: 2/);
});

test("simultaneous edits, moves and deletes leave every note complete", async () => {
  for (let round = 0; round < 5; round++) {
    const [path, to] = [`clash/${round}.md`, `clash/moved-${round}.md`];
    await ok("write_note", { path, content: "one two" });
    const [, , moved] = await Promise.all(
      [
        { name: "edit_note", arguments: { path, old_text: "one", new_text: "1" } },
        { name: "edit_note", arguments: { path, old_text: "two", new_text: "2" } },
        { name: "move_note", arguments: { from: path, to } },
        { name: "delete_note", arguments: { path } },
      ].map((request) => client.callTool(request)),
    );
    await call(client, "read_note", { path: to }, moved.isError); // it exists only if the move went through
    const versions = (await ok("list_note_versions", { path }))[0].split("\n").map((line) => parseInt(line));
    assert.deepEqual(versions, Array.from(versions, (_, i) => versions.length - i)); // no gaps
  }
});

test("an edit changes one exact passage", async () => {
  const path = "edit.md";
  await ok("write_note", { path, content: "due Monday, call Ana, call Bia ($& $1)" });
  await ok("edit_note", { path, old_text: "due Monday", new_text: "due $& Friday" });
  await fails("edit_note", { path, old_text: "call", new_text: "x" }, /appears more than once/);
  await fails("edit_note", { path, old_text: "due monday", new_text: "x" }, /not found/);
  await fails("edit_note", { path: "missing.md", old_text: "a", new_text: "b" }, /missing\.md was not found/);
  await ok("edit_note", { path, old_text: ", call Ana", new_text: "" });
  assert.equal((await ok("read_note", { path }))[0], "due $& Friday, call Bia ($& $1)");

  await ok("write_note", { path: "edit2.md", content: "aaa 🌱" });
  await fails("edit_note", { path: "edit2.md", old_text: "aa", new_text: "x" }, /appears more than once/);
  await fails("edit_note", { path: "edit2.md", old_text: "\ud83c", new_text: "x" }, /half of an emoji/);
  await fails("write_note", { path: "edit3.md", content: "\ud83c" }, /half of an emoji/);
  assert.equal((await ok("read_note", { path: "edit2.md" }))[0], "aaa 🌱");
});

test("an edit that is sent twice is applied once if it names the version it read", async () => {
  const path = "twice.md";
  await ok("write_note", { path, content: "- milk" });
  const edit = { path, old_text: "- milk", new_text: "- milk\n- eggs", expected_version: 1 };
  await ok("edit_note", edit);
  await fails("edit_note", edit, /has changed since it was read/);
  assert.equal((await ok("read_note", { path }))[0], "- milk\n- eggs");
});

test("a move keeps the note, frees the old path and never replaces another note", async () => {
  await ok("write_note", { path: "move/a.md", content: "zebra crossing" });
  await ok("write_note", { path: "move/b.md", content: "taken" });
  await fails("move_note", { from: "move/a.md", to: "move/b.md" }, /already exists/);
  await fails("move_note", { from: "move/a.md", to: "move/A.md" }, /already exists/);
  await fails("move_note", { from: "move/none.md", to: "move/c.md" }, /move\/none\.md was not found/);

  await ok("move_note", { from: "move/a.md", to: "move/c.md" });
  assert.deepEqual(await ok("list_notes", { prefix: "move/" }), ["move/b.md\nmove/c.md"]);
  assert.equal((await ok("read_note", { path: "move/c.md" }))[0], "zebra crossing");
  await fails("read_note", { path: "move/a.md" }, /not found/);
  assert.match((await ok("search_notes", { query: "zebra" }))[0], /^move\/c\.md\n[^/]*$/);
  assert.match((await ok("list_note_versions", { path: "move/a.md" }))[0], /^2: .+ \(deleted or moved\)\n1: /);

  await ok("move_note", { from: "move/c.md", to: "move/a.md" }); // back to a path with history
  assert.match((await ok("read_note", { path: "move/a.md" }))[1], /^version: 3/);
});

test("a deleted note disappears but can be restored", async () => {
  const path = "deleted.md";
  await ok("write_note", { path, content: "quokka facts" });
  await ok("delete_note", { path });
  await fails("read_note", { path }, /not found/);
  await fails("delete_note", { path }, /not found/);
  assert.deepEqual(await ok("search_notes", { query: "quokka" }), ["No notes match."]);
  assert.deepEqual(await ok("list_notes", { prefix: path }), ["No notes."]);

  const [content] = await ok("read_note", { path, version: 1 });
  assert.match((await ok("write_note", { path, content }))[0], /version 3/);
  assert.match((await ok("search_notes", { query: "quokka" }))[0], /quokka facts/);
});

test("a deleted note can be erased for good with the command in SECURITY.md", async () => {
  const { DB } = await worker.getEnv();
  const erase = (path: string) =>
    DB.prepare(`DELETE FROM note_versions WHERE path = '${path}' AND path NOT IN (SELECT path FROM notes)`).run();
  // The table where the search index keeps its words.
  const indexed = () => DB.prepare("SELECT count(*) AS n FROM notes_fts_data WHERE instr(block, CAST('yzzy' AS BLOB))").first("n");
  await ok("write_note", { path: "erase/secret.md", content: "xyzzy password" });
  assert.equal(await indexed(), 1);
  await erase("erase/secret.md"); // not deleted yet, so nothing happens
  assert.equal((await ok("read_note", { path: "erase/secret.md" }))[0], "xyzzy password");

  await ok("delete_note", { path: "erase/secret.md" });
  await erase("erase/secret.md");
  assert.equal(await indexed(), 0);
  await fails("list_note_versions", { path: "erase/secret.md" }, /not found/);
  await fails("read_note", { path: "erase/secret.md", version: 1 }, /not found/);
  assert.deepEqual(await ok("search_notes", { query: "xyzzy" }), ["No notes match."]);
  assert.match((await ok("write_note", { path: "erase/secret.md", content: "new" }))[0], /version 1/);
});

test("unsafe paths are refused everywhere", async () => {
  const unsafe = [
    "",
    "note",
    "note.txt",
    "/etc/note.md",
    "../note.md",
    "a/../../note.md",
    "a//b.md",
    "./a.md",
    ".md",
    ".git/a.md",
    "a\\b.md",
    "a\nb.md",
    "a\u0000.md",
    "a\u202egpj.md",
    "folder.md/a.md",
    `${"é".repeat(130)}.md`,
  ];
  for (const path of unsafe) {
    await fails("write_note", { path, content: "x" }, /relative path that ends in \.md/);
    await fails("read_note", { path }, /relative path that ends in \.md/);
    await fails("move_note", { from: "race.md", to: path }, /relative path that ends in \.md/);
  }
});

test("a path is the same note in any case and accent encoding", async () => {
  await ok("write_note", { path: "Ideias/Caf\u00e9.md", content: "espresso" });
  await fails("write_note", { path: "ideias/caf\u00e9.md", content: "x" }, /already exists/);
  assert.equal((await ok("read_note", { path: "ideias/Cafe\u0301.md" }))[0], "espresso");
  assert.deepEqual(await ok("list_notes", { prefix: "ideias/cafe\u0301" }), ["Ideias/Caf\u00e9.md"]);
});

test("search ignores case and accents, ranks better matches first and takes any text", async () => {
  await ok("write_note", { path: "search/one.md", content: "A decisão sobre o orçamento foi adiada." });
  await ok("write_note", { path: "search/two.md", content: "Orçamento aprovado. Decisão final: contratar IA." });
  await ok("write_note", { path: "search/orcamento.md", content: "Nada aqui." });
  const paths = async (query: string) =>
    (await ok("search_notes", { query }))[0].split("\n\n---\n\n").map((match) => match.split("\n")[0]);

  assert.deepEqual(new Set(await paths("DECISAO")), new Set(["search/one.md", "search/two.md"]));
  assert.equal((await paths("decisão aprovado contratar"))[0], "search/two.md");
  assert.equal((await paths("orcam"))[0], "search/orcamento.md"); // start of a word; the path counts for more
  assert.deepEqual(await paths("ia"), ["search/two.md"]); // two letters match only the whole word
  assert.equal((await ok("search_notes", { query: "orcamento", limit: 1 }))[0].split("---").length, 1);
  for (const query of ['"', "* OR", "NEAR(", "path:one", "a AND (", "-x", "'; DROP TABLE note_versions; --", "", "🌱"]) {
    await ok("search_notes", { query });
  }
  await fails("search_notes", { query: "x".repeat(501) }, /500/);

  await ok("write_note", { path: "search/blob.md", content: `blob ${"a1".repeat(40_000)}` }); // one enormous word
  assert.ok((await ok("search_notes", { query: "blob" }))[0].length < 1100);
});

test("a long list comes in pages", async () => {
  const { DB } = await worker.getEnv();
  await DB.prepare(
    `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 250)
     INSERT INTO note_versions (path, version, content) SELECT printf('pages/%03d.md', i), 1, 'x' FROM n`,
  ).run();
  const [first, more] = await ok("list_notes", { prefix: "pages/" });
  assert.equal(first.split("\n").length, 200);
  assert.match(more, /after: pages\/200\.md/);
  const rest = await ok("list_notes", { prefix: "pages/", after: "pages/200.md" });
  assert.equal(rest.length, 1);
  assert.equal(rest[0].split("\n").length, 50);
  await DB.prepare("DELETE FROM note_versions WHERE path LIKE 'pages/%'").run(); // these skipped the search index
});

test("a note has a maximum size, also when an edit makes it grow", async () => {
  const path = "long.md";
  await fails("write_note", { path, content: "x".repeat(100_001) }, /at most 100000 characters/);
  await ok("write_note", { path, content: `${"é".repeat(99_999)}!` });
  await fails("edit_note", { path, old_text: "!", new_text: "!!" }, /at most 100000 characters/);
});

test("after all of the above, the search index still matches the notes", async () => {
  const { DB } = await worker.getEnv();
  // Rank 1 makes SQLite compare the index with the notes themselves. It fails if they differ.
  await DB.prepare("INSERT INTO notes_fts (notes_fts, rank) VALUES ('integrity-check', 1)").run();
});

test("an unexpected failure is not described to the app", async () => {
  const { DB } = await worker.getEnv();
  await DB.exec("ALTER TABLE note_versions RENAME TO gone");
  try {
    const [text] = await call(client, "list_note_versions", { path: "race.md" }, true);
    assert.equal(text, "The server had a problem. Check the note before trying again.");
    assert.match(logs(), /no such table/); // the owner can still find the cause
  } finally {
    await DB.exec("ALTER TABLE gone RENAME TO note_versions");
  }
});
