import type Database from 'better-sqlite3';

/** Reads and JSON-parses a setting. Missing or corrupt values fall back. */
export function getSetting<T>(
  db: Database.Database,
  key: string,
  fallback: T
): T {
  const row = db
    .prepare('SELECT value_json FROM setting WHERE key = ?')
    .get(key) as { value_json: string } | undefined;
  if (!row) return fallback;
  try {
    return JSON.parse(row.value_json) as T;
  } catch {
    return fallback;
  }
}

export function setSetting(
  db: Database.Database,
  key: string,
  value: unknown,
  nowMs: number = Date.now()
): void {
  db.prepare(
    `INSERT INTO setting (key, value_json, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET
       value_json = excluded.value_json,
       updated_at = excluded.updated_at`
  ).run(key, JSON.stringify(value), nowMs);
}

export function deleteSetting(db: Database.Database, key: string): void {
  db.prepare('DELETE FROM setting WHERE key = ?').run(key);
}
