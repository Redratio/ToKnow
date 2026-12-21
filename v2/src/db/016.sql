-- Append-only decisions are scoped to a particular exercise and compared edition.
CREATE TABLE citation_reviews (
  topic TEXT NOT NULL, progress INTEGER NOT NULL, position INTEGER NOT NULL,
  revision INTEGER NOT NULL CHECK(revision>0), checked INTEGER NOT NULL,
  decision TEXT NOT NULL CHECK(decision IN ('valid','superseded','reopen')),
  recorded_at TEXT NOT NULL,
  PRIMARY KEY(topic,progress,position,revision),
  FOREIGN KEY(topic,progress,position) REFERENCES study_refs(topic,progress,position) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
