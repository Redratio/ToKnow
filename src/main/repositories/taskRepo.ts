import type Database from 'better-sqlite3';
import type { Task } from '../../shared/types';
import { mapTask, type TaskRow } from '../db/rows';

export function insertTask(db: Database.Database, task: Task): void {
  // 任务引用的资料必须属于同一个 profile，防止跨 profile 关联。
  if (task.materialId) {
    const owned = db
      .prepare(
        `SELECT 1 FROM material
         WHERE id = ? AND profile_id = ? AND deleted_at IS NULL`
      )
      .get(task.materialId, task.profileId);
    if (!owned) throw new Error('MATERIAL_NOT_FOUND');
  }

  db.prepare(
    `INSERT INTO task
      (id, profile_id, title, type, planned_min, actual_min, scheduled_date,
       status, priority_score, is_mainline, source, locked, notes,
       material_id, material_ref, specificity, done_criteria,
       created_at, updated_at, deleted_at, device_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?)`
  ).run(
    task.id,
    task.profileId,
    task.title,
    task.type,
    task.plannedMin,
    task.actualMin,
    task.scheduledDate,
    task.status,
    task.priorityScore,
    task.isMainline ? 1 : 0,
    task.source,
    task.locked ? 1 : 0,
    task.notes,
    task.materialId,
    task.materialRef,
    task.specificity,
    task.doneCriteria,
    task.createdAt,
    task.updatedAt,
    'local'
  );
}

export function linkTaskNode(
  db: Database.Database,
  taskId: string,
  nodeId: string,
  weight = 1
): void {
  // 任务与节点必须属于同一个 profile：沿 node → module → subject 校验，
  // 防止跨 profile 的节点被挂到本 profile 的任务上。
  const owned = db
    .prepare(
      `SELECT 1
       FROM task t
       JOIN knowledge_node n ON n.id = ?
       JOIN module m ON m.id = n.module_id
       JOIN subject s ON s.id = m.subject_id
       WHERE t.id = ? AND t.profile_id = s.profile_id
         AND n.deleted_at IS NULL AND m.deleted_at IS NULL AND s.deleted_at IS NULL`
    )
    .get(nodeId, taskId);
  if (!owned) throw new Error('NODE_NOT_FOUND');
  db.prepare(
    `INSERT OR REPLACE INTO task_node (task_id, node_id, weight) VALUES (?, ?, ?)`
  ).run(taskId, nodeId, weight);
}

export function listTasksForDate(
  db: Database.Database,
  profileId: string,
  date: string
): Task[] {
  const rows = db
    .prepare(
      `SELECT * FROM task
       WHERE profile_id = ? AND scheduled_date = ? AND deleted_at IS NULL
       ORDER BY is_mainline DESC, priority_score DESC`
    )
    .all(profileId, date) as TaskRow[];
  return rows.map(mapTask);
}

export function getTaskById(
  db: Database.Database,
  taskId: string,
  profileId?: string
): Task | null {
  const row = (
    profileId
      ? db
          .prepare(
            'SELECT * FROM task WHERE id = ? AND profile_id = ? AND deleted_at IS NULL'
          )
          .get(taskId, profileId)
      : db
          .prepare('SELECT * FROM task WHERE id = ? AND deleted_at IS NULL')
          .get(taskId)
  ) as TaskRow | undefined;
  return row ? mapTask(row) : null;
}

export function markTaskMainline(
  db: Database.Database,
  taskId: string,
  profileId: string,
  nowMs: number
): void {
  db.prepare(
    `UPDATE task SET is_mainline = 1, updated_at = ?
     WHERE id = ? AND profile_id = ? AND deleted_at IS NULL`
  ).run(nowMs, taskId, profileId);
}

export function markTaskDone(
  db: Database.Database,
  taskId: string,
  actualMin: number,
  nowMs: number
): void {
  db.prepare(
    `UPDATE task SET status = 'done', actual_min = ?, updated_at = ? WHERE id = ?`
  ).run(actualMin, nowMs, taskId);
}

export interface TaskDraftPatch {
  title: string;
  materialId: string | null;
  materialRef: string | null;
  plannedMin: number;
  doneCriteria: string;
}

/** 确认具体化草稿：只更新草稿字段，并把 specificity 置为 concrete。 */
export function updateTaskDraft(
  db: Database.Database,
  taskId: string,
  profileId: string,
  patch: TaskDraftPatch,
  nowMs: number
): void {
  db.prepare(
    `UPDATE task
     SET title = ?, material_id = ?, material_ref = ?, planned_min = ?,
         specificity = 'concrete', done_criteria = ?, updated_at = ?
     WHERE id = ? AND profile_id = ? AND deleted_at IS NULL`
  ).run(
    patch.title,
    patch.materialId,
    patch.materialRef,
    patch.plannedMin,
    patch.doneCriteria,
    nowMs,
    taskId,
    profileId
  );
}

/** 复盘产生的下一步动作只写 task.notes；该字段永不进入 AI 上下文。 */
export function setTaskNotes(
  db: Database.Database,
  taskId: string,
  profileId: string,
  notes: string | null,
  nowMs: number
): void {
  db.prepare(
    `UPDATE task SET notes = ?, updated_at = ?
     WHERE id = ? AND profile_id = ? AND deleted_at IS NULL`
  ).run(notes, nowMs, taskId, profileId);
}

export function listNodeIdsForTask(
  db: Database.Database,
  taskId: string
): string[] {
  const rows = db
    .prepare('SELECT node_id FROM task_node WHERE task_id = ?')
    .all(taskId) as { node_id: string }[];
  return rows.map((r) => r.node_id);
}

export function listTasksForMonth(
  db: Database.Database,
  profileId: string,
  startDate: string,
  endDate: string
): Task[] {
  const rows = db
    .prepare(
      `SELECT * FROM task
       WHERE profile_id = ? AND scheduled_date BETWEEN ? AND ? AND deleted_at IS NULL
       ORDER BY scheduled_date, is_mainline DESC, priority_score DESC`
    )
    .all(profileId, startDate, endDate) as TaskRow[];
  return rows.map(mapTask);
}

export function updateTaskDate(
  db: Database.Database,
  taskId: string,
  date: string,
  nowMs: number
): void {
  db.prepare(
    `UPDATE task SET scheduled_date = ?, updated_at = ? WHERE id = ? AND deleted_at IS NULL`
  ).run(date, nowMs, taskId);
}
