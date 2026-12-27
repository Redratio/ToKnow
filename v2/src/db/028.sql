-- Candidate queue separate from pixel extraction. No duplicate image or transcript.
CREATE TABLE visual_settings(
 id INTEGER PRIMARY KEY CHECK(id=1), enabled INTEGER NOT NULL DEFAULT 0 CHECK(enabled IN (0,1)),
 next_at INTEGER NOT NULL DEFAULT 0
) STRICT;
INSERT INTO visual_settings(id) VALUES(1);
CREATE TABLE visual_tasks(
 feature INTEGER PRIMARY KEY REFERENCES visuals ON DELETE CASCADE,
 priority INTEGER NOT NULL, status INTEGER NOT NULL DEFAULT 0, attempts INTEGER NOT NULL DEFAULT 0
) STRICT;
CREATE INDEX visual_waiting ON visual_tasks(priority DESC,feature) WHERE status=0;
CREATE TABLE visual_tags(
 tag TEXT NOT NULL, feature INTEGER NOT NULL REFERENCES visuals ON DELETE CASCADE,
 PRIMARY KEY(tag,feature)
) STRICT, WITHOUT ROWID;
CREATE INDEX visual_tag_owner ON visual_tags(feature);
CREATE VIEW visual_priority AS
 SELECT v.id AS feature,
  CASE WHEN EXISTS(SELECT 1 FROM transcript_images i WHERE i.digest=v.digest LIMIT 1 OFFSET 1) THEN 5
       WHEN EXISTS(SELECT 1 FROM transcript_images i JOIN objects o ON o.kind='turn' AND o.origin=i.source_id
           JOIN desk_context c ON c.turn=o.id WHERE i.digest=v.digest) THEN 4
       WHEN EXISTS(SELECT 1 FROM transcript_images i JOIN transcript_images j ON j.source_id=i.source_id AND j.digest<>i.digest WHERE i.digest=v.digest) THEN 3
       WHEN EXISTS(SELECT 1 FROM book_pages p JOIN desk_context c ON c.book=p.book AND c.edition=p.edition
           JOIN book_sections s ON s.object_id=c.book AND s.version=c.edition AND s.ordinal=c.section
           WHERE p.image=v.digest AND p.page=s.page) THEN 4
       WHEN v.labels LIKE '%曲线%' OR v.labels LIKE '%表格%' OR v.labels LIKE '%交叉线%' THEN 2
       WHEN EXISTS(SELECT 1 FROM transcript_images i JOIN transcripts t ON t.source_id=i.source_id
                   WHERE i.digest=v.digest AND length(t.user_text)<=8) THEN 2
       WHEN EXISTS(SELECT 1 FROM transcript_images i WHERE i.digest=v.digest) THEN 1
       ELSE 0 END AS priority
 FROM visuals v WHERE v.state=1;
INSERT INTO visual_tasks(feature,priority) SELECT * FROM visual_priority;
CREATE TRIGGER visual_postprocess AFTER UPDATE OF state ON visuals WHEN NEW.state=1 BEGIN
 INSERT OR IGNORE INTO visual_tasks(feature,priority) SELECT * FROM visual_priority WHERE feature=NEW.id;
END;
CREATE TRIGGER visual_reuse AFTER INSERT ON transcript_images BEGIN
 UPDATE visual_tasks SET priority=5,status=CASE WHEN status=-1 THEN 0 ELSE status END
 WHERE feature=(SELECT id FROM visuals WHERE digest=NEW.digest);
END;
CREATE TRIGGER visual_lesson AFTER INSERT ON desk_context BEGIN
 UPDATE visual_tasks SET priority=max(4,priority) WHERE feature IN (
   SELECT v.id FROM objects o JOIN transcript_images i ON i.source_id=o.origin JOIN visuals v ON v.digest=i.digest WHERE o.id=NEW.turn
   UNION ALL
   SELECT v.id FROM book_sections s JOIN book_pages p ON p.book=s.object_id AND p.edition=s.version AND p.page=s.page
     JOIN visuals v ON v.digest=p.image WHERE s.object_id=NEW.book AND s.version=NEW.edition AND s.ordinal=NEW.section
 );
END;
CREATE TRIGGER visual_reset AFTER UPDATE OF state ON visuals WHEN OLD.state=1 AND NEW.state<>1 BEGIN
 DELETE FROM visual_tasks WHERE feature=OLD.id AND status<>-2;
 DELETE FROM visual_tags WHERE feature=OLD.id;
END;
CREATE INDEX visual_blocked_tasks ON visual_tasks(feature) WHERE status=-1;
CREATE TRIGGER visual_recheck_access AFTER INSERT ON access_rules BEGIN
 UPDATE visual_tasks SET status=0 WHERE status=-1;
END;
CREATE TRIGGER visual_recheck_policy AFTER UPDATE ON policy_clock BEGIN
 UPDATE visual_tasks SET status=0 WHERE status=-1;
END;
