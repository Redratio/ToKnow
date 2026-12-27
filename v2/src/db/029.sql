ALTER TABLE daily_entries ADD COLUMN adaptive INTEGER NOT NULL DEFAULT 0
 CHECK(adaptive IN (0,1) AND (adaptive=0 OR remindAt IS NOT NULL));
ALTER TABLE reminders ADD COLUMN delivery TEXT CHECK(delivery IN ('standard','center'));
