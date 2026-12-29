import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import type { Client } from "@modelcontextprotocol/client";
import { call, connect, logs, start, stop, vectors, worker } from "./support.ts";

let client: Client;
const ok = (name: string, args?: Record<string, unknown>) => call(client, name, args);
const search = async (query: string) => (await ok("search_notes", { query })).join("\n");
const runSchedule = () => worker.scheduled({ cron: "*/15 * * * *" });
const noteId = async (path: string) =>
  (await worker.getEnv()).DB.prepare("SELECT max(id) AS id FROM note_versions WHERE path = ?").bind(path).first<number>("id");

/** The index is updated after the app gets its answer, so the tests have to wait for it. */
async function until(condition: () => Promise<boolean>) {
  for (let i = 0; i < 100; i++) {
    if (await condition()) return;
    await sleep(50);
  }
  assert.fail("Timed out");
}
const indexed = (path: string) => until(async () => (await vectors()).ids.includes(`${await noteId(path)}-0`));

before(async () => {
  await start();
  ({ client } = await connect({ versionNegotiation: { mode: "auto" } }));
});
after(async () => {
  await client?.close();
  await stop();
});

test("a note is found by its meaning, without sharing a word with the question", async () => {
  await ok("write_note", { path: "rex.md", content: "Levar o cachorro ao veterinário" });
  await indexed("rex.md");
  assert.match(await search("puppy"), /^rex\.md\nLevar o cachorro ao veterinário$/);
  assert.equal(await search("money"), "No notes match."); // too different to count as a match
});

test("a note found by keyword and by meaning comes first, and only once", async () => {
  await ok("write_note", { path: "both.md", content: "puppy: cachorro novo" });
  await indexed("both.md");
  const paths = (await search("puppy")).split("\n\n---\n\n").map((match) => match.split("\n")[0]);
  assert.deepEqual(paths, ["both.md", "rex.md"]);
});

test("an old or deleted version is never found, even while its vectors still exist", async () => {
  const path = "changed.md";
  await ok("write_note", { path, content: "viagem" });
  await indexed(path);
  const old = `${await noteId(path)}-0`;
  await ok("write_note", { path, content: "dinheiro", expected_version: 1 });
  await indexed(path);
  await until(async () => !(await vectors()).ids.includes(old));
  await vectors("/put-back", [old]); // Vectorize can take minutes to forget. This one now means "cachorro".
  assert.doesNotMatch(await search("puppy"), /changed\.md/);
  assert.match(await search("money"), /changed\.md/);

  const last = `${await noteId(path)}-0`;
  await ok("delete_note", { path });
  assert.equal(await search("money"), "No notes match.");
  await until(async () => !(await vectors()).ids.includes(last));
});

test("a long note is added in parts, and the schedule finishes it", async () => {
  const path = "long.md";
  await ok("write_note", { path, content: `${"x ".repeat(25_000)}dinheiro no fim` }); // 28 passages
  const id = await noteId(path);
  const count = async () => (await vectors()).ids.filter((key) => key.startsWith(`${id}-`)).length;
  await until(async () => (await count()) === 10);
  assert.equal(await search("money"), "No notes match.");
  // The first part is recorded just after its vectors appear, so a run can repeat it.
  await until(async () => (await runSchedule(), (await count()) === 28));
  assert.match(await search("money"), /^long\.md\n[^]*x x/);
  assert.equal((await vectors()).largestRequest, 10);
  await ok("delete_note", { path });
  await until(async () => (await count()) === 0);
});

test("when the AI fails, notes are saved, keywords still work, and the schedule catches up", async () => {
  await vectors("/fail");
  await ok("write_note", { path: "offline.md", content: "viagem para Lisboa" });
  const answer = await search("Lisboa");
  assert.match(answer, /^offline\.md\n/);
  assert.match(answer, /Search by meaning is not available now/);
  await until(async () => /Indexing by meaning failed/.test(logs()));
  assert.doesNotMatch(logs(), /Lisboa/); // no note text in the logs

  await vectors("/recover");
  await runSchedule();
  assert.match(await search("trip"), /^offline\.md\n/);
});

test("the schedule adds notes that were saved before this search existed", async () => {
  const { DB } = await worker.getEnv();
  await DB.prepare("INSERT INTO note_versions (path, version, content) VALUES ('imported.md', 1, 'trip')").run();
  await runSchedule();
  await indexed("imported.md");
  await DB.prepare("DELETE FROM note_versions WHERE path = 'imported.md'").run(); // it skipped the keyword index
});
