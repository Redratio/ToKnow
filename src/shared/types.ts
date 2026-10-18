export type NodeKind = 'chapter' | 'section' | 'point';
export type TaskStatus = 'todo' | 'doing' | 'done' | 'skipped' | 'blocked';
export type TaskType = 'study' | 'review' | 'practice' | 'memorize' | 'mock' | 'other';
export type Intensity = 'floor' | 'standard' | 'sprint' | 'custom';
export type CapacitySource = 'intensity' | 'ai' | 'observed' | 'user';
export type MaterialKind = 'book' | 'question_bank' | 'past_paper' | 'notes' | 'other';
export type Specificity = 'coarse' | 'concrete';
export type SubjectCode = 'math' | 'english' | 'politics' | '825';

export interface Profile {
  id: string;
  name: string;
  examDate: string;
  dailyCapacityMin: number;
  timezone: string;
  active: boolean;
  intensity: Intensity;
  weeklyTargetDays: number;
  capacitySource: CapacitySource;
  capacityConfidence: number;
}

export interface Material {
  id: string;
  profileId: string;
  subjectId: string;
  title: string;
  kind: MaterialKind;
  edition: string | null;
  note: string | null;
  active: boolean;
}

export interface MaterialInput {
  subjectCode: SubjectCode;
  title: string;
  kind: MaterialKind;
  edition?: string;
  note?: string;
}

export interface MaterialPatchInput {
  title?: string;
  kind?: MaterialKind;
  edition?: string | null;
  note?: string | null;
  active?: boolean;
}

export interface MaterialListOptions {
  subjectId?: string;
  includeInactive?: boolean;
}

export interface TaskStep {
  id: string;
  taskId: string;
  orderIndex: number;
  text: string;
  plannedMin: number;
  done: boolean;
  doneAt: number | null;
}

export interface Subject {
  id: string;
  profileId: string;
  name: string;
  code: string;
  examWeight: number;
  color: string;
  orderIndex: number;
}

export interface Module {
  id: string;
  subjectId: string;
  name: string;
  examWeight: number;
  orderIndex: number;
}

export interface KnowledgeNode {
  id: string;
  moduleId: string;
  parentId: string | null;
  title: string;
  kind: NodeKind;
  examWeight: number;
  difficulty: number;
  targetMastery: number;
  orderIndex: number;
  syllabusVersion: string;
  description: string | null;
}

export interface UserNodeState {
  nodeId: string;
  selfRating: number;
  mastery: number;
  confidence: number;
  lastStudiedAt: number | null;
  nextReviewAt: number | null;
  reviewCount: number;
  updatedBy: 'self' | 'evidence' | 'mixed';
  updatedAt: number;
}

export interface Task {
  id: string;
  profileId: string;
  title: string;
  type: TaskType;
  plannedMin: number;
  actualMin: number | null;
  scheduledDate: string;
  status: TaskStatus;
  priorityScore: number;
  isMainline: boolean;
  source: 'manual' | 'plan' | 'llm' | 'journal';
  locked: boolean;
  notes: string | null;
  materialId: string | null;
  materialRef: string | null;
  specificity: Specificity;
  doneCriteria: string | null;
  steps?: TaskStep[];
  createdAt: number;
  updatedAt: number;
}

export interface DailyLog {
  id: string;
  profileId: string;
  date: string;
  sleepHours: number | null;
  energy: number | null;
  mood: number | null;
  focusSelf: number | null;
  note: string | null;
  checkinAt: number;
}

export interface TreeNode extends KnowledgeNode {
  state: UserNodeState;
  children: TreeNode[];
}

export interface TreeModule extends Module {
  nodes: TreeNode[];
}

export interface TreeSubject extends Subject {
  modules: TreeModule[];
}

export interface DailyPlan {
  date: string;
  mainline: Task | null;
  supporting: Task[];
  totalPlannedMin: number;
}

/** 引导期尚无档案，资料草稿用 subjectCode 而不是数据库 subjectId。 */
export interface OnboardingMaterialDraft {
  subjectCode: SubjectCode;
  title: string;
  kind: MaterialKind;
  edition?: string;
}

export interface OnboardingInterviewInput {
  answers: [string, string, string];
  acceptedCapacityMin?: number;
  acceptedTraits?: { key: string; text: string }[];
  acceptedRiskSubjects?: SubjectCode[];
}

export interface OnboardingInput {
  name: string;
  examDate: string;
  intensity: Intensity;
  weeklyTargetDays: number;
  dailyCapacityMin: number;
  materials: OnboardingMaterialDraft[];
  selfRatings: Record<string, number>;
  interview?: OnboardingInterviewInput;
}

export interface OnboardingResult {
  profile: Profile;
  warnings: string[];
}

export interface OnboardingPreviewInput {
  examDate: string;
  intensity: Intensity;
  dailyCapacityMin: number;
  weeklyTargetDays: number;
  materials: OnboardingMaterialDraft[];
  selfRatings: Record<string, number>;
  /** 第 5 步已接受的容量修正；存在时覆盖档位解析结果。 */
  acceptedCapacityMin?: number;
}

export interface OnboardingPreview {
  title: string;
  plannedMin: number;
  steps: { text: string; plannedMin: number }[];
  doneCriteria: string;
  rationale: string;
}

export interface DailyLogInput {
  date: string;
  sleepHours: number | null;
  energy: number | null;
  mood: number | null;
  focusSelf: number | null;
  note?: string | null;
}

