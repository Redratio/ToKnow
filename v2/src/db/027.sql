CREATE TABLE visuals(
 id INTEGER PRIMARY KEY, digest TEXT NOT NULL UNIQUE,
 state INTEGER NOT NULL DEFAULT 0, signature BLOB, labels TEXT
) STRICT;
CREATE INDEX visual_queue ON visuals(id) WHERE state=0;
CREATE INDEX visual_blocked ON visuals(id) WHERE state=-1;
CREATE TRIGGER retry_visual_access AFTER INSERT ON access_rules BEGIN
 UPDATE visuals SET state=0 WHERE state=-1;
END;
CREATE TRIGGER retry_visual_policy AFTER UPDATE ON policy_clock BEGIN
 UPDATE visuals SET state=0 WHERE state=-1;
END;
CREATE TABLE visual_bands(
 bucket INTEGER NOT NULL, feature INTEGER NOT NULL REFERENCES visuals ON DELETE CASCADE,
 PRIMARY KEY(bucket,feature)
) STRICT, WITHOUT ROWID;
CREATE INDEX visual_owner ON visual_bands(feature);
CREATE VIRTUAL TABLE visual_words USING fts5(words,content='',contentless_delete=1);
CREATE TRIGGER drop_words AFTER DELETE ON visuals BEGIN
 DELETE FROM visual_words WHERE rowid=OLD.id;
END;
INSERT OR IGNORE INTO visuals(digest) SELECT digest FROM transcript_images ORDER BY rowid;
INSERT OR IGNORE INTO visuals(digest) SELECT image FROM book_pages WHERE image IS NOT NULL ORDER BY book,edition,page;
CREATE TRIGGER queue_turn AFTER INSERT ON transcript_images BEGIN
 INSERT INTO visuals(digest) VALUES(NEW.digest) ON CONFLICT(digest) DO UPDATE SET state=0 WHERE state=-1;
END;
CREATE TRIGGER queue_page AFTER INSERT ON book_pages WHEN NEW.image IS NOT NULL BEGIN
 INSERT INTO visuals(digest) VALUES(NEW.image) ON CONFLICT(digest) DO UPDATE SET state=0 WHERE state=-1;
END;
CREATE TRIGGER forget_turn_pixels AFTER DELETE ON images WHEN NOT EXISTS(SELECT 1 FROM page_images WHERE digest=OLD.digest) BEGIN
 DELETE FROM visuals WHERE digest=OLD.digest;
END;
CREATE TRIGGER forget_page_pixels AFTER DELETE ON page_images WHEN NOT EXISTS(SELECT 1 FROM images WHERE digest=OLD.digest) BEGIN
 DELETE FROM visuals WHERE digest=OLD.digest;
END;
