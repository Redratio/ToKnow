-- Owner-only project discovery. Only short descriptors, never raw dialogues.
CREATE TABLE project_terms(
  term TEXT NOT NULL, node INTEGER NOT NULL REFERENCES project_nodes ON DELETE CASCADE,
  PRIMARY KEY(term,node)
) STRICT, WITHOUT ROWID;
CREATE INDEX project_terms_by_node ON project_terms(node);
CREATE VIEW project_words AS
  WITH RECURSIVE positions(k) AS (VALUES(1) UNION ALL SELECT k+1 FROM positions WHERE k<280)
  SELECT lower(substr(n.name_key||' '||substr(n.purpose,1,160),k,2)) AS term,n.id AS node
  FROM project_nodes n CROSS JOIN positions
  WHERE k<=length(n.name_key)+min(length(n.purpose),160);
INSERT OR IGNORE INTO project_terms SELECT * FROM project_words;
CREATE TRIGGER project_words_create AFTER INSERT ON project_nodes BEGIN
  INSERT OR IGNORE INTO project_terms SELECT * FROM project_words WHERE node=new.id;
END;
CREATE TRIGGER project_words_edit AFTER UPDATE OF name_key,purpose ON project_nodes
WHEN old.name_key<>new.name_key OR old.purpose<>new.purpose BEGIN
  DELETE FROM project_terms WHERE node=new.id;
  INSERT OR IGNORE INTO project_terms SELECT * FROM project_words WHERE node=new.id;
END;

-- A bookmark never confers book membership or model access.
CREATE TABLE project_citations(
  id INTEGER PRIMARY KEY,uid TEXT NOT NULL UNIQUE,
  target INTEGER NOT NULL REFERENCES project_nodes,
  source INTEGER NOT NULL,book INTEGER NOT NULL,topic TEXT NOT NULL,edition INTEGER NOT NULL,
  section INTEGER NOT NULL,position INTEGER NOT NULL CHECK(position>=0),
  link_revision INTEGER NOT NULL,created INTEGER NOT NULL,
  CHECK(source<>target),
  UNIQUE(target,source,book,topic,edition,section,position),
  FOREIGN KEY(source,book,topic) REFERENCES project_books(project,book,topic) ON DELETE CASCADE,
  FOREIGN KEY(book,edition,section) REFERENCES book_sections(object_id,version,ordinal) ON DELETE CASCADE
) STRICT;
CREATE INDEX citations_by_target ON project_citations(target,id DESC);
CREATE INDEX citations_by_source ON project_citations(source,book,topic);
CREATE INDEX citations_by_section ON project_citations(book,edition,section);

-- Calendar dates follow the entered day. Untimed deadlines sort after timed
-- ones on that day, even when their ISO strings would sort first.
CREATE INDEX daily_priority ON daily_entries(
  substr(due,1,10),length(due)=10,julianday(due),object_id
) WHERE category='task' AND current=1 AND done=0 AND due IS NOT NULL;
