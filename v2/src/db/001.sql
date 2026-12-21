PRAGMA application_id=0x544b5031;
CREATE TABLE revisions (
  seq INTEGER PRIMARY KEY, topic TEXT NOT NULL, version INTEGER NOT NULL,
  request_id TEXT UNIQUE NOT NULL, source_id TEXT NOT NULL,
  payload TEXT NOT NULL CHECK(json_valid(payload)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now')),
  UNIQUE(topic, version)
) STRICT;
CREATE INDEX revisions_source ON revisions(source_id);
CREATE TABLE transcripts (
  source_id TEXT PRIMARY KEY, conversation_id TEXT NOT NULL,
  user_text TEXT NOT NULL, assistant_text TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
