CREATE TABLE images (digest TEXT PRIMARY KEY, mime TEXT NOT NULL, bytes BLOB NOT NULL) STRICT;
CREATE TABLE transcript_images (
  source_id TEXT REFERENCES transcripts(source_id) ON DELETE CASCADE,
  digest TEXT REFERENCES images(digest),
  PRIMARY KEY(source_id,digest)
) STRICT;
CREATE INDEX image_uses ON transcript_images(digest);
