import type Database from 'better-sqlite3';
import type {
  NodeDetailView,
  SubjectCode,
  Task,
  UserNodeState
} from '../../shared/types';
import {
  mapNode,
  mapState,
  mapTask,
  type NodeRow,
  type StateRow,
  type TaskRow
} from '../db/rows';

interface DetailNodeRow extends NodeRow {
  module_name: string;
  subject_name: string;
  subject_code: string;
}

/**
 * 节点详情只读视图。节点必须属于当前 profile 且沿
 * knowledge_node → module → subject 均未软删除，否则 NODE_NOT_FOUND。
 */
export function getNodeDetail(
  db: Database.Database,
  profileId: string,
  nodeId: string
): NodeDetailView {
  const row = db
    .prepare(
      `SELECT n.*, m.name AS module_name, s.name AS subject_name,
              s.code AS subject_code
       FROM knowledge_node n
       JOIN module m ON m.id = n.module_id
       JOIN subject s ON s.id = m.subject_id
       WHERE n.id = ? AND s.profile_id = ?
         AND n.deleted_at IS NULL AND m.deleted_at IS NULL
         AND s.deleted_at IS NULL`
    )
    .get(nodeId, profileId) as DetailNodeRow | undefined;
  if (!row) throw new Error('NODE_NOT_FOUND');

  const stateRow = db
    .prepare(
      'SELECT * FROM user_node_state WHERE profile_id = ? AND node_id = ?'
    )
    .get(profileId, nodeId) as StateRow | undefined;

  const evidence = db
    .prepare('SELECT COUNT(*) AS c FROM evidence WHERE node_id = ?')
    .get(nodeId) as { c: number };

  const taskRows = db
    .prepare(
      `SELECT t.* FROM task t
       JOIN task_node tn ON tn.task_id = t.id
       WHERE tn.node_id = ? AND t.profile_id = ? AND t.deleted_at IS NULL
       ORDER BY t.scheduled_date DESC, t.id DESC
       LIMIT 20`
    )
    .all(nodeId, profileId) as TaskRow[];

  const total = db
    .prepare(
      `SELECT COUNT(*) AS c FROM task t
       JOIN task_node tn ON tn.task_id = t.id
       WHERE tn.node_id = ? AND t.profile_id = ? AND t.deleted_at IS NULL`
    )
    .get(nodeId, profileId) as { c: number };

  const state: UserNodeState | null = stateRow ? mapState(stateRow) : null;
  const tasks: Task[] = taskRows.map(mapTask);

  return {
    node: mapNode(row),
    subjectName: row.subject_name,
    subjectCode: row.subject_code as SubjectCode,
    moduleName: row.module_name,
    state,
    evidenceCount: evidence.c,
    tasks,
    taskCount: total.c
  };
}
