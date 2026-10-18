import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import type { TaskStep } from '../../shared/types';
import { mapTaskStep, type TaskStepRow } from '../db/rows';

export interface NewTaskStep {
  text: string;
  plannedMin?: number;
}

function assertTaskOwned(
  db: Database.Database,
  taskId: string,
  profileId: string
): void {
  const owned = db
    .prepare(
      `SELECT 1 FROM task
       WHERE id = ? AND profile_id = ? AND deleted_at IS NULL`
    )
    .get(taskId, profileId);
  if (!owned) throw new Error('TASK_NOT_FOUND');
}

export function listSteps(
  db: Database.Database,
  taskId: string,
  profileId: string
): TaskStep[] {
  const rows = db
    .prepare(
      `SELECT s.* FROM task_step s
       JOIN task t ON t.id = s.task_id
       WHERE s.task_id = ? AND t.profile_id = ? AND t.deleted_at IS NULL
       ORDER BY s.order_index, s.id`
    )
    .all(taskId, profileId) as TaskStepRow[];
  return rows.map(mapTaskStep);
}

/** 删除某任务的旧步骤（确认草稿时整体替换）。先校验 profile 归属。 */
export function deleteStepsForTask(
  db: Database.Database,
  taskId: string,
  profileId: string
): void {
  assertTaskOwned(db, taskId, profileId);
  db.prepare('DELETE FROM task_step WHERE task_id = ?').run(taskId);
}

export function insertSteps(
  db: Database.Database,
  taskId: string,
  steps: NewTaskStep[],
  profileId: string
): TaskStep[] {
  assertTaskOwned(db, taskId, profileId);
  const now = Date.now();
  const start = (
    db
      .prepare(
        `SELECT COALESCE(MAX(order_index) + 1, 0) AS next
         FROM task_step WHERE task_id = ?`
      )
      .get(taskId) as { next: number }
  ).next;
  const ids: string[] = [];

  const tx = db.transaction(() => {
    const insert = db.prepare(
      `INSERT INTO task_step
        (id, task_id, order_index, text, planned_min, done, done_at,
         created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, 0, NULL, ?, ?)`
    );
    steps.forEach((step, index) => {
      const id = randomUUID();
      ids.push(id);
      insert.run(
        id,
        taskId,
        start + index,
        step.text,
        step.plannedMin ?? 0,
        now,
        now
      );
    });
  });
  tx();

  if (ids.length === 0) return [];
  const placeholders = ids.map(() => '?').join(', ');
  const rows = db
    .prepare(
      `SELECT * FROM task_step
       WHERE task_id = ? AND id IN (${placeholders})
       ORDER BY order_index, id`
    )
    .all(taskId, ...ids) as TaskStepRow[];
  return rows.map(mapTaskStep);
}

export function toggleStep(
  db: Database.Database,
  profileId: string,
  stepId: string,
  done: boolean,
  now: number
): TaskStep {
  const row = db
    .prepare(
      `SELECT s.* FROM task_step s
       JOIN task t ON t.id = s.task_id
       WHERE s.id = ? AND t.profile_id = ? AND t.deleted_at IS NULL`
    )
    .get(stepId, profileId) as TaskStepRow | undefined;
  if (!row) throw new Error('STEP_NOT_FOUND');

  db.prepare(
    'UPDATE task_step SET done = ?, done_at = ?, updated_at = ? WHERE id = ?'
  ).run(done ? 1 : 0, done ? now : null, now, stepId);

  const updated = db
    .prepare('SELECT * FROM task_step WHERE id = ?')
    .get(stepId) as TaskStepRow;
  return mapTaskStep(updated);
}
