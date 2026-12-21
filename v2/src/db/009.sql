-- Active leases and exceptions only. The immutable change stream stays the queue.
CREATE TABLE delivery_leases (
  consumer TEXT PRIMARY KEY,
  first_seq INTEGER NOT NULL REFERENCES changes,
  last_seq INTEGER NOT NULL REFERENCES changes,
  token TEXT UNIQUE,
  epoch INTEGER NOT NULL,
  attempts INTEGER NOT NULL CHECK(attempts BETWEEN 0 AND 3),
  ready_at INTEGER NOT NULL,
  CHECK(first_seq<=last_seq)
) STRICT;
CREATE TABLE delivery_issues (
  consumer TEXT NOT NULL,
  seq INTEGER NOT NULL REFERENCES changes,
  reason TEXT NOT NULL,
  failed_at INTEGER NOT NULL,
  PRIMARY KEY(consumer,seq)
) STRICT, WITHOUT ROWID;
