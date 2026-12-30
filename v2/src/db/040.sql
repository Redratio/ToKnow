-- A proposal stays with its answer. Only the owner's explicit selection activates it.
ALTER TABLE project_log ADD COLUMN route TEXT CHECK(route IS NULL OR (kind='dialogue' AND json_valid(route)));
CREATE TABLE project_courses(
  project INTEGER PRIMARY KEY REFERENCES project_nodes ON DELETE CASCADE,
  proposal INTEGER REFERENCES project_log ON DELETE CASCADE,
  source INTEGER REFERENCES objects ON DELETE CASCADE,
  edition INTEGER,
  CHECK((proposal IS NOT NULL AND source IS NULL AND edition IS NULL) OR
        (proposal IS NULL AND source IS NOT NULL AND edition IS NOT NULL AND edition>0))
) STRICT;
CREATE INDEX project_course_source ON project_courses(source);
CREATE INDEX practice_by_skill ON project_log(project,epoch,json_extract(practice,'$.part.node'),id DESC)
  WHERE practice IS NOT NULL;
