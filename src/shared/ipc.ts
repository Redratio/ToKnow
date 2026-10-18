import type {
  AiRunRequest,
  AiRunResult,
  AiSettingsSaveInput,
  AiSettingsView,
  AiTestResult,
  BackupResult,
  CalendarDayView,
  CalendarMonthView,
  CompleteTaskInput,
  CompleteTaskResult,
  CreateTaskInput,
  DailyLog,
  DailyLogInput,
  Material,
  MaterialInput,
  MaterialListOptions,
  MaterialPatchInput,
  MoveTaskInput,
  OnboardingInput,
  OnboardingPreview,
  OnboardingPreviewInput,
  OnboardingResult,
  Profile,
  Task,
  TodayView,
  TreeSubject
} from './types';

export const IPC = {
  bootstrap: 'app:bootstrap',
  onboarding: 'profile:onboarding',
  onboardingPreview: 'profile:onboarding:preview',
  today: 'plan:today',
  completeTask: 'task:complete',
  checkIn: 'log:checkin',
  tree: 'tree:get',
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
  completeTask(input: CompleteTaskInput): Promise<CompleteTaskResult>;
  checkIn(input: DailyLogInput): Promise<DailyLog>;
  getTree(): Promise<TreeSubject[]>;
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
