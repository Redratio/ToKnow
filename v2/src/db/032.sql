CREATE TABLE merge_receipts (
  fingerprint TEXT PRIMARY KEY, decision TEXT NOT NULL, recorded INTEGER NOT NULL
) STRICT, WITHOUT ROWID;
CREATE TABLE cold_refs (
  book INTEGER NOT NULL, edition INTEGER NOT NULL, digest TEXT NOT NULL, size INTEGER NOT NULL CHECK(size>0),
  PRIMARY KEY(book,edition),
  FOREIGN KEY(book,edition) REFERENCES books(object_id,version) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE INDEX cold_digest ON cold_refs(digest);
CREATE INDEX daily_merge_title ON daily_entries(title,category) WHERE current=1;
CREATE TABLE original_usage (
  digest TEXT PRIMARY KEY, seen INTEGER NOT NULL
) STRICT, WITHOUT ROWID;
