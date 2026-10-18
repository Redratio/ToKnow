import type Database from 'better-sqlite3';
import type {
  AiRunResult,
  ApplyDebriefInput,
  ConfirmTaskDraftInput,
  Task
} from '../../shared/types';
import { run } from '../ai/aiService';
import type {
  ConcretizeOutput,
  DebriefOutput
} from '../ai/capabilities/schemas';
import type { FetchLike } from '../ai/modelAdapter';
import type { SecretStore } from '../ai/secretStore';
import {
  getLatestEvidenceForTask,
  updateEvidenceMeta
} from '../repositories/evidenceRepo';
import {
  getTaskById,
  listNodeIdsForTask,
  setTaskNotes,
  updateTaskDraft
} from '../repositories/taskRepo';
import {
  deleteStepsForTask,
  insertSteps,
  listSteps
} from '../repositories/taskStepRepo';

const BLOCKER_TYPES = new Set([
  'concept',
  'calculation',
  'misread',
  'time',
  'state',
  'none'
]);

function draftError(field: string): never {
  throw new Error(`INVALID_TASK_DRAFT:${field}`);
}

function materialOwned(
  db: Database.Database,
  profileId: string,
  materialId: string
): boolean {
  return (
    db
      .prepare(
        `SELECT 1 FROM material
         WHERE id = ? AND profile_id = ? AND deleted_at IS NULL`
      )
      .get(materialId, profileId) !== undefined
  );
}

/**
 * 生成具体化草稿。只读任务定位信息、调用 AI（或规则回退），
 * 绝不写 task / task_step；唯一的副作用是 `ai_call_log`。
 */
export async function concretizeTask(
  db: Database.Database,
  secrets: SecretStore,
  profileId: string,
  taskId: string,
  fetchImpl?: FetchLike
): Promise<AiRunResult<ConcretizeOutput>> {
  const task = getTaskById(db, taskId, profileId);
  if (!task) throw new Error('TASK_NOT_FOUND');

  const nodeId = listNodeIdsForTask(db, task.id)[0];
  return run<ConcretizeOutput>(
    db,
    secrets,
    profileId,
    {
      capability: 'task.concretize',
      input: {},
      locator: nodeId ? { taskId: task.id, nodeId } : { taskId: task.id }
    },
    fetchImpl
  );
}

/**
 * 用户确认草稿后一次性落库：更新任务字段并整体替换步骤。
 * 所有校验在事务前完成，跨档案资料直接抛 MATERIAL_NOT_FOUND，
 * 不做静默置空。
 */
export function confirmTaskDraft(
  db: Database.Database,
  profileId: string,
  input: ConfirmTaskDraftInput,
  nowMs: number
): Task {
  const task = getTaskById(db, input.taskId, profileId);
  if (!task) throw new Error('TASK_NOT_FOUND');
  // 已完成的任务不再接受结构改写：校验必须发生在任何写入之前。
  if (task.status === 'done') throw new Error('TASK_ALREADY_DONE');

  const draft = input.draft;
  if (typeof draft !== 'object' || draft === null) draftError('draft');

  const title = typeof draft.title === 'string' ? draft.title.trim() : '';
  if (title.length < 1 || title.length > 60) draftError('title');

  if (
    !Number.isInteger(draft.plannedMin) ||
    draft.plannedMin < 10 ||
    draft.plannedMin > 180
  ) {
    draftError('plannedMin');
  }

  if (!Array.isArray(draft.steps) || draft.steps.length < 1 || draft.steps.length > 6) {
    draftError('steps');
  }
  const steps = draft.steps.map((step) => {
    const text = typeof step?.text === 'string' ? step.text.trim() : '';
    if (text.length < 1 || text.length > 60) draftError('steps');
    if (
      !Number.isInteger(step.plannedMin) ||
      step.plannedMin < 1 ||
      step.plannedMin > 120
    ) {
      draftError('steps');
    }
    return { text, plannedMin: step.plannedMin };
  });

  const materialRefRaw =
    typeof draft.materialRef === 'string' ? draft.materialRef.trim() : '';
  if (materialRefRaw.length > 60) draftError('materialRef');

  const doneCriteria =
    typeof draft.doneCriteria === 'string' ? draft.doneCriteria.trim() : '';
  if (doneCriteria.length < 1 || doneCriteria.length > 80) {
    draftError('doneCriteria');
  }

  const materialId =
    typeof draft.materialId === 'string' && draft.materialId.trim().length > 0
      ? draft.materialId.trim()
      : null;
  if (materialId && !materialOwned(db, profileId, materialId)) {
    throw new Error('MATERIAL_NOT_FOUND');
  }

  const tx = db.transaction(() => {
    updateTaskDraft(
      db,
      task.id,
      profileId,
      {
        title,
        materialId,
        materialRef: materialRefRaw.length > 0 ? materialRefRaw : null,
        plannedMin: draft.plannedMin,
        doneCriteria
      },
      nowMs
    );
    deleteStepsForTask(db, task.id, profileId);
    insertSteps(db, task.id, steps, profileId);
  });
  tx();

  return {
    ...(getTaskById(db, task.id, profileId) ?? task),
    steps: listSteps(db, task.id, profileId)
  };
}

/**
 * 完成后的复盘。`run` 对 AI 失败永不 reject；`source === 'fallback'`
 * 即视为 AI 不可用，由渲染层把原文记入当天笔记。
 */
export async function debriefTask(
  db: Database.Database,
  secrets: SecretStore,
  profileId: string,
  taskId: string,
  text: string,
  fetchImpl?: FetchLike
): Promise<AiRunResult<DebriefOutput>> {
  const task = getTaskById(db, taskId, profileId);
  if (!task) throw new Error('TASK_NOT_FOUND');

  return run<DebriefOutput>(
    db,
    secrets,
    profileId,
    {
      capability: 'task.debrief',
      input: { reflection: text },
      locator: { taskId: task.id }
    },
    fetchImpl
  );
}

/**
 * 应用用户确认后的复盘结果：
 * - blockerType → 该任务最新一条 evidence 的 meta_json；
 * - nextAction → task.notes（用户可见，且不进入 AI 上下文）。
 */
export function applyDebrief(
  db: Database.Database,
  profileId: string,
  input: ApplyDebriefInput,
  nowMs: number
): Task {
  const task = getTaskById(db, input.taskId, profileId);
  if (!task) throw new Error('TASK_NOT_FOUND');
  if (!BLOCKER_TYPES.has(input.blockerType)) {
    throw new Error('INVALID_DEBRIEF:blockerType');
  }

  const latest = getLatestEvidenceForTask(db, task.id);
  // 合并到既有 meta_json，而不是替换掉其它字段；损坏的旧 JSON 从空对象开始。
  let meta: Record<string, unknown> = {};
  if (latest?.metaJson) {
    try {
      const parsed = JSON.parse(latest.metaJson) as unknown;
      if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
        meta = parsed as Record<string, unknown>;
      }
    } catch {
      meta = {};
    }
  }

  const nextAction =
    typeof input.nextAction === 'string' ? input.nextAction.trim() : '';
  // 用户确认没有下一步时显式清空备注，避免旧建议残留。
  const notes = nextAction.length > 0 ? nextAction.slice(0, 200) : null;

  const tx = db.transaction(() => {
    if (latest) {
      updateEvidenceMeta(
        db,
        latest.id,
        JSON.stringify({ ...meta, blockerType: input.blockerType })
      );
    }
    setTaskNotes(db, task.id, profileId, notes, nowMs);
  });
  tx();

  return getTaskById(db, task.id, profileId) ?? task;
}
