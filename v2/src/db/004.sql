-- IDs exposed across modules are UUIDs. Local joins and FTS postings use integers.
CREATE TABLE objects (
  id INTEGER PRIMARY KEY,
  uid TEXT NOT NULL UNIQUE,
  kind TEXT NOT NULL,
  origin TEXT NOT NULL,
  version INTEGER NOT NULL CHECK(version>0),
  head INTEGER NOT NULL,
  UNIQUE(kind,origin)
) STRICT;
CREATE INDEX object_feed ON objects(kind,head DESC);

-- Immutable revision register is also the transactional event stream.
CREATE TABLE changes (
  seq INTEGER PRIMARY KEY,
  object_id INTEGER NOT NULL REFERENCES objects,
  version INTEGER NOT NULL,
  action TEXT NOT NULL,
  source TEXT,
  occurred TEXT NOT NULL,
  UNIQUE(object_id,version)
) STRICT;
-- NULL means the source is already stored as the object's unique origin.
CREATE INDEX evidence_source ON changes(source,seq) WHERE source IS NOT NULL;
CREATE TABLE checkpoints (consumer TEXT PRIMARY KEY, seq INTEGER NOT NULL REFERENCES changes) STRICT;

CREATE TABLE resources (
  object_id INTEGER NOT NULL REFERENCES objects,
  version INTEGER NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  PRIMARY KEY(object_id,version),
  FOREIGN KEY(object_id,version) REFERENCES changes(object_id,version)
) STRICT;
CREATE TABLE aliases (
  name TEXT NOT NULL,
  object_id INTEGER NOT NULL REFERENCES objects,
  PRIMARY KEY(name,object_id)
) STRICT, WITHOUT ROWID;
CREATE INDEX aliases_by_object ON aliases(object_id);

CREATE TABLE links (
  object_id INTEGER NOT NULL,
  version INTEGER NOT NULL,
  subject INTEGER NOT NULL REFERENCES objects,
  predicate TEXT NOT NULL,
  target INTEGER NOT NULL REFERENCES objects,
  proof INTEGER NOT NULL,
  proof_version INTEGER NOT NULL,
  basis TEXT NOT NULL CHECK(basis IN ('explicit','inference','correction')),
  state TEXT NOT NULL CHECK(state IN ('active','rejected','ended')),
  valid_until TEXT,
  current INTEGER NOT NULL CHECK(current IN (0,1)),
  PRIMARY KEY(object_id,version),
  FOREIGN KEY(object_id,version) REFERENCES changes(object_id,version),
  FOREIGN KEY(proof,proof_version) REFERENCES changes(object_id,version)
) STRICT;
CREATE UNIQUE INDEX link_unique ON links(subject,predicate,target) WHERE current=1;
CREATE INDEX link_out ON links(subject,predicate,object_id) WHERE current=1 AND state='active';
CREATE INDEX link_in ON links(target,predicate,object_id) WHERE current=1 AND state='active';
CREATE INDEX link_proof ON links(proof,proof_version,object_id);

-- The original content lives only in its owner module.
CREATE VIRTUAL TABLE terms USING fts5(
  domain, words, content='', contentless_delete=1,
  tokenize="unicode61 tokenchars '_+#&'"
);
