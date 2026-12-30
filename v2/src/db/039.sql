-- Explicitly selected text only. Existing item links confer no reuse rights.
ALTER TABLE project_items ADD COLUMN exploration INTEGER NOT NULL DEFAULT 0 CHECK(exploration IN (0,1));
CREATE UNIQUE INDEX project_exploration ON project_items(project) WHERE exploration=1;
ALTER TABLE project_log ADD COLUMN practice TEXT CHECK(practice IS NULL OR (kind='dialogue' AND json_valid(practice)));
CREATE INDEX project_practice ON project_log(project,epoch,id DESC) WHERE practice IS NOT NULL;
