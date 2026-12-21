-- Association with a user-confirmed projection. It does not grant access to the raw text.
CREATE TABLE learning_receipts (
  revision INTEGER PRIMARY KEY REFERENCES revisions(seq),
  source_id TEXT NOT NULL REFERENCES transcripts(source_id)
) STRICT;
CREATE INDEX receipts_by_turn ON learning_receipts(source_id);
CREATE TRIGGER receipt_topic AFTER INSERT ON learning_receipts
BEGIN
  INSERT OR IGNORE INTO topic_entries(topic,member,domain,instant,head,via)
    SELECT a.id,t.id,t.kind,c.instant,t.head,NULL FROM revisions r
      JOIN objects a ON a.kind='learning' AND a.origin=r.topic
      JOIN objects t ON t.kind='turn' AND t.origin=NEW.source_id
      JOIN changes c ON c.seq=t.head WHERE r.seq=NEW.revision;
END;
DROP VIEW topic_projection;
CREATE VIEW topic_projection AS
  SELECT s.topic,s.member,o.kind AS domain,c.instant,o.head,s.via FROM topic_source s
    JOIN objects o ON o.id=s.member JOIN changes c ON c.seq=o.head
  UNION
  SELECT a.id,t.id,t.kind,c.instant,t.head,NULL FROM learning_receipts b
    JOIN revisions r ON r.seq=b.revision
    JOIN objects a ON a.kind='learning' AND a.origin=r.topic
    JOIN objects t ON t.kind='turn' AND t.origin=b.source_id
    JOIN changes c ON c.seq=t.head;
