CREATE TABLE page_images(
  digest TEXT PRIMARY KEY, bytes BLOB NOT NULL
) STRICT, WITHOUT ROWID;
CREATE TABLE book_pages(
  book INTEGER NOT NULL, edition INTEGER NOT NULL, page INTEGER NOT NULL CHECK(page>0),
  digest TEXT NOT NULL, image TEXT REFERENCES page_images(digest) CHECK(image IS NULL OR image=digest),
  PRIMARY KEY(book,edition,page),
  FOREIGN KEY(book,edition) REFERENCES books ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE INDEX page_uses ON book_pages(image) WHERE image IS NOT NULL;
CREATE TRIGGER purge_page_image AFTER DELETE ON book_pages WHEN OLD.image IS NOT NULL BEGIN
  DELETE FROM page_images WHERE digest=OLD.image AND NOT EXISTS(SELECT 1 FROM book_pages WHERE image=OLD.image);
END;
ALTER TABLE exercise_edits ADD COLUMN bundle TEXT;
ALTER TABLE exercise_edits ADD COLUMN dependencies TEXT CHECK(dependencies IS NULL OR json_valid(dependencies));
CREATE INDEX exercise_bundle ON exercise_edits(bundle) WHERE bundle IS NOT NULL;
CREATE TRIGGER purge_joint_edits BEFORE DELETE ON study_refs BEGIN
  DELETE FROM exercise_edits WHERE topic=OLD.topic AND progress=OLD.progress AND dependencies IS NOT NULL
    AND EXISTS(SELECT 1 FROM json_each(dependencies) WHERE json_extract(value,'$.position')=OLD.position);
END;
