-- Explicit constraints follow the adopted course. Forecasts are never persisted.
ALTER TABLE project_courses ADD COLUMN limits TEXT CHECK(limits IS NULL OR json_valid(limits));
CREATE INDEX project_exam_window ON project_courses(json_extract(limits,'$.exam'),project) WHERE limits IS NOT NULL;
