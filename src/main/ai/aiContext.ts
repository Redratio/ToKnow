import type Database from 'better-sqlite3';
import {
  daysBetween,
  getStudyDate,
  isCalendarDate
} from '../../shared/date';
import type {
  AiLocator,
  Intensity,
  MaterialKind,
  Specificity,
  TaskStatus,
  TaskType
} from '../../shared/types';
import { listMaterials } from '../repositories/materialRepo';
import { getProfileById } from '../repositories/profileRepo';
import { getTaskById, listTasksForMonth } from '../repositories/taskRepo';
import { listSteps } from '../repositories/taskStepRepo';
import {
  listModules,
  listPlannerNodes,
  listSubjects
} from '../repositories/treeRepo';

/**
 * 上下文白名单（来自设计文档 §3.5）：
 *
 * | 能力                | 可读                                              | 禁止                         |
 * |---------------------|---------------------------------------------------|------------------------------|
 * | onboard.interview   | 强度档位、材料库、三问回答                        | 设备信息、路径               |
 * | task.concretize     | 节点标题与权重、材料库、容量、近 7 天完成聚合     | 日记原文、任务备注原文       |
 * | task.debrief        | 本次任务标题、步骤、实际用时、用户本次复盘输入    | 历史日记原文、其他任务备注   |
 * | node.ask            | 节点、掌握度、证据摘要                            | 日记原文、其他科目未选节点   |
 * | log.quickCapture    | 用户当次输入、近 7 天任务标题                     | 日记原文                     |
 *
 * 这是代码边界：本模块是唯一构建 AI 上下文的入口，绝不 import
 * `dailyLogRepo`，也绝不把仓库行对象整体塞进上下文。所有字段都手工挑选。
 */
export interface MaterialView {
  id: string;
  title: string;
  kind: MaterialKind;
  subjectCode: string;
  edition: string | null;
}

export interface NodeView {
  id: string;
  title: string;
  subjectName: string;
  subjectCode: string;
  moduleName: string;
  examWeight: number;
  mastery: number;
  targetMastery: number;
  lastStudiedAt: number | null;
}

export interface TaskStepView {
  text: string;
  plannedMin: number;
  done: boolean;
}

export interface TaskView {
  id: string;
  title: string;
  type: TaskType;
  plannedMin: number;
  actualMin: number | null;
  scheduledDate: string;
  status: TaskStatus;
  materialId: string | null;
  materialRef: string | null;
  specificity: Specificity;
  steps: TaskStepView[];
}

export interface AiContext {
  profile: {
    examDate: string;
    daysLeft: number;
    intensity: Intensity;
    capacityMin: number;
  };
  materials: MaterialView[];
  node?: NodeView;
  task?: TaskView;
  recentCompletion?: { days: number; plannedMin: number; actualMin: number };
  /**
   * 近 7 天（含待办）任务标题。`log.quickCapture` 的白名单字段：
   * 只保留标题，用于把一句话归到既有任务。不包含备注、日记或任何原文。
   */
  recentTaskTitles?: string[];
}

/**
 * 无档案时的空上下文。仅用于 `requiresProfile !== false` 的能力在
 * 引导期（profile 尚未创建）返回规则回退，绝不触发数据库读取或联网。
 */
export const EMPTY_CONTEXT: AiContext = {
  profile: {
    examDate: '',
    daysLeft: 0,
    intensity: 'standard',
    capacityMin: 0
  },
  materials: [],
  recentCompletion: { days: 0, plannedMin: 0, actualMin: 0 },
  recentTaskTitles: []
};

const MAX_LOCATOR_LENGTH = 200;

function pickLocatorString(value: unknown): string | undefined {
  return typeof value === 'string' &&
    value.length > 0 &&
    value.length <= MAX_LOCATOR_LENGTH
    ? value
    : undefined;
}

/** IPC 参数不可信：只保留字符串定位符，其余字段一律丢弃。 */
export function normalizeLocator(value: unknown): AiLocator {
  if (typeof value !== 'object' || value === null) return {};
  const raw = value as Record<string, unknown>;
  const taskId = pickLocatorString(raw.taskId);
  const nodeId = pickLocatorString(raw.nodeId);
  const date = isCalendarDate(raw.date) ? raw.date : undefined;
  return { taskId, nodeId, date };
}

function addDays(date: string, delta: number): string {
  const parsed = new Date(`${date}T00:00:00Z`);
  parsed.setUTCDate(parsed.getUTCDate() + delta);
  return parsed.toISOString().slice(0, 10);
}

