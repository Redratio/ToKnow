import type Database from 'better-sqlite3';

export interface EvidenceMetaRow {
  id: string;
  taskId: string;
  metaJson: string | null;
  createdAt: number;
}

/**
 * 某个任务最新的一条证据（`created_at` 最新；同一毫秒按插入顺序取最后一条）。
 * 调用方必须先用 profile 校验任务归属，本函数只按 task_id 读取。
 */
export function getLatestEvidenceForTask(
  db: Database.Database,
  taskId: string
): EvidenceMetaRow | null {
  const row = db
    .prepare(
      `SELECT id, task_id, meta_json, created_at
       FROM evidence
       WHERE task_id = ?
       ORDER BY created_at DESC, rowid DESC
       LIMIT 1`
    )
    .get(taskId) as
    | {
        id: string;
        task_id: string;
        meta_json: string | null;
        created_at: number;
      }
    | undefined;
  if (!row) return null;
  return {
    id: row.id,
    taskId: row.task_id,
    metaJson: row.meta_json,
    createdAt: row.created_at
  };
}

export function updateEvidenceMeta(
  db: Database.Database,
  evidenceId: string,
  metaJson: string
): void {
  db.prepare('UPDATE evidence SET meta_json = ? WHERE id = ?').run(
    metaJson,
    evidenceId
  );
}
