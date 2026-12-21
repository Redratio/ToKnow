ALTER TABLE transcripts ADD COLUMN messages TEXT CHECK(json_valid(messages) OR messages IS NULL);
CREATE TABLE excluded_threads (id TEXT PRIMARY KEY) STRICT;