function pickMaterials(
  db: Database.Database,
  profileId: string
): MaterialView[] {
  const subjectCode = new Map(
    listSubjects(db, profileId).map((subject) => [subject.id, subject.code])
  );
  // listMaterials 只返回当前 profile 的启用资料；这里仍然逐字段挑选，
  // 尤其排除 material.note（可能是用户随手记下的原文）。
  return listMaterials(db, profileId).map((material) => ({
    id: material.id,
    title: material.title,
    kind: material.kind,
    subjectCode: subjectCode.get(material.subjectId) ?? '',
    edition: material.edition
  }));
}

function pickNode(
  db: Database.Database,
  profileId: string,
  nodeId: string | undefined
): NodeView | undefined {
  if (!nodeId) return undefined;
  const planner = listPlannerNodes(db, profileId).find(
    (candidate) => candidate.nodeId === nodeId
  );
  if (!planner) return undefined;

  const subjects = new Map(
    listSubjects(db, profileId).map((subject) => [subject.id, subject])
  );
  const modules = new Map(
    listModules(db, profileId).map((module) => [module.id, module])
  );
  const subject = subjects.get(planner.subjectId);
  const module = modules.get(planner.moduleId);

  return {
    id: planner.nodeId,
    title: planner.title,
    subjectName: subject?.name ?? '',
    subjectCode: subject?.code ?? '',
    moduleName: module?.name ?? '',
    examWeight: planner.examWeight,
    mastery: planner.mastery,
    targetMastery: planner.targetMastery,
    lastStudiedAt: planner.lastStudiedAt
  };
}

function pickTask(
  db: Database.Database,
  profileId: string,
  taskId: string | undefined
): TaskView | undefined {
  if (!taskId) return undefined;
  const task = getTaskById(db, taskId, profileId);
  if (!task) return undefined;

  // task.notes 永远不进入上下文；这里逐字段挑选，不做对象展开。
  return {
    id: task.id,
    title: task.title,
    type: task.type,
    plannedMin: task.plannedMin,
    actualMin: task.actualMin,
    scheduledDate: task.scheduledDate,
    status: task.status,
    materialId: task.materialId,
    materialRef: task.materialRef,
    specificity: task.specificity,
    steps: listSteps(db, task.id, profileId).map((step) => ({
      text: step.text,
      plannedMin: step.plannedMin,
      done: step.done
    }))
  };
}

function recentCompletionFor(
  db: Database.Database,
  profileId: string,
  referenceDate: string
): { days: number; plannedMin: number; actualMin: number; titles: string[] } {
  const windowStart = addDays(referenceDate, -6);
  // 只使用聚合值与任务标题；忽略 notes 等自由文本字段。
  const tasks = listTasksForMonth(db, profileId, windowStart, referenceDate);
  const done = tasks.filter((task) => task.status === 'done');
  const days = new Set(done.map((task) => task.scheduledDate)).size;
  const plannedMin = done.reduce((sum, task) => sum + task.plannedMin, 0);
  const actualMin = done.reduce((sum, task) => sum + (task.actualMin ?? 0), 0);
  const titles = [...new Set(tasks.map((task) => task.title))].slice(0, 24);
  return { days, plannedMin, actualMin, titles };
}

/**
 * 主进程唯一的 AI 上下文构建入口。渲染层传入的 `locator` 只会被当作
 * 定位键；所有内容都从数据库按当前 profile 重新读取。
 */
export function buildContext(
  db: Database.Database,
  profileId: string,
  locator: AiLocator = {},
  now: Date = new Date()
): AiContext {
  const profile = getProfileById(db, profileId);
  if (!profile) throw new Error('PROFILE_NOT_FOUND');

  const safe = normalizeLocator(locator);
  const referenceDate = safe.date ?? getStudyDate(now);
  const recent = recentCompletionFor(db, profileId, referenceDate);

  const context: AiContext = {
    profile: {
      examDate: profile.examDate,
      daysLeft: daysBetween(referenceDate, profile.examDate),
      intensity: profile.intensity,
      capacityMin: profile.dailyCapacityMin
    },
    materials: pickMaterials(db, profileId),
    recentCompletion: {
      days: recent.days,
      plannedMin: recent.plannedMin,
      actualMin: recent.actualMin
    },
    recentTaskTitles: recent.titles
  };

  const node = pickNode(db, profileId, safe.nodeId);
  if (node) context.node = node;

  const task = pickTask(db, profileId, safe.taskId);
  if (task) context.task = task;

  return context;
}
