-- Existing windows and classic clients use the unnamed main scene.
ALTER TABLE project_log ADD COLUMN scene TEXT NOT NULL DEFAULT '' CHECK(length(scene) IN (0,36));
CREATE INDEX project_scene_history ON project_log(project,scene,id DESC);
CREATE INDEX project_scene_practice ON project_log(project,scene,epoch,id DESC) WHERE practice IS NOT NULL;
CREATE TABLE scene_checkpoints(
  project INTEGER NOT NULL REFERENCES project_nodes ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK(revision>0),
  body TEXT NOT NULL, caret INTEGER NOT NULL CHECK(caret>=0),
  tail INTEGER NOT NULL CHECK(tail>=caret), touched INTEGER NOT NULL,
  scene TEXT NOT NULL CHECK(length(scene) IN (0,36)),
  PRIMARY KEY(project,scene)
) STRICT;
INSERT INTO scene_checkpoints SELECT project,revision,body,caret,tail,touched,'' FROM project_drafts;
DROP TABLE project_drafts;
ALTER TABLE scene_checkpoints RENAME TO project_drafts;
CREATE INDEX recent_project_draft ON project_drafts(touched DESC) WHERE body<>'';
CREATE INDEX project_scene_recent ON project_drafts(project,touched DESC,scene);
CREATE INDEX project_scene_list ON project_drafts(project) WHERE scene<>'';