export interface CompleteTaskInput {
  taskId: string;
  actualMin: number;
  performance: number;
}

export type BlockerType =
  | 'concept'
  | 'calculation'
  | 'misread'
  | 'time'
  | 'state'
  | 'none';

export interface TaskDraftStep {
  text: string;
  plannedMin: number;
}

/** 具体化草稿：确认前只存在于渲染层，确认后才写入任务与步骤。 */
export interface TaskDraft {
  title: string;
  materialId: string | null;
  materialRef: string;
  plannedMin: number;
  steps: TaskDraftStep[];
  doneCriteria: string;
  specificity: Specificity;
}

export interface ConfirmTaskDraftInput {
  taskId: string;
  draft: TaskDraft;
}

export interface ApplyDebriefInput {
  taskId: string;
  blockerType: BlockerType;
  nextAction: string | null;
}

export interface AppendDailyNoteInput {
  text: string;
}

/** `task.concretize` 的 AI/规则输出（渲染层只需要这几个字段）。 */
export interface ConcretizeDraft {
  title: string;
  materialId: string | null;
  materialRef: string;
  plannedMin: number;
  steps: TaskDraftStep[];
  doneCriteria: string;
  rationale: string;
  suggestedMaterial: { title: string; kind: MaterialKind } | null;
}

export interface DebriefDraft {
  blockerType: BlockerType;
  nextAction: string | null;
}

export interface DebriefTaskInput {
  taskId: string;
  text: string;
}

export interface CalendarDay {
  date: string;
  taskCount: number;
  doneCount: number;
  plannedMin: number;
  hasCheckIn: boolean;
  /** 去重后的学科代码，最多 3 个，按 subject.order_index 排序。 */
  subjectCodes: SubjectCode[];
}

export interface CalendarMonthView {
  year: number;
  month: number; // 1–12
  days: CalendarDay[];
  tasks: Task[];
  subjects: { code: SubjectCode; name: string; color: string }[];
}

export interface CalendarDayView {
  date: string;
  tasks: Task[];
  dailyLog: DailyLog | null;
}

export interface CreateTaskInput {
  title: string;
  date: string;
  plannedMin: number;
  nodeId?: string | null;
}

export interface MoveTaskInput {
  taskId: string;
  date: string;
}

export interface TodayView {
  date: string;
  daysLeft: number;
  plan: DailyPlan;
  dailyLog: DailyLog | null;
  completedCount: number;
  totalCount: number;
}

/** 今日页底部状态条：只读聚合，不包含日记或任务备注原文。 */
export interface NodeDetailView {
  node: KnowledgeNode;
  subjectName: string;
  subjectCode: SubjectCode;
  moduleName: string;
  state: UserNodeState | null;
  evidenceCount: number;
  tasks: Task[];
  taskCount: number;
}

/** node.ask 的输出形状，渲染层只做展示。 */
export interface NodeAnswer {
  answer: string;
  suggestedNext: string | null;
}

export interface StatsOverview {
  weekMinutes: number;
  /** 长度 7，index 0 最早，index 6 = 今天。 */
  weekByDay: number[];
  streakDays: number;
  subjects: { code: SubjectCode; name: string; mastery: number }[];
}

/** 近 7 天完成率给出的容量建议；null 表示样本不足、噪声内或刚拒绝过。 */
export interface CalibrationSuggestion {
  currentMin: number;
  suggestedMin: number;
  sampleDays: number;
  /** 0–1+，四舍五入到两位小数。 */
  actualRatio: number;
  reason: string;
}

export interface CompleteTaskResult {
  task: Task;
  mastery: Record<string, number>;
}

export interface BackupResult {
  dbPath: string;
  jsonPath: string;
}

/** AI 模型配置。密钥永远不在这里，而是单独加密存储。 */
export interface AiConfig {
  enabled: boolean;
  baseUrl: string;
  model: string;
  confirmBeforeSend: boolean;
  timeoutMs: number;
}

/** 渲染层可见的 AI 设置：只暴露掩码，永远不含明文密钥。 */
export interface AiSettingsView extends AiConfig {
  hasKey: boolean;
  keyMask: string;
  /** 当前系统是否能使用加密存储。false 时密钥不会被保存。 */
  secretsAvailable: boolean;
}

export interface AiSettingsSaveInput {
  enabled?: boolean;
  baseUrl?: string;
  model?: string;
  confirmBeforeSend?: boolean;
  timeoutMs?: number;
  /** undefined = 保持原密钥，null = 清除，非空字符串 = 替换。 */
  apiKey?: string | null;
}

export type AiTestResult =
  | { ok: true; latencyMs: number; model: string }
  | { ok: false; errorCode: string };

/**
 * 渲染层只能传定位信息，不能传 AI 上下文。
 * 主进程会用 profileId + locator 重新构建上下文。
 */
export interface AiLocator {
  taskId?: string;
  nodeId?: string;
  date?: string;
}

export interface AiRunRequest {
  capability: string;
  input: unknown;
  locator?: AiLocator;
}

/** `run` 对 AI 失败永不抛错：返回 ok:true 的规则回退结果。 */
export type AiRunResult<O = unknown> = {
  ok: true;
  output: O;
  source: 'ai' | 'fallback';
  errorCode?: string;
};

export interface AiCapabilityInfo {
  id: string;
  implemented: boolean;
}
