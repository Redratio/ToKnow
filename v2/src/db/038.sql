-- Local checkpoints only. Keep the revision on clear to reject late writers.
CREATE TABLE project_drafts(
  project INTEGER PRIMARY KEY REFERENCES project_nodes ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK(revision>0),
  body TEXT NOT NULL, caret INTEGER NOT NULL CHECK(caret>=0),
  tail INTEGER NOT NULL CHECK(tail>=caret), touched INTEGER NOT NULL
) STRICT;
CREATE INDEX recent_project_draft ON project_drafts(touched DESC) WHERE body<>'';
