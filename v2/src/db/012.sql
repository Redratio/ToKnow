CREATE TABLE daily_entries (
 object_id INTEGER NOT NULL, version INTEGER NOT NULL,
 category TEXT NOT NULL CHECK(category IN ('note','task')),
 title TEXT NOT NULL, detail TEXT NOT NULL, due TEXT, done INTEGER NOT NULL CHECK(done IN (0,1)),
 current INTEGER NOT NULL CHECK(current IN (0,1)),
 CHECK(category='task' OR (due IS NULL AND done=0)),
 PRIMARY KEY(object_id,version),
 FOREIGN KEY(object_id,version) REFERENCES changes(object_id,version)
) STRICT, WITHOUT ROWID;
CREATE UNIQUE INDEX daily_current ON daily_entries(object_id) WHERE current=1;
CREATE INDEX daily_date ON daily_entries(due,object_id) WHERE current=1;
CREATE INDEX daily_match ON daily_entries(category,title,due) WHERE current=1 AND done=0;
