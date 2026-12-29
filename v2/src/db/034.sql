-- Project dialogue has no global transcript postings. Only a local project
-- reader can supply history. Decisions invalidate older conversational hints.
CREATE TABLE project_log(
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  project INTEGER NOT NULL REFERENCES project_nodes,
  uid TEXT NOT NULL UNIQUE, created INTEGER NOT NULL, epoch INTEGER NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('dialogue','decision')),
  prompt TEXT NOT NULL, answer TEXT,
  CHECK((kind='decision' AND answer IS NULL) OR (kind='dialogue' AND answer IS NOT NULL))
) STRICT;
CREATE INDEX project_log_recent ON project_log(project,id DESC);
CREATE INDEX project_decisions ON project_log(project,id DESC) WHERE kind='decision';
