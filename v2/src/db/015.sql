-- A revision owns its uses of original book passages, never copies their text.
CREATE TABLE study_refs (
  topic TEXT NOT NULL, progress INTEGER NOT NULL, position INTEGER NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('exercise','nextExercise','concept')),
  kind TEXT NOT NULL CHECK(kind IN ('original','adapted','reference')),
  book INTEGER NOT NULL, edition INTEGER NOT NULL, section INTEGER NOT NULL,
  start INTEGER NOT NULL CHECK(start>=0), length INTEGER NOT NULL CHECK(length BETWEEN 1 AND 800),
  quote_hash TEXT NOT NULL, context_hash TEXT NOT NULL,
  checked INTEGER NOT NULL, outcome TEXT NOT NULL CHECK(outcome IN ('current','unchanged','moved','changed','ambiguous','unlocated')),
  candidate INTEGER, candidate_start INTEGER,
  PRIMARY KEY(topic,progress,position),
  FOREIGN KEY(topic,progress) REFERENCES revisions(topic,version) ON DELETE CASCADE,
  FOREIGN KEY(book,edition,section) REFERENCES book_sections(object_id,version,ordinal) ON DELETE CASCADE,
  FOREIGN KEY(book,checked) REFERENCES books(object_id,version) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE INDEX citations_by_book ON study_refs(book,edition,section);
CREATE INDEX citations_checked ON study_refs(book,checked);
CREATE INDEX study_recheck ON study_refs(topic,progress DESC)
  WHERE outcome IN ('changed','ambiguous','unlocated');
