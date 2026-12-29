-- Locally addressed ideas have no transcript, daily or reminder postings.
CREATE TABLE project_notes(
  id INTEGER PRIMARY KEY, uid TEXT NOT NULL UNIQUE,
  project INTEGER NOT NULL REFERENCES project_nodes,
  created INTEGER NOT NULL, body TEXT NOT NULL,
  withdrawn INTEGER NOT NULL DEFAULT 0 CHECK(withdrawn IN (0,1))
) STRICT;
CREATE INDEX project_notes_recent ON project_notes(project,id DESC) WHERE withdrawn=0;
CREATE INDEX project_last_dialogue ON project_log(id DESC) WHERE kind='dialogue';
