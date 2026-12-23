-- No triggers here: D1 can reject them when a migration is applied to the deployed database.
-- https://github.com/cloudflare/developer-platform/issues/113

-- Every version of every note. The newest row for a path is the note, and NULL content means it was deleted.
-- Rows are only ever added, so any earlier version can be read back.
-- ponytail: each edit stores a full copy. Prune old versions if the database nears its size limit.
CREATE TABLE note_versions (
  id INTEGER PRIMARY KEY,
  path TEXT NOT NULL COLLATE NOCASE,
  version INTEGER NOT NULL,
  content TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ', 'now')),
  UNIQUE (path, version)
);

-- ponytail: listing scans every version. Add a flag and an index for the newest one if history grows large.
CREATE VIEW notes AS
  SELECT id, path, version, content, created_at
  FROM note_versions AS latest
  WHERE content IS NOT NULL
    AND version = (SELECT max(version) FROM note_versions WHERE path = latest.path);

-- Keyword index over the current notes. Ignores case and accents. NotesService updates it with every change.
CREATE VIRTUAL TABLE notes_fts USING fts5(
  path,
  content,
  content = 'notes',
  content_rowid = 'id',
  tokenize = 'unicode61 remove_diacritics 2',
  prefix = '3'
);

-- Removes the words of a deleted note from the index at once, not whenever SQLite next tidies it.
INSERT INTO notes_fts (notes_fts, rank) VALUES ('secure-delete', 1);

-- Apps that were cut off. KV can bring a deleted grant back for a moment, so this table has the last word.
CREATE TABLE revoked_access (
  grant_id TEXT PRIMARY KEY
);
