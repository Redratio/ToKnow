import type Database from 'better-sqlite3';
import type { IpcMain } from 'electron';
import { getStudyDate } from '../shared/date';
import { IPC, type AppSettings, type Bootstrap } from '../shared/ipc';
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
  ConfirmTaskDraftInput,
  CreateTaskInput,
  DailyLog,
  DailyLogInput,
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
} from '../shared/types';
import {
  getAiSettings,
  run as runAiService,
  saveAiSettings,
  testAiConnection
} from './ai/aiService';
import type { SecretStore } from './ai/secretStore';
import { getActiveProfile } from './repositories/profileRepo';
import { upsertDailyLog } from './repositories/dailyLogRepo';
import { toggleStep as toggleStepRepo } from './repositories/taskStepRepo';
import { exportBackup as exportBackupService } from './services/backupService';
import {
  applyCalibration as applyCalibrationService,
  getCalibration as getCalibrationService
} from './services/calibrationService';
import {
  createManualTask,
  getDayView as getCalendarDayView,
  getMonthView as getCalendarMonthView,
  rescheduleTask
} from './services/calendarService';
import {
  createMaterial as createMaterialService,
  listMaterials as listMaterialService,
  updateMaterial as updateMaterialService
} from './services/materialService';
import { completeTask as completeTaskService } from './services/planService';
import { getStatsOverview } from './services/statsService';
import {
  applyDebrief as applyDebriefService,
  concretizeTask as concretizeTaskService,
  confirmTaskDraft as confirmTaskDraftService,
  debriefTask as debriefTaskService
} from './services/taskDraftService';
import {
  appendDailyLogNote,
  getTodayView
} from './services/todayService';
import { submitOnboarding as submitOnboardingService } from './services/onboardingService';
import { previewFirstDay } from './services/onboardingPreviewService';
import { getTree as getTreeService } from './services/treeService';
import { getNodeDetail as getNodeDetailService } from './services/nodeDetailService';

export interface HandlerContext {
  db: Database.Database;
  dbPath: string;
  backupDir: string;
  version: string;
  secrets: SecretStore;
}

export function createHandlers(ctx: HandlerContext) {
  const requireProfile = (): Profile => {
    const profile = getActiveProfile(ctx.db);
    if (!profile) throw new Error('NO_PROFILE');
    return profile;
  };

  return {
    bootstrap: (): Bootstrap => ({
      profile: getActiveProfile(ctx.db),
      today: getStudyDate(new Date())
    }),
    submitOnboarding: (input: OnboardingInput): OnboardingResult =>
      submitOnboardingService(ctx.db, input),
    getOnboardingPreview: (
      input: OnboardingPreviewInput
    ): OnboardingPreview => previewFirstDay(input),
    getToday: (): TodayView =>
      getTodayView(ctx.db, requireProfile().id, getStudyDate(new Date()), Date.now()),
    getStatsOverview: (): StatsOverview =>
      getStatsOverview(ctx.db, requireProfile().id, Date.now()),
    getCalibration: (): CalibrationSuggestion | null =>
      getCalibrationService(ctx.db, requireProfile().id, Date.now()),
    applyCalibration: (accept: boolean): Profile =>
      applyCalibrationService(
        ctx.db,
        requireProfile().id,
        accept,
        Date.now()
      ),
    completeTask: (input: CompleteTaskInput): CompleteTaskResult =>
      completeTaskService(ctx.db, requireProfile().id, input, Date.now()),
    concretizeTask: (taskId: string) =>
      concretizeTaskService(
        ctx.db,
        ctx.secrets,
        requireProfile().id,
        taskId
      ),
    confirmTaskDraft: (input: ConfirmTaskDraftInput): Task =>
      confirmTaskDraftService(
        ctx.db,
        requireProfile().id,
        input,
        Date.now()
      ),
    toggleStep: (stepId: string, done: boolean): TaskStep =>
      toggleStepRepo(
        ctx.db,
        requireProfile().id,
        stepId,
        done,
        Date.now()
      ),
    debriefTask: (input: DebriefTaskInput) =>
      debriefTaskService(
        ctx.db,
        ctx.secrets,
        requireProfile().id,
        input.taskId,
        input.text
      ),
    applyDebrief: (input: ApplyDebriefInput): Task =>
      applyDebriefService(ctx.db, requireProfile().id, input, Date.now()),
    checkIn: (input: DailyLogInput): DailyLog =>
      upsertDailyLog(ctx.db, requireProfile().id, input, Date.now()),
    appendNote: (input: AppendDailyNoteInput): DailyLog =>
      appendDailyLogNote(
        ctx.db,
        requireProfile().id,
        input.text,
        Date.now()
      ),
    getTree: (): TreeSubject[] => getTreeService(ctx.db, requireProfile().id),
    getNodeDetail: (nodeId: string): NodeDetailView =>
      getNodeDetailService(ctx.db, requireProfile().id, nodeId),
    exportBackup: (): Promise<BackupResult> =>
      exportBackupService(ctx.db, ctx.backupDir),
    getSettings: (): AppSettings => ({
      dbPath: ctx.dbPath,
      backupDir: ctx.backupDir,
      version: ctx.version
    }),
    getCalendarMonth: (year: number, month: number): CalendarMonthView =>
      getCalendarMonthView(ctx.db, requireProfile().id, year, month),
    getCalendarDay: (date: string): CalendarDayView =>
      getCalendarDayView(ctx.db, requireProfile().id, date),
    createTask: (input: CreateTaskInput): Task =>
      createManualTask(ctx.db, requireProfile().id, input, Date.now()),
    moveTask: (input: MoveTaskInput): Task =>
      rescheduleTask(ctx.db, requireProfile().id, input, Date.now()),
    listMaterials: (opts?: MaterialListOptions): Material[] =>
      listMaterialService(ctx.db, requireProfile().id, opts),
    createMaterial: (input: MaterialInput): Material =>
      createMaterialService(ctx.db, requireProfile().id, input),
    updateMaterial: (id: string, patch: MaterialPatchInput): Material =>
      updateMaterialService(ctx.db, requireProfile().id, id, patch, Date.now()),
    getAiSettings: (): AiSettingsView => getAiSettings(ctx.db, ctx.secrets),
    saveAiSettings: (input: AiSettingsSaveInput): AiSettingsView =>
      saveAiSettings(ctx.db, ctx.secrets, input),
    testAiConnection: (): Promise<AiTestResult> =>
      testAiConnection(ctx.db, ctx.secrets),
    // AI 路径不要求已有档案：引导期 onboard.interview 必须可用。
    runAi: (request: AiRunRequest): Promise<AiRunResult<unknown>> =>
      runAiService(
        ctx.db,
        ctx.secrets,
        getActiveProfile(ctx.db)?.id ?? null,
        request
      )
  };
}

