-- The clock here is when a revision was recorded. It is not an inferred life-event date.
ALTER TABLE changes ADD COLUMN domain TEXT
  AS (substr(action,1,instr(action,'.')-1)) VIRTUAL;
ALTER TABLE changes ADD COLUMN instant INTEGER
  AS (CAST(round(unixepoch(occurred,'subsec')*1000) AS INTEGER)) VIRTUAL;
CREATE INDEX change_time ON changes(domain,instant DESC,seq DESC);

-- Sparse index: a turn joins a topic by a real source ID, never by a similar title.
CREATE TABLE topic_entries (
  topic INTEGER NOT NULL REFERENCES objects,
  member INTEGER NOT NULL REFERENCES objects,
  domain TEXT NOT NULL,
  instant INTEGER NOT NULL,
  head INTEGER NOT NULL REFERENCES changes,
  via INTEGER REFERENCES objects,
  PRIMARY KEY(topic,member)
) STRICT, WITHOUT ROWID;
CREATE INDEX topic_time ON topic_entries(topic,domain,instant DESC,head DESC);
CREATE INDEX topics_of ON topic_entries(member);

-- Slow authoritative projection, used only at migration or explicit rebuild.
CREATE VIEW topic_source AS
  SELECT id AS topic,id AS member,NULL AS via FROM objects WHERE kind='learning'
  UNION
  SELECT a.id,t.id,NULL FROM revisions r
    JOIN objects a ON a.kind='learning' AND a.origin=r.topic
    JOIN objects t ON t.kind='turn' AND t.origin=r.source_id
    WHERE r.source_id GLOB 'codex:*'
  UNION
  SELECT subject,target,object_id FROM links WHERE current=1 AND predicate='uses' AND state='active';
CREATE VIEW topic_projection AS
  SELECT s.topic,s.member,o.kind AS domain,c.instant,o.head,s.via FROM topic_source s
    JOIN objects o ON o.id=s.member JOIN changes c ON c.seq=o.head;
INSERT INTO topic_entries SELECT * FROM topic_projection;

-- This trigger only visits the newly written revision and its one source.
CREATE TRIGGER topic_learning AFTER UPDATE OF head ON objects WHEN NEW.kind='learning'
BEGIN
  INSERT OR REPLACE INTO topic_entries(topic,member,domain,instant,head,via)
    SELECT NEW.id,NEW.id,NEW.kind,c.instant,c.seq,NULL FROM changes c WHERE c.seq=NEW.head;
  INSERT OR IGNORE INTO topic_entries(topic,member,domain,instant,head,via)
    SELECT NEW.id,t.id,t.kind,c.instant,t.head,NULL FROM revisions r
      JOIN objects t ON t.kind='turn' AND t.origin=r.source_id
      JOIN changes c ON c.seq=t.head WHERE r.topic=NEW.origin AND r.version=NEW.version
        AND r.source_id GLOB 'codex:*';
END;
CREATE TRIGGER topic_resource AFTER UPDATE OF head ON objects WHEN NEW.kind='resource' AND OLD.head>0
BEGIN
  UPDATE topic_entries SET head=NEW.head,instant=(SELECT instant FROM changes WHERE seq=NEW.head)
    WHERE member=NEW.id;
END;
CREATE TRIGGER topic_uses AFTER INSERT ON links WHEN NEW.predicate='uses' AND NEW.current=1
BEGIN
  DELETE FROM topic_entries WHERE topic=NEW.subject AND member=NEW.target;
  INSERT INTO topic_entries(topic,member,domain,instant,head,via)
    SELECT NEW.subject,o.id,o.kind,c.instant,o.head,NEW.object_id FROM objects o
      JOIN changes c ON c.seq=o.head WHERE NEW.state='active' AND o.id=NEW.target;
END;
