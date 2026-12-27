-- A narrow desk preference, separate from raw transcript export or general AI access.
CREATE TABLE desk_recall (
  id INTEGER PRIMARY KEY CHECK(id=1),
  mode TEXT NOT NULL CHECK(mode IN ('ask','auto','off'))
) STRICT;
INSERT INTO desk_recall VALUES(1,'ask');

-- Only opaque links and offsets. Recheck visibility and sharing on every use.
CREATE TABLE desk_context (
  turn INTEGER PRIMARY KEY REFERENCES objects,
  learning INTEGER NOT NULL REFERENCES objects,
  book INTEGER REFERENCES objects,
  edition INTEGER,
  section INTEGER,
  start INTEGER
) STRICT;
CREATE INDEX desk_context_learning ON desk_context(learning,turn DESC);
CREATE INDEX desk_context_book ON desk_context(book) WHERE book IS NOT NULL;
CREATE TRIGGER desk_context_forget AFTER UPDATE OF kind ON objects WHEN NEW.kind='forgotten'
BEGIN
  DELETE FROM desk_context WHERE turn=OLD.id OR learning=OLD.id OR book=OLD.id;
END;
