-- Separate consent for a non-course project. One replaceable draft per project.
CREATE TABLE project_kits(
  project INTEGER PRIMARY KEY REFERENCES project_nodes ON DELETE CASCADE,
  grant_id TEXT NOT NULL, topic TEXT, refs TEXT CHECK(refs IS NULL OR json_valid(refs)),
  signature TEXT, body TEXT CHECK(body IS NULL OR json_valid(body)),
  token TEXT, retry INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'waiting'
) STRICT;
CREATE INDEX kit_retry ON project_kits(retry);

-- Wake only affected projects. Never enqueue work for an unapproved project.
CREATE TRIGGER kit_decision AFTER INSERT ON project_log WHEN NEW.kind='decision' BEGIN
  UPDATE project_kits SET body=NULL,signature=NULL,retry=0,token=NULL,state='waiting' WHERE project=NEW.project;
END;
CREATE TRIGGER kit_goal AFTER UPDATE OF name,purpose ON project_nodes
WHEN NEW.name<>OLD.name OR NEW.purpose<>OLD.purpose BEGIN
  UPDATE project_kits SET body=NULL,signature=NULL,retry=0,token=NULL,state='waiting' WHERE project=NEW.id;
END;
CREATE TRIGGER kit_daily AFTER INSERT ON daily_entries WHEN NEW.category='task' BEGIN
  UPDATE project_kits SET body=NULL,signature=NULL,retry=0,token=NULL,state='waiting'
    WHERE project IN (SELECT project FROM project_items WHERE object_id=NEW.object_id AND enabled=1);
END;
CREATE TRIGGER kit_link AFTER INSERT ON project_items BEGIN
  UPDATE project_kits SET retry=0 WHERE project=NEW.project AND token IS NULL;
END;
CREATE TRIGGER kit_relink AFTER UPDATE ON project_items BEGIN
  UPDATE project_kits SET body=NULL,signature=NULL,retry=0,token=NULL,state='waiting' WHERE project=NEW.project;
END;
CREATE TRIGGER kit_unlink AFTER DELETE ON project_items BEGIN
  UPDATE project_kits SET body=NULL,signature=NULL,retry=0,token=NULL,state='waiting' WHERE project=OLD.project;
END;
CREATE TRIGGER kit_book AFTER INSERT ON project_books WHEN NEW.excerpts=1 BEGIN
  UPDATE project_kits SET retry=0 WHERE project=NEW.project AND token IS NULL;
END;
CREATE TRIGGER kit_edition AFTER UPDATE ON project_books WHEN NEW.excerpts=1 OR OLD.excerpts=1 BEGIN
  UPDATE project_kits SET body=NULL,signature=NULL,retry=0,token=NULL,state='waiting' WHERE project=NEW.project;
END;
