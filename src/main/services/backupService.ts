import type Database from 'better-sqlite3';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import type { BackupResult } from '../../shared/types';
import {
  mapDailyLog,
  mapMaterial,
  mapNode,
  mapState,
  mapTask,
  mapTaskStep,
  type DailyLogRow,
  type MaterialRow,
  type NodeRow,
  type StateRow,
  type TaskRow,
  type TaskStepRow
} from '../db/rows';
import { getActiveProfile } from '../repositories/profileRepo';
import { listSubjects } from '../repositories/treeRepo';

function stamp(now: Date): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return [
    now.getFullYear(),
    pad(now.getMonth() + 1),
    pad(now.getDate()),
    '-',
    pad(now.getHours()),
    pad(now.getMinutes()),
    pad(now.getSeconds())
  ].join('');
}

export async function exportBackup(
  db: Database.Database,
  destDir: string,
  now = new Date()
): Promise<BackupResult> {
  mkdirSync(destDir, { recursive: true });
  const base = `toknow-backup-${stamp(now)}`;
  const dbPath = path.join(destDir, `${base}.db`);
  const jsonPath = path.join(destDir, `${base}.json`);

  await db.backup(dbPath);

  const profile = getActiveProfile(db);

  const payload = {
    exportedAt: now.toISOString(),
    profile,
    subjects: profile ? listSubjects(db, profile.id) : [],
    // 以下各表都只导出当前 profile 的数据；.db 副本仍是完整数据库。
    nodes: (
      profile
        ? (db
            .prepare(
              `SELECT n.* FROM knowledge_node n
               JOIN module m ON m.id = n.module_id
               JOIN subject s ON s.id = m.subject_id
               WHERE s.profile_id = ? AND n.deleted_at IS NULL
                 AND m.deleted_at IS NULL AND s.deleted_at IS NULL`
            )
            .all(profile.id) as NodeRow[])
        : []
    ).map(mapNode),
    states: (
      profile
        ? (db
            .prepare(
              `SELECT st.* FROM user_node_state st
               JOIN knowledge_node n ON n.id = st.node_id
               JOIN module m ON m.id = n.module_id
               JOIN subject s ON s.id = m.subject_id
               WHERE st.profile_id = ?
                 AND n.deleted_at IS NULL AND m.deleted_at IS NULL
                 AND s.deleted_at IS NULL`
            )
            .all(profile.id) as StateRow[])
        : []
    ).map(mapState),
    tasks: (
      profile
        ? (db
            .prepare(
              'SELECT * FROM task WHERE profile_id = ? AND deleted_at IS NULL'
            )
            .all(profile.id) as TaskRow[])
        : []
    )
      // 任务备注与日记原文同属反思层原文：JSON 默认导出置空，
      // `.db` 副本保留原文。
      .map((row) => ({ ...mapTask(row), notes: null })),
    // 反思层原文不进入默认导出：保留数值字段，note 置空。
    dailyLogs: (
      profile
        ? (db
            .prepare(
              `SELECT * FROM daily_log
               WHERE profile_id = ? AND deleted_at IS NULL
               ORDER BY date`
            )
            .all(profile.id) as DailyLogRow[])
        : []
    ).map((row) => ({ ...mapDailyLog(row), note: null })),
    // 资料库包含已停用项；软删除项不属于当前档案的可见数据。
    // 资料备注同样属于反思层原文：JSON 置空，`.db` 副本保留。
    materials: (
      profile
        ? (db
            .prepare(
              `SELECT * FROM material
               WHERE profile_id = ? AND deleted_at IS NULL
               ORDER BY subject_id, created_at, id`
            )
            .all(profile.id) as MaterialRow[])
        : []
    ).map((row) => ({ ...mapMaterial(row), note: null })),
    // 步骤只随未删除且属于当前档案的任务导出。
    taskSteps: (
      profile
        ? (db
            .prepare(
              `SELECT s.* FROM task_step s
               JOIN task t ON t.id = s.task_id
               WHERE t.profile_id = ? AND t.deleted_at IS NULL
               ORDER BY s.task_id, s.order_index, s.id`
            )
            .all(profile.id) as TaskStepRow[])
        : []
    ).map(mapTaskStep)
    // 设置（含 ai.keyCipher）、ai_call_log 与任何密钥材料永不进入 JSON 导出。
  };

  writeFileSync(jsonPath, JSON.stringify(payload, null, 2), 'utf8');
  return { dbPath, jsonPath };
}
