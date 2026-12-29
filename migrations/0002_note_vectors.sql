-- Which versions have vectors in Vectorize, for search by meaning. What is left to do follows from it:
-- a current note that is missing here or not finished has to be added, and a row whose version is no
-- longer the current one has to be removed.
CREATE TABLE note_vectors (
  note_id INTEGER PRIMARY KEY, -- note_versions.id
  total INTEGER NOT NULL,      -- vectors the note needs, one per passage
  done INTEGER NOT NULL        -- vectors saved so far
);
