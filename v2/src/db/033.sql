-- A logical workspace lives inside one physical personal store. NULL parent
-- denotes an independent project. Existing evidence is not reclassified.
CREATE TABLE project_nodes(
  id INTEGER PRIMARY KEY, uid TEXT UNIQUE NOT NULL,
  kind TEXT NOT NULL CHECK(kind IN ('workspace','project')),
  parent INTEGER REFERENCES project_nodes(id) ON DELETE RESTRICT,
  name TEXT NOT NULL, name_key TEXT NOT NULL, purpose TEXT NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('active','paused','archived')),
  revision INTEGER NOT NULL CHECK(revision>0),
  CHECK(kind='project' OR parent IS NULL)
) STRICT;
CREATE UNIQUE INDEX project_names ON project_nodes(kind,coalesce(parent,0),name_key);
CREATE INDEX project_children ON project_nodes(parent,kind,id DESC);
CREATE INDEX project_directory ON project_nodes(kind,id DESC);
CREATE INDEX project_lookup ON project_nodes(kind,name_key,id DESC);

-- Version-pinned references. The topic must exist on this exact edition.
CREATE TABLE project_books(
  id INTEGER PRIMARY KEY,
  project INTEGER NOT NULL REFERENCES project_nodes,
  book INTEGER NOT NULL, edition INTEGER NOT NULL, topic TEXT NOT NULL,
  excerpts INTEGER NOT NULL CHECK(excerpts IN (0,1)),
  figures INTEGER NOT NULL DEFAULT 0 CHECK(figures IN (0,1) AND figures<=excerpts),
  revision INTEGER NOT NULL CHECK(revision>0),
  enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
  CHECK(enabled>=excerpts),
  UNIQUE(project,book,topic),
  FOREIGN KEY(book,edition,topic) REFERENCES book_topics ON DELETE CASCADE
) STRICT;
CREATE INDEX project_by_book ON project_books(book,edition,topic,project);
CREATE INDEX project_by_topic ON project_books(project,enabled,topic,id DESC);
CREATE INDEX project_shelf ON project_books(project,enabled,id DESC);
CREATE INDEX project_shared_topic ON project_books(project,topic,id DESC) WHERE enabled=1 AND excerpts=1;
CREATE INDEX project_shared_shelf ON project_books(project,id DESC) WHERE enabled=1 AND excerpts=1;

-- Changing edition never moves a checkpoint onto unrelated text.
CREATE TABLE project_reading(
  project INTEGER NOT NULL, book INTEGER NOT NULL, topic TEXT NOT NULL,
  edition INTEGER NOT NULL, section INTEGER NOT NULL, position INTEGER NOT NULL CHECK(position>=0),
  note TEXT NOT NULL, revision INTEGER NOT NULL CHECK(revision>0),
  touched INTEGER NOT NULL,
  PRIMARY KEY(project,book,topic,edition),
  FOREIGN KEY(project,book,topic) REFERENCES project_books(project,book,topic) ON DELETE CASCADE,
  FOREIGN KEY(book,edition,topic) REFERENCES book_topics ON DELETE CASCADE,
  FOREIGN KEY(book,edition,section) REFERENCES book_sections(object_id,version,ordinal) ON DELETE CASCADE
) STRICT, WITHOUT ROWID;
CREATE INDEX reading_sources ON project_reading(book,edition,section);
CREATE INDEX reading_recent ON project_reading(project,touched DESC);

-- The work itself is distinct from reference books. No transcript, task
-- or learning payload is copied. Membership confers no model permission.
CREATE TABLE project_items(
  id INTEGER PRIMARY KEY, project INTEGER NOT NULL REFERENCES project_nodes,
  object_id INTEGER NOT NULL, version INTEGER NOT NULL,
  enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
  revision INTEGER NOT NULL CHECK(revision>0),
  UNIQUE(project,object_id),
  FOREIGN KEY(object_id,version) REFERENCES changes(object_id,version)
) STRICT;
CREATE INDEX items_by_project ON project_items(project,enabled,id DESC);
CREATE INDEX items_by_source ON project_items(object_id,version);
