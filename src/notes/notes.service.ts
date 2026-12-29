import { Inject, Injectable } from "@nestjs/common";
import { waitUntil } from "cloudflare:workers";
import { MeaningIndex } from "./meaning-index.ts";

const MAX_NOTE_LENGTH = 100_000;
const LIST_PAGE = 200;
const HISTORY_LIMIT = 50;

/** A problem the caller can fix. Only these messages are shown to clients. */
export class NoteError extends Error {}

export interface Note {
  path: string;
  version: number;
  content: string;
  created_at: string;
}

interface Match {
  path: string;
  snippet: string;
}

interface Change {
  path: string;
  version: number;
  content: string | null; // null deletes the note
}

/** The rules about notes, and their SQL. */
@Injectable()
export class NotesService {
  constructor(
    @Inject("DB") private readonly db: D1Database,
    @Inject(MeaningIndex) private readonly meaning: MeaningIndex,
  ) {}

  async list(prefix = "", after = "") {
    const { results } = await this.db
      .prepare(
        `SELECT path FROM notes
         WHERE path > ?1 AND substr(path, 1, length(?2)) = ?2 COLLATE NOCASE
         ORDER BY path LIMIT ?3`,
      )
      .bind(after, prefix, LIST_PAGE + 1)
      .all<{ path: string }>();
    return { paths: results.slice(0, LIST_PAGE).map((note) => note.path), more: results.length > LIST_PAGE };
  }

  async read(path: string, version?: number): Promise<Note> {
    const query =
      version === undefined
        ? this.db.prepare("SELECT path, version, content, created_at FROM notes WHERE path = ?").bind(path)
        : this.db
            .prepare(
              `SELECT path, version, content, created_at FROM note_versions
               WHERE path = ? AND version = ? AND content IS NOT NULL`,
            )
            .bind(path, version);
    const note = await query.first<Note>();
    if (!note) throw new NoteError(`${path} was not found${version === undefined ? "" : ` at version ${version}`}.`);
    return note;
  }

  /**
   * Searches by keyword and by meaning. If search by meaning fails, the keyword matches still come
   * back, and `complete` is false.
   */
  async search(text: string, limit: number) {
    const query = ftsQuery(text);
    if (!query) return { matches: [], complete: true };
    let complete = true;
    const [byKeyword, byMeaning] = await Promise.all([
      this.searchKeywords(query, limit),
      this.meaning.search(text, limit).catch((error) => {
        console.error("Search by meaning failed:", error);
        complete = false;
        return [];
      }),
    ]);
    return { matches: mergeByRank(byKeyword, byMeaning).slice(0, limit), complete };
  }

  private async searchKeywords(query: string, limit: number) {
    const { results } = await this.db
      .prepare(
        `SELECT path, substr(snippet(notes_fts, 1, '', '', '…', 48), 1, 1000) AS snippet
         FROM notes_fts WHERE notes_fts MATCH ?
         ORDER BY bm25(notes_fts, 4, 1) LIMIT ?`, // a match in the path counts for more
      )
      .bind(query, limit)
      .all<Match>();
    return results;
  }

  /** Creates a note, or replaces one that is still at `expectedVersion`. Returns the new version. */
  async write(path: string, content: string, expectedVersion?: number) {
    const latest = await this.latest(path);
    if (latest.exists && expectedVersion === undefined) {
      throw new NoteError(
        `Nothing was saved: ${path} already exists. To replace it, read it and pass its version as expected_version.`,
      );
    }
    if (!latest.exists && expectedVersion !== undefined) {
      throw new NoteError(`Nothing was saved: ${path} does not exist. Omit expected_version to create it.`);
    }
    if (latest.exists && expectedVersion !== latest.version) throw changed(path);
    return this.save({ path, version: latest.version + 1, content });
  }

  /** Replaces the only occurrence of `oldText`. Returns the new version. */
  async edit(path: string, oldText: string, newText: string, expectedVersion?: number) {
    const note = await this.read(path);
    if (expectedVersion !== undefined && expectedVersion !== note.version) throw changed(path);
    const at = note.content.indexOf(oldText);
    if (at < 0) throw new NoteError(`Nothing was saved: old_text was not found in ${path}.`);
    if (note.content.includes(oldText, at + 1)) {
      throw new NoteError(
        `Nothing was saved: old_text appears more than once in ${path}. Include more of the surrounding text.`,
      );
    }
    const content = note.content.slice(0, at) + newText + note.content.slice(at + oldText.length);
    return this.save({ path, version: note.version + 1, content });
  }

