CREATE INDEX course_versions ON revisions(topic,version DESC) WHERE json_type(payload,'$.course')='object';
CREATE INDEX concept_attempts ON revisions(topic,json_extract(payload,'$.assessment.node'),version DESC)
  WHERE json_type(payload,'$.assessment')='object';
