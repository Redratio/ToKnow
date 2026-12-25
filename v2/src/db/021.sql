CREATE TABLE lesson_jobs(
  topic TEXT PRIMARY KEY, version INTEGER NOT NULL, token TEXT UNIQUE NOT NULL,
  epoch INTEGER NOT NULL, signature TEXT NOT NULL, expires INTEGER NOT NULL,
  state TEXT NOT NULL CHECK(state IN ('queued','running','ready','failed','quota','invalid')),
  result TEXT CHECK(result IS NULL OR json_valid(result)),
  FOREIGN KEY(topic,version) REFERENCES revisions(topic,version) ON DELETE CASCADE
) STRICT;
CREATE INDEX lesson_expiry ON lesson_jobs(expires);
CREATE TABLE lesson_spend(token TEXT PRIMARY KEY, started INTEGER NOT NULL) STRICT;
CREATE TABLE lesson_help(
  topic TEXT NOT NULL, version INTEGER NOT NULL, digest TEXT NOT NULL,
  help TEXT NOT NULL CHECK(help IN ('hint','solution')), PRIMARY KEY(topic,digest),
  FOREIGN KEY(topic,version) REFERENCES revisions(topic,version) ON DELETE CASCADE
) STRICT;
CREATE TRIGGER discard_lesson AFTER INSERT ON revisions BEGIN
  DELETE FROM lesson_jobs WHERE topic=new.topic;
END;
CREATE TRIGGER discard_restricted_lessons AFTER UPDATE ON policy_clock BEGIN
  DELETE FROM lesson_jobs;
END;
CREATE TRIGGER discard_changed_grants AFTER INSERT ON access_rules BEGIN
  DELETE FROM lesson_jobs;
END;
