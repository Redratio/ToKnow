-- A feedback entry is tied to one visible task revision and an original turn.
CREATE TABLE project_feedback(
  turn INTEGER PRIMARY KEY REFERENCES project_log(id) ON DELETE CASCADE,
  link INTEGER NOT NULL REFERENCES project_items(id) ON DELETE CASCADE,
  revision INTEGER NOT NULL CHECK(revision>0),
  version INTEGER NOT NULL CHECK(version>0),
  state TEXT NOT NULL CHECK(state IN ('partial','defer','resume','done','reopen','clear')),
  remaining TEXT CHECK(length(remaining) BETWEEN 1 AND 72),
  deferred_day TEXT CHECK(length(deferred_day)=10),
  CHECK((state='defer')=(deferred_day IS NOT NULL))
) STRICT;
CREATE INDEX feedback_by_link ON project_feedback(link,revision,version,turn DESC);
-- A project can have a current handoff even before it has any daily tasks.
ALTER TABLE project_log ADD COLUMN progress_subject TEXT;
ALTER TABLE project_log ADD COLUMN progress_left TEXT CHECK(length(progress_left) BETWEEN 1 AND 72);
ALTER TABLE project_log ADD COLUMN progress_skip TEXT;
ALTER TABLE project_log ADD COLUMN progress_guess INTEGER CHECK(progress_guess IS NULL OR (progress_guess=1 AND progress_left IS NOT NULL));
CREATE INDEX project_progress ON project_log(project,id DESC) WHERE progress_subject IS NOT NULL;
CREATE INDEX recent_progress ON project_log(id DESC,project) WHERE progress_subject IS NOT NULL;
CREATE TRIGGER feedback_wake AFTER INSERT ON project_feedback BEGIN
  UPDATE project_kits SET body=NULL,signature=NULL,retry=0,token=NULL,state='waiting'
    WHERE project=(SELECT project FROM project_log WHERE id=NEW.turn);
END;
