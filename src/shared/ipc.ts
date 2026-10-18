import type {
  AiRunRequest,
  AiRunResult,
  AiSettingsSaveInput,
  AiSettingsView,
  AiTestResult,
  AppendDailyNoteInput,
  ApplyDebriefInput,
  BackupResult,
  CalibrationSuggestion,
  CalendarDayView,
  CalendarMonthView,
  CompleteTaskInput,
  CompleteTaskResult,
  ConcretizeDraft,
  ConfirmTaskDraftInput,
  CreateTaskInput,
  DailyLog,
  DailyLogInput,
  DebriefDraft,
  DebriefTaskInput,
  Material,
  MaterialInput,
  MaterialListOptions,
  MaterialPatchInput,
  MoveTaskInput,
  NodeDetailView,
  OnboardingInput,
  OnboardingPreview,
  OnboardingPreviewInput,
  OnboardingResult,
  Profile,
  StatsOverview,
  Task,
  TaskStep,
  TodayView,
  TreeSubject
} from './types';

export const IPC = {
  bootstrap: 'app:bootstrap',
  onboarding: 'profile:onboarding',
  onboardingPreview: 'profile:onboarding:preview',
  today: 'plan:today',
  statsOverview: 'stats:overview',
  calibrationGet: 'calibration:get',
  calibrationApply: 'calibration:apply',
  completeTask: 'task:complete',
  concretizeTask: 'task:concretize',
  confirmTaskDraft: 'task:confirmDraft',
  toggleStep: 'task:toggleStep',
  debriefTask: 'task:debrief',
  applyDebrief: 'task:applyDebrief',
  checkIn: 'log:checkin',
  appendNote: 'log:appendNote',
  tree: 'tree:get',
  nodeDetail: 'node:detail',
  exportBackup: 'backup:export',
  settings: 'app:settings',
  calendarMonth: 'calendar:month',
  calendarDay: 'calendar:day',
  createTask: 'task:create',
  moveTask: 'task:move',
  materialList: 'material:list',
  materialCreate: 'material:create',
  materialUpdate: 'material:update',
  aiSettingsGet: 'ai:settings:get',
  aiSettingsSave: 'ai:settings:save',
  aiTest: 'ai:test',
  aiRun: 'ai:run'
} as const;

export interface Bootstrap {
  profile: Profile | null;
  today: string;
}

export interface AppSettings {
  dbPath: string;
  backupDir: string;
  version: string;
}

export interface AppApi {
  bootstrap(): Promise<Bootstrap>;
  submitOnboarding(input: OnboardingInput): Promise<OnboardingResult>;
  getOnboardingPreview(input: OnboardingPreviewInput): Promise<OnboardingPreview>;
  getToday(): Promise<TodayView>;
  getStatsOverview(): Promise<StatsOverview>;
  getCalibration(): Promise<CalibrationSuggestion | null>;
  applyCalibration(accept: boolean): Promise<Profile>;
  completeTask(input: CompleteTaskInput): Promise<CompleteTaskResult>;
  concretizeTask(taskId: string): Promise<AiRunResult<ConcretizeDraft>>;
  confirmTaskDraft(input: ConfirmTaskDraftInput): Promise<Task>;
  toggleStep(stepId: string, done: boolean): Promise<TaskStep>;
  debriefTask(input: DebriefTaskInput): Promise<AiRunResult<DebriefDraft>>;
  applyDebrief(input: ApplyDebriefInput): Promise<Task>;
  checkIn(input: DailyLogInput): Promise<DailyLog>;
  appendNote(input: AppendDailyNoteInput): Promise<DailyLog>;
  getTree(): Promise<TreeSubject[]>;
  getNodeDetail(nodeId: string): Promise<NodeDetailView>;
  exportBackup(): Promise<BackupResult>;
  getSettings(): Promise<AppSettings>;
  getCalendarMonth(year: number, month: number): Promise<CalendarMonthView>;
  getCalendarDay(date: string): Promise<CalendarDayView>;
  createTask(input: CreateTaskInput): Promise<Task>;
  moveTask(input: MoveTaskInput): Promise<Task>;
  listMaterials(opts?: MaterialListOptions): Promise<Material[]>;
  createMaterial(input: MaterialInput): Promise<Material>;
  updateMaterial(id: string, patch: MaterialPatchInput): Promise<Material>;
  getAiSettings(): Promise<AiSettingsView>;
  saveAiSettings(input: AiSettingsSaveInput): Promise<AiSettingsView>;
  testAiConnection(): Promise<AiTestResult>;
  runAi(request: AiRunRequest): Promise<AiRunResult<unknown>>;
}
