CREATE TABLE policy_clock(id INTEGER PRIMARY KEY CHECK(id=1),generation INTEGER NOT NULL) STRICT;
INSERT INTO policy_clock VALUES(1,0);
CREATE TABLE recording_pause(id INTEGER PRIMARY KEY CHECK(id=1)) STRICT;
CREATE TABLE privacy_labels(
 object_id INTEGER PRIMARY KEY REFERENCES objects, level TEXT NOT NULL CHECK(level IN ('ordinary','private','sensitive'))
) STRICT;
CREATE TABLE consents(
 object_id INTEGER NOT NULL REFERENCES objects, provider TEXT NOT NULL, model TEXT NOT NULL,
 purpose TEXT NOT NULL, PRIMARY KEY(object_id,provider,model,purpose)
) STRICT, WITHOUT ROWID;
CREATE TABLE withdrawals(
 object_id INTEGER PRIMARY KEY REFERENCES objects, mode TEXT NOT NULL CHECK(mode IN ('inactive','trash')),
 since INTEGER NOT NULL, deadline INTEGER
) STRICT;
CREATE INDEX withdrawal_due ON withdrawals(deadline) WHERE deadline IS NOT NULL;
CREATE TABLE hidden(
 object_id INTEGER NOT NULL REFERENCES objects, root INTEGER NOT NULL REFERENCES withdrawals ON DELETE CASCADE,
 PRIMARY KEY(object_id,root)
) STRICT, WITHOUT ROWID;
CREATE INDEX hidden_by_root ON hidden(root);
CREATE VIEW available AS SELECT * FROM objects o WHERE o.kind<>'forgotten'
 AND NOT EXISTS(SELECT 1 FROM hidden h WHERE h.object_id=o.id);

CREATE TABLE event_times(
 object_id INTEGER NOT NULL, version INTEGER NOT NULL, revision INTEGER NOT NULL,
 happened INTEGER NOT NULL, ends INTEGER, valid_from INTEGER, valid_until INTEGER,
 basis TEXT NOT NULL, description TEXT NOT NULL, revised INTEGER NOT NULL, current INTEGER NOT NULL,
 PRIMARY KEY(object_id,version,revision),
 FOREIGN KEY(object_id,version) REFERENCES changes(object_id,version)
) STRICT;
CREATE UNIQUE INDEX latest_annotation ON event_times(object_id,version) WHERE current=1;
CREATE INDEX overlapping_events ON event_times(ends,object_id,version) WHERE current=1 AND ends IS NOT NULL;
CREATE TABLE chronology(
 object_id INTEGER PRIMARY KEY REFERENCES objects, domain TEXT NOT NULL, stamp INTEGER NOT NULL, head INTEGER NOT NULL
) STRICT;
CREATE INDEX recall_order ON chronology(domain,stamp DESC,head DESC);
CREATE TRIGGER remember_time AFTER UPDATE OF head ON objects WHEN OLD.head>0
BEGIN
 DELETE FROM chronology WHERE object_id=NEW.id;
END;
CREATE TABLE study_plans(
 topic INTEGER PRIMARY KEY REFERENCES objects, revision INTEGER NOT NULL, source_version INTEGER NOT NULL,
 route TEXT NOT NULL, resources TEXT NOT NULL, interval_days INTEGER NOT NULL, due INTEGER NOT NULL,
 baseline TEXT NOT NULL, pending TEXT
) STRICT;
CREATE INDEX review_due ON study_plans(due);
CREATE TABLE plan_history(
 topic INTEGER NOT NULL REFERENCES objects, revision INTEGER NOT NULL, snapshot TEXT NOT NULL,
 PRIMARY KEY(topic,revision)
) STRICT, WITHOUT ROWID;
