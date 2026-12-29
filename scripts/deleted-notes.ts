// Shows the deleted notes, or erases one for good, with every version of it:
//   npm run deleted
//   npm run deleted -- erase <number>
// Works on the deployed server. Add --local for the one `npm run dev` uses.
// It asks for a number because a path can contain something that your shell would run.
import { sql } from "./wrangler.ts";

const args = process.argv.slice(2);
const number = args[0] === "erase" ? args[1] : undefined;
const flags = args.slice(number ? 2 : 0);
if ((number && !/^\d+$/.test(number)) || (flags[0] && !flags[0].startsWith("--"))) {
  console.error("Usage: npm run deleted [-- erase <number>] [--local]");
  process.exit(1);
}

// The number is the row that marks a note as deleted. Restoring the note adds a newer row, so the number stops working.
const deleted = `SELECT id, path, created_at FROM note_versions AS latest
  WHERE content IS NULL AND version = (SELECT max(version) FROM note_versions WHERE path = latest.path)`;

if (number) {
  const chosen = `SELECT path FROM (${deleted}) WHERE id = ${number}`;
  // The vectors for search by meaning are removed by the server, which finds them through this row.
  const vectors = `SELECT 1 FROM note_vectors WHERE note_id IN (SELECT id FROM note_versions WHERE path = (${chosen}))`;
  if (sql(flags, vectors).length) {
    console.error("Nothing was erased: this note is still being removed from search. Try again in 15 minutes.");
    process.exit(1);
  }
  const erased = sql(flags, `DELETE FROM note_versions WHERE path = (${chosen}) RETURNING path`);
  if (!erased.length) {
    console.error(`No deleted note has the number ${number}.`);
    process.exit(1);
  }
  console.log(`Erased ${erased[0].path} for good.`);
} else {
  const notes: { id: number; path: string; created_at: string }[] = sql(flags, deleted);
  // Without this, the table would number the rows itself, and that number could be mistaken for the right one.
  const byNumber = Object.fromEntries(notes.map((note) => [note.id, { path: note.path, deleted: note.created_at }]));
  if (notes.length) console.table(byNumber);
  else console.log("No deleted notes.");
}
