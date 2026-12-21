-- A versioned local policy. Kind rules set ceilings, object rules can only narrow them.
CREATE TABLE access_rules (
  revision INTEGER PRIMARY KEY,
  scope TEXT NOT NULL,
  can_store INTEGER NOT NULL CHECK(can_store IN (0,1)),
  can_assist INTEGER NOT NULL CHECK(can_assist IN (0,1)),
  can_send INTEGER NOT NULL CHECK(can_send IN (0,1)),
  recorded_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
) STRICT;
CREATE INDEX access_latest ON access_rules(scope,revision DESC);
