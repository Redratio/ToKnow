-- Existing automatic recall never opts in to sharing a shortlist.
ALTER TABLE desk_recall ADD COLUMN semantic INTEGER NOT NULL DEFAULT 0 CHECK(semantic IN (0,1));
