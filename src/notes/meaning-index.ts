import { Inject, Injectable } from "@nestjs/common";
import { env } from "cloudflare:workers";
import { z } from "zod";

const MODEL = "@cf/baai/bge-m3"; // multilingual, 1024 dimensions
const PASSAGE = 2000;
const STEP = 1800; // passages overlap, so a sentence cut by one is whole in the next
const PASSAGES_PER_RUN = 10; // reading the model's answer takes CPU time, which the Free plan limits to 10 ms
const REMOVALS_PER_RUN = 10;
const MAX_MATCHES = 100; // the most Vectorize returns

// The model gives unrelated texts a similarity too. Below this, a match is noise.
// ponytail: a guess, never tried on real notes. Raise it if search returns unrelated notes, lower it if it misses some.
const MIN_SIMILARITY = 0.4;

const embeddings = z.object({ data: z.array(z.array(z.number())) });
const vectorId = (noteId: number, passage: number) => `${noteId}-${passage}`;
const vectorIds = (noteId: number, total: number) => Array.from({ length: total }, (_, i) => vectorId(noteId, i));
const passageAt = (content: string, passage: number) =>
  content.slice(passage * STEP, passage * STEP + PASSAGE).toWellFormed();

/**
 * Finds notes by meaning. Workers AI turns text into vectors, and Vectorize finds the closest ones.
 * A vector's ID names a version of a note, and D1 has the last word on whether it is the current one.
 * So Vectorize holds no text or paths, and a late update can't bring back an old or deleted note.
 */
@Injectable()
export class MeaningIndex {
  constructor(@Inject("DB") private readonly db: D1Database) {}

  /** Best matches first, with the passage that matched. */
  async search(text: string, limit: number) {
    const [vector] = await this.embed([text]);
    const { matches } = await env.VECTORS.query(vector, { topK: MAX_MATCHES });
    const best = new Map<number, number>(); // note ID to its best passage
    for (const { id, score } of matches) {
      const [noteId, passage] = id.split("-").map(Number);
      if (score >= MIN_SIMILARITY && !best.has(noteId)) best.set(noteId, passage);
    }
    const { results } = await this.db
      .prepare("SELECT id, path, content FROM notes WHERE id IN (SELECT value FROM json_each(?))")
      .bind(JSON.stringify([...best.keys()]))
      .all<{ id: number; path: string; content: string }>();
    const notes = new Map(results.map((note) => [note.id, note]));
    return [...best]
      .flatMap(([id, passage]) => {
        const note = notes.get(id);
        return note ? [{ path: note.path, snippet: passageAt(note.content, passage).slice(0, 1000).toWellFormed() }] : [];
      })
      .slice(0, limit);
  }

  /**
   * Does a small part of what is left to do. Runs after every change, for the newest note, and on a
   * schedule, for any note, so one that always fails can't keep the others waiting.
   */
  async sync(first: "newest" | "any") {
    await this.removeOld();
    await this.addNext(first);
  }

  private async removeOld() {
    const { results } = await this.db
      .prepare("SELECT note_id, total FROM note_vectors WHERE note_id NOT IN (SELECT id FROM notes) LIMIT ?")
      .bind(REMOVALS_PER_RUN)
      .all<{ note_id: number; total: number }>();
    if (!results.length) return;
    await env.VECTORS.deleteByIds(results.flatMap((row) => vectorIds(row.note_id, row.total)));
    await this.db
      .prepare("DELETE FROM note_vectors WHERE note_id IN (SELECT value FROM json_each(?))")
      .bind(JSON.stringify(results.map((row) => row.note_id)))
      .run();
  }

  private async addNext(first: "newest" | "any") {
    // ponytail: scans every version, like the notes view. See 0001_notes.sql.
    const note = await this.db
      .prepare(
        `SELECT id, path, content, coalesce(done, 0) AS done
         FROM notes LEFT JOIN note_vectors ON note_id = id
         WHERE note_id IS NULL OR done < total
         ORDER BY ${first === "newest" ? "id DESC" : "random()"} LIMIT 1`,
      )
      .first<{ id: number; path: string; content: string; done: number }>();
    if (!note) return;

    const total = Math.max(1, Math.ceil((note.content.length - (PASSAGE - STEP)) / STEP));
    const passages = Array.from({ length: Math.min(PASSAGES_PER_RUN, total - note.done) }, (_, i) => note.done + i);
    const values = await this.embed(passages.map((passage) => `${note.path}\n\n${passageAt(note.content, passage)}`));

    // Recorded before saving the vectors, so that none can exist without a row that gets it removed.
    await this.db
      .prepare("INSERT INTO note_vectors (note_id, total, done) VALUES (?, ?, 0) ON CONFLICT DO NOTHING")
      .bind(note.id, total)
      .run();
    await env.VECTORS.upsert(passages.map((passage, i) => ({ id: vectorId(note.id, passage), values: values[i] })));
    const { meta } = await this.db
      .prepare("UPDATE note_vectors SET done = max(done, ?) WHERE note_id = ?")
      .bind(note.done + passages.length, note.id)
      .run();
    // The note changed in the meantime, and another run already removed its vectors.
    if (!meta.changes) await env.VECTORS.deleteByIds(vectorIds(note.id, total));
  }

  private async embed(texts: string[]) {
    const { data } = embeddings.parse(await env.AI.run(MODEL, { text: texts }));
    if (data.length !== texts.length) throw new Error(`The model returned ${data.length} vectors for ${texts.length} texts`);
    return data;
  }
}