  async delete(path: string) {
    const note = await this.read(path);
    await this.save({ path, version: note.version + 1, content: null });
  }

  async move(from: string, to: string) {
    const source = await this.read(from);
    const target = await this.latest(to);
    if (target.exists) throw new NoteError(`Nothing was moved: ${to} already exists.`);
    await this.save(
      { path: to, version: target.version + 1, content: source.content },
      { path: from, version: source.version + 1, content: null },
    );
  }

  /** Newest first. Works for deleted and moved notes too. */
  async history(path: string) {
    const { results } = await this.db
      .prepare(
        `SELECT version, created_at, content IS NULL AS deleted FROM note_versions
         WHERE path = ? ORDER BY version DESC LIMIT ?`,
      )
      .bind(path, HISTORY_LIMIT)
      .all<{ version: number; created_at: string; deleted: number }>();
    if (results.length === 0) throw new NoteError(`${path} was not found.`);
    return results;
  }

  /** The last version of a path. It can belong to a note that was deleted or moved. */
  private async latest(path: string) {
    const row = await this.db
      .prepare(
        "SELECT version, content IS NOT NULL AS found FROM note_versions WHERE path = ? ORDER BY version DESC LIMIT 1",
      )
      .bind(path)
      .first<{ version: number; found: number }>();
    return { version: row?.version ?? 0, exists: Boolean(row?.found) };
  }

  /**
   * Adds versions and updates the search index, all or nothing. A path can have each version only
   * once, so when two apps change a note at the same moment, the second one fails here.
   * Returns the first new version.
   */
  private async save(...changes: Change[]) {
    for (const { content } of changes) {
      if (content && content.length > MAX_NOTE_LENGTH) {
        throw new NoteError(`Nothing was saved: a note can have at most ${MAX_NOTE_LENGTH} characters. Split it up.`);
      }
      if (content && !content.isWellFormed()) {
        throw new NoteError("Nothing was saved: the text contains half of an emoji or another broken character.");
      }
    }
    const statements = changes.flatMap(({ path, version, content }) => [
      this.db
        .prepare(
          `INSERT INTO notes_fts (notes_fts, rowid, path, content)
           SELECT 'delete', id, path, content FROM note_versions
           WHERE path = ? AND version = ? AND content IS NOT NULL`,
        )
        .bind(path, version - 1),
      this.db.prepare("INSERT INTO note_versions (path, version, content) VALUES (?, ?, ?)").bind(path, version, content),
      this.db
        .prepare(
          `INSERT INTO notes_fts (rowid, path, content)
           SELECT id, path, content FROM note_versions
           WHERE path = ? AND version = ? AND content IS NOT NULL`,
        )
        .bind(path, version),
    ]);
    try {
      await this.db.batch(statements); // one transaction
    } catch (error) {
      if (String(error).includes("UNIQUE constraint failed: note_versions")) throw changed(changes[0].path);
      throw error;
    }
    // The change is already saved. If this fails, the scheduled run tries again.
    waitUntil(this.meaning.sync("newest").catch((error) => console.error("Indexing by meaning failed:", error)));
    return changes[0].version;
  }
}

const changed = (path: string) =>
  new NoteError(`Nothing was saved: ${path} has changed since it was read. Read it again first.`);

/**
 * Reciprocal rank fusion: the scores of the two searches can't be compared, but the positions can.
 * A note that both found goes up. For a note in both, the first list's snippet is kept.
 */
function mergeByRank(...lists: Match[][]) {
  const merged = new Map<string, Match & { score: number }>();
  for (const list of lists) {
    list.forEach((match, position) => {
      const entry = merged.get(match.path) ?? { ...match, score: 0 };
      entry.score += 1 / (60 + position);
      merged.set(match.path, entry);
    });
  }
  return [...merged.values()].sort((a, b) => b.score - a.score);
}

/** Quotes every word, so nothing in the text is read as FTS5 syntax. Notes matching more words rank higher. */
function ftsQuery(text: string) {
  const words = text.normalize("NFC").match(/[\p{L}\p{N}]+/gu) ?? [];
  return words
    .slice(0, 32)
    .map((word) => (word.length > 2 ? `"${word}"*` : `"${word}"`)) // a prefix of one or two letters matches too much
    .join(" OR ");
}
