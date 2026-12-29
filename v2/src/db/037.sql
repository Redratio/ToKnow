-- Priority is an explicit local choice. Existing projects stay ordinary.
ALTER TABLE project_nodes ADD COLUMN priority INTEGER NOT NULL DEFAULT 0
  CHECK(priority IN (0,1) AND (kind='project' OR priority=0));
CREATE INDEX project_priority ON project_nodes(id DESC) WHERE priority=1 AND state='active';
CREATE INDEX recent_project_reading ON project_reading(touched DESC,project);
CREATE INDEX recent_project_items ON project_items(id DESC,project) WHERE enabled=1;
CREATE INDEX recent_open_tasks ON daily_entries(object_id DESC)
  WHERE category='task' AND current=1 AND done=0 AND due IS NULL;
CREATE INDEX imminent_tasks ON daily_entries(julianday(due),object_id)
  WHERE category='task' AND current=1 AND done=0 AND length(due)>10;
