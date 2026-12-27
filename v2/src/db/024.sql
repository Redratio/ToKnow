-- One replaceable local checkpoint. Never indexed as conversation or learning evidence.
CREATE TABLE desk_state (
  id INTEGER PRIMARY KEY CHECK(id=1),
  revision INTEGER NOT NULL,
  payload TEXT
) STRICT;
INSERT INTO desk_state VALUES(1,0,NULL);
CREATE TABLE desk_images (
  digest TEXT PRIMARY KEY,
  bytes BLOB NOT NULL
) STRICT;
-- Forgetting a related object also invalidates the local derivative.
CREATE TRIGGER desk_forget AFTER UPDATE OF kind ON objects
WHEN NEW.kind='forgotten' AND EXISTS (
  SELECT 1 FROM desk_state WHERE instr(payload,OLD.uid)>0
)
BEGIN
  UPDATE desk_state SET revision=revision+1,payload=NULL;
  DELETE FROM desk_images;
END;
