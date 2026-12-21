-- An accepted adaptation accompanies a superseded citation. It is not an attempt.
CREATE TABLE exercise_edits (
  topic TEXT NOT NULL, progress INTEGER NOT NULL, position INTEGER NOT NULL, revision INTEGER NOT NULL,
  exercise TEXT NOT NULL, reason TEXT NOT NULL, book INTEGER NOT NULL, edition INTEGER NOT NULL,
  section INTEGER NOT NULL, start INTEGER NOT NULL, length INTEGER NOT NULL CHECK(length BETWEEN 1 AND 800),
  quote_hash TEXT NOT NULL, context_hash TEXT NOT NULL,
  PRIMARY KEY(topic,progress,position,revision),
  FOREIGN KEY(topic,progress,position,revision) REFERENCES citation_reviews ON DELETE CASCADE,
  FOREIGN KEY(book,edition,section) REFERENCES book_sections(object_id,version,ordinal) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE INDEX exercise_edits_by_book ON exercise_edits(book,edition,section);
