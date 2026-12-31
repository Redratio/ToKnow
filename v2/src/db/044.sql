-- Each event points to a conversation turn, without copying the deliverable.
ALTER TABLE project_log ADD COLUMN output_title TEXT;
ALTER TABLE project_log ADD COLUMN output_source INTEGER REFERENCES project_log(id);
ALTER TABLE project_log ADD COLUMN output_state TEXT CHECK(output_state IN ('draft','accepted','retired'));
CREATE INDEX project_output_name ON project_log(project,epoch,output_title,id DESC) WHERE output_title IS NOT NULL;
CREATE INDEX project_output_recent ON project_log(project,epoch,id DESC) WHERE output_title IS NOT NULL;
CREATE INDEX project_output_source ON project_log(output_source) WHERE output_source IS NOT NULL;
