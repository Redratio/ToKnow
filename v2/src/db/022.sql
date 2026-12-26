CREATE INDEX learning_focus_versions ON revisions(topic,version DESC)
WHERE json_type(payload,'$.continueWith') IS NOT NULL;
