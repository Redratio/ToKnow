-- A derived draft refers to the exact upstream event visible when it was written.
ALTER TABLE project_log ADD COLUMN output_base INTEGER REFERENCES project_log(id);
CREATE INDEX project_output_base ON project_log(output_base) WHERE output_base IS NOT NULL;
ALTER TABLE project_log ADD COLUMN output_checked INTEGER REFERENCES project_log(id);
CREATE INDEX project_output_checked ON project_log(project,epoch,id DESC) WHERE output_checked IS NOT NULL;
CREATE INDEX project_output_target ON project_log(output_checked,id DESC) WHERE output_checked IS NOT NULL;
