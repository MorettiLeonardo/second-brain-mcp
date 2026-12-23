// Saves every note as a .md file:  npm run export -- <new folder>
// Never replaces a file. It stops instead, also when the disk takes two names for the same one.
// Reads the deployed database. Add --local for the one `npm run dev` uses.
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve, sep } from "node:path";

const PAGE = 100;
const [folder, ...flags] = process.argv.slice(2);
if (!folder || folder.startsWith("-")) {
  console.error("Usage: npm run export -- <new folder> [--local]");
  process.exit(1);
}
const root = resolve(folder);
const target = flags.length ? flags : ["--remote"];

let count = 0;
let lastId = 0;
for (let page = PAGE; page === PAGE; ) {
  const query = `SELECT id, path, content FROM notes WHERE id > ${lastId} ORDER BY id LIMIT ${PAGE}`;
  const output = execFileSync("wrangler", ["d1", "execute", "DB", "--json", ...target, "--command", query], {
    encoding: "utf8",
    maxBuffer: 1024 ** 3,
    stdio: ["ignore", "pipe", "inherit"],
  });
  const notes: { id: number; path: string; content: string }[] = JSON.parse(output)[0].results;
  for (const note of notes) {
    const file = resolve(root, note.path);
    if (!file.startsWith(root + sep)) throw new Error(`Refusing to write outside ${root}: ${note.path}`);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, note.content, { flag: "wx" });
    lastId = note.id;
  }
  page = notes.length;
  count += page;
}
console.log(`Exported ${count} notes to ${root}`);
