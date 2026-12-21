CREATE INDEX step_0_attempts ON revisions(topic,json_extract(payload,'$.steps[0].node'),version DESC)
  WHERE json_type(payload,'$.steps[0]')='object';
CREATE INDEX step_1_attempts ON revisions(topic,json_extract(payload,'$.steps[1].node'),version DESC)
  WHERE json_type(payload,'$.steps[1]')='object';
CREATE INDEX step_2_attempts ON revisions(topic,json_extract(payload,'$.steps[2].node'),version DESC)
  WHERE json_type(payload,'$.steps[2]')='object';
