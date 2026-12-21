-- NULL means an ordinary JSON message list, including all rows from earlier versions.
-- Otherwise text fields in the list store UTF-16 lengths into the two role columns.
ALTER TABLE transcripts ADD COLUMN message_digest TEXT
  CHECK(message_digest IS NULL OR (messages IS NOT NULL AND length(message_digest)=64));
