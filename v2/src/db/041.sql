-- One opt-in, bounded cache per adopted project course. Never backfill grants.
CREATE TABLE project_ready(
  project INTEGER PRIMARY KEY REFERENCES project_courses(project) ON DELETE CASCADE,
  subject TEXT, checked INTEGER, sources TEXT CHECK(sources IS NULL OR json_valid(sources)),
  signature TEXT, exercise TEXT CHECK(exercise IS NULL OR json_valid(exercise)), expires INTEGER,
  served INTEGER, help TEXT CHECK(help IN ('primer','hint','solution')),
  token TEXT, retry INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'waiting'
) STRICT;
CREATE INDEX ready_retry ON project_ready(retry);
