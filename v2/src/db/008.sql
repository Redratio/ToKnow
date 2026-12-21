-- Local, evidence-backed claims. No automatic extraction or model read tool.
CREATE TABLE claims (
  object_id INTEGER NOT NULL,
  version INTEGER NOT NULL,
  request_id TEXT NOT NULL UNIQUE,
  fingerprint TEXT NOT NULL,
  facet TEXT NOT NULL,
  scope TEXT NOT NULL,
  statement TEXT NOT NULL,
  basis TEXT NOT NULL CHECK(basis IN ('self_report','observation','hypothesis','correction')),
  state TEXT NOT NULL CHECK(state IN ('candidate','accepted','rejected','ended')),
  valid_from INTEGER,
  valid_until INTEGER,
  current INTEGER NOT NULL CHECK(current IN (0,1)),
  PRIMARY KEY(object_id,version),
  FOREIGN KEY(object_id,version) REFERENCES changes(object_id,version),
  CHECK(valid_until IS NULL OR valid_from IS NULL OR valid_until>valid_from)
) STRICT;
CREATE UNIQUE INDEX one_active_claim ON claims(object_id) WHERE current=1;
CREATE INDEX claim_facet ON claims(scope,facet,state,object_id DESC) WHERE current=1;
CREATE TABLE claim_evidence (
  claim_id INTEGER NOT NULL,
  claim_version INTEGER NOT NULL,
  source_id INTEGER NOT NULL,
  source_version INTEGER NOT NULL,
  stance TEXT NOT NULL CHECK(stance IN ('supports','opposes')),
  part TEXT NOT NULL CHECK(part IN ('user','assistant','progress','body')),
  start_offset INTEGER NOT NULL CHECK(start_offset>=0),
  end_offset INTEGER NOT NULL CHECK(end_offset>start_offset),
  PRIMARY KEY(claim_id,claim_version,source_id),
  FOREIGN KEY(claim_id,claim_version) REFERENCES claims(object_id,version),
  FOREIGN KEY(source_id,source_version) REFERENCES changes(object_id,version)
) STRICT, WITHOUT ROWID;
CREATE INDEX claims_by_evidence ON claim_evidence(source_id,source_version,claim_id,claim_version);
