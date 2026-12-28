CREATE TABLE originals (
  digest TEXT PRIMARY KEY, bytes BLOB NOT NULL CHECK(length(bytes) BETWEEN 1 AND 134217728)
) STRICT;
CREATE TABLE book_originals (
  book INTEGER NOT NULL, edition INTEGER NOT NULL, digest TEXT NOT NULL REFERENCES originals(digest),
  PRIMARY KEY(book,edition),
  FOREIGN KEY(book,edition) REFERENCES books(object_id,version) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE INDEX original_refs ON book_originals(digest);
CREATE TRIGGER release_original AFTER DELETE ON book_originals BEGIN
  DELETE FROM originals WHERE digest=OLD.digest AND NOT EXISTS
    (SELECT 1 FROM book_originals WHERE digest=OLD.digest);
END;
