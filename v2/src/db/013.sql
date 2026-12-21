ALTER TABLE daily_entries ADD COLUMN remindAt TEXT;
CREATE INDEX daily_calendar ON daily_entries(coalesce(due,remindAt),object_id) WHERE current=1;
CREATE TABLE reminders(
 object_id INTEGER PRIMARY KEY REFERENCES objects,
 at_ms INTEGER NOT NULL, wake INTEGER, failures INTEGER NOT NULL DEFAULT 0,
 ticket TEXT, sent INTEGER
) STRICT;
CREATE INDEX reminders_next ON reminders(wake) WHERE wake IS NOT NULL;
CREATE INDEX reminders_claim ON reminders(ticket) WHERE ticket IS NOT NULL;
CREATE TABLE attention(
 object_id INTEGER PRIMARY KEY REFERENCES objects,
 version INTEGER NOT NULL, shown INTEGER NOT NULL
) STRICT;
CREATE TABLE attention_settings(
 id INTEGER PRIMARY KEY CHECK(id=1), quiet_until INTEGER NOT NULL DEFAULT 0,
 last_offer INTEGER NOT NULL DEFAULT 0
) STRICT;
INSERT INTO attention_settings(id) VALUES(1);