export type AppHandlers = ReturnType<typeof createHandlers>;

export function registerIpc(ipcMain: IpcMain, handlers: AppHandlers): void {
  ipcMain.handle(IPC.bootstrap, () => handlers.bootstrap());
  ipcMain.handle(IPC.onboarding, (_event, input: OnboardingInput) =>
    handlers.submitOnboarding(input)
  );
  ipcMain.handle(
    IPC.onboardingPreview,
    (_event, input: OnboardingPreviewInput) => handlers.getOnboardingPreview(input)
  );
  ipcMain.handle(IPC.today, () => handlers.getToday());
  ipcMain.handle(IPC.statsOverview, () => handlers.getStatsOverview());
  ipcMain.handle(IPC.calibrationGet, () => handlers.getCalibration());
  ipcMain.handle(IPC.calibrationApply, (_event, accept: boolean) =>
    handlers.applyCalibration(accept)
  );
  ipcMain.handle(IPC.completeTask, (_event, input: CompleteTaskInput) =>
    handlers.completeTask(input)
  );
  ipcMain.handle(IPC.concretizeTask, (_event, taskId: string) =>
    handlers.concretizeTask(taskId)
  );
  ipcMain.handle(
    IPC.confirmTaskDraft,
    (_event, input: ConfirmTaskDraftInput) => handlers.confirmTaskDraft(input)
  );
  ipcMain.handle(
    IPC.toggleStep,
    (_event, stepId: string, done: boolean) =>
      handlers.toggleStep(stepId, done)
  );
  ipcMain.handle(IPC.debriefTask, (_event, input: DebriefTaskInput) =>
    handlers.debriefTask(input)
  );
  ipcMain.handle(IPC.applyDebrief, (_event, input: ApplyDebriefInput) =>
    handlers.applyDebrief(input)
  );
  ipcMain.handle(IPC.checkIn, (_event, input: DailyLogInput) =>
    handlers.checkIn(input)
  );
  ipcMain.handle(IPC.appendNote, (_event, input: AppendDailyNoteInput) =>
    handlers.appendNote(input)
  );
  ipcMain.handle(IPC.tree, () => handlers.getTree());
  ipcMain.handle(IPC.nodeDetail, (_event, nodeId: string) =>
    handlers.getNodeDetail(nodeId)
  );
  ipcMain.handle(IPC.exportBackup, () => handlers.exportBackup());
  ipcMain.handle(IPC.settings, () => handlers.getSettings());
  ipcMain.handle(IPC.calendarMonth, (_event, year: number, month: number) =>
    handlers.getCalendarMonth(year, month)
  );
  ipcMain.handle(IPC.calendarDay, (_event, date: string) =>
    handlers.getCalendarDay(date)
  );
  ipcMain.handle(IPC.createTask, (_event, input: CreateTaskInput) =>
    handlers.createTask(input)
  );
  ipcMain.handle(IPC.moveTask, (_event, input: MoveTaskInput) =>
    handlers.moveTask(input)
  );
  ipcMain.handle(IPC.materialList, (_event, opts?: MaterialListOptions) =>
    handlers.listMaterials(opts)
  );
  ipcMain.handle(IPC.materialCreate, (_event, input: MaterialInput) =>
    handlers.createMaterial(input)
  );
  ipcMain.handle(IPC.materialUpdate, (_event, id: string, patch: MaterialPatchInput) =>
    handlers.updateMaterial(id, patch)
  );
  ipcMain.handle(IPC.aiSettingsGet, () => handlers.getAiSettings());
  ipcMain.handle(IPC.aiSettingsSave, (_event, input: AiSettingsSaveInput) =>
    handlers.saveAiSettings(input)
  );
  ipcMain.handle(IPC.aiTest, () => handlers.testAiConnection());
  ipcMain.handle(IPC.aiRun, (_event, request: AiRunRequest) =>
    handlers.runAi(request)
  );
}
