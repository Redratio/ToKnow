-- Leave old history unclassified on upgrade.
ALTER TABLE transcripts ADD COLUMN daily_only INTEGER NOT NULL DEFAULT 0 CHECK(daily_only IN (0,1));
