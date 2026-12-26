-- A reminder may belong to a different calendar day from the deadline.
DROP INDEX daily_calendar;
CREATE INDEX daily_reminder_date ON daily_entries(remindAt,object_id)
WHERE current=1 AND remindAt IS NOT NULL;
