-- Canonical extracted text stays in resources. Only current sections have postings.
CREATE TABLE books (
  object_id INTEGER NOT NULL, version INTEGER NOT NULL,
  metadata TEXT NOT NULL CHECK(json_valid(metadata)),
  digest TEXT NOT NULL, fingerprint TEXT NOT NULL, shared INTEGER NOT NULL CHECK(shared IN (0,1)),
  PRIMARY KEY(object_id, version),
  FOREIGN KEY(object_id,version) REFERENCES resources(object_id,version) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE TABLE book_topics (
  object_id INTEGER NOT NULL, version INTEGER NOT NULL, topic TEXT NOT NULL,
  PRIMARY KEY(object_id,version,topic),
  FOREIGN KEY(object_id,version) REFERENCES books ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE INDEX books_by_topic ON book_topics(topic,object_id DESC,version);
CREATE TABLE book_sections (
  id INTEGER PRIMARY KEY, object_id INTEGER NOT NULL, version INTEGER NOT NULL,
  ordinal INTEGER NOT NULL, heading TEXT NOT NULL, page INTEGER,
  outline INTEGER NOT NULL CHECK(outline IN (0,1)),
  start INTEGER NOT NULL, stop INTEGER NOT NULL, byte_start INTEGER NOT NULL, bytes INTEGER NOT NULL,
  UNIQUE(object_id,version,ordinal),
  CHECK(start>=0 AND stop>start AND byte_start>=0 AND bytes>0),
  FOREIGN KEY(object_id,version) REFERENCES books ON DELETE CASCADE
) STRICT;
CREATE INDEX sections_by_page ON book_sections(object_id,version,page,ordinal);
CREATE INDEX book_outline ON book_sections(object_id,version,ordinal) WHERE outline=1;
CREATE VIRTUAL TABLE book_fts USING fts5(
  scope,words,content='',contentless_delete=1,tokenize="unicode61 tokenchars '_+#&'"
);
