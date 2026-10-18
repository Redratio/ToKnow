import { contextBridge, ipcRenderer } from 'electron';
import { IPC, type AppApi } from '../shared/ipc';

const api: AppApi = {
  bootstrap: () => ipcRenderer.invoke(IPC.bootstrap),
  submitOnboarding: (input) => ipcRenderer.invoke(IPC.onboarding, input),
  getOnboardingPreview: (input) =>
    ipcRenderer.invoke(IPC.onboardingPreview, input),
  getToday: () => ipcRenderer.invoke(IPC.today),
  getStatsOverview: () => ipcRenderer.invoke(IPC.statsOverview),
  getCalibration: () => ipcRenderer.invoke(IPC.calibrationGet),
  applyCalibration: (accept) =>
    ipcRenderer.invoke(IPC.calibrationApply, accept),
  completeTask: (input) => ipcRenderer.invoke(IPC.completeTask, input),
  concretizeTask: (taskId) => ipcRenderer.invoke(IPC.concretizeTask, taskId),
  confirmTaskDraft: (input) =>
    ipcRenderer.invoke(IPC.confirmTaskDraft, input),
  toggleStep: (stepId, done) =>
    ipcRenderer.invoke(IPC.toggleStep, stepId, done),
  debriefTask: (input) => ipcRenderer.invoke(IPC.debriefTask, input),
  applyDebrief: (input) => ipcRenderer.invoke(IPC.applyDebrief, input),
  checkIn: (input) => ipcRenderer.invoke(IPC.checkIn, input),
  appendNote: (input) => ipcRenderer.invoke(IPC.appendNote, input),
  getTree: () => ipcRenderer.invoke(IPC.tree),
  getNodeDetail: (nodeId) => ipcRenderer.invoke(IPC.nodeDetail, nodeId),
  exportBackup: () => ipcRenderer.invoke(IPC.exportBackup),
  getSettings: () => ipcRenderer.invoke(IPC.settings),
  getCalendarMonth: (year, month) =>
    ipcRenderer.invoke(IPC.calendarMonth, year, month),
  getCalendarDay: (date) => ipcRenderer.invoke(IPC.calendarDay, date),
  createTask: (input) => ipcRenderer.invoke(IPC.createTask, input),
  moveTask: (input) => ipcRenderer.invoke(IPC.moveTask, input),
  listMaterials: (opts) => ipcRenderer.invoke(IPC.materialList, opts),
  createMaterial: (input) => ipcRenderer.invoke(IPC.materialCreate, input),
  updateMaterial: (id, patch) =>
    ipcRenderer.invoke(IPC.materialUpdate, id, patch),
  getAiSettings: () => ipcRenderer.invoke(IPC.aiSettingsGet),
  saveAiSettings: (input) => ipcRenderer.invoke(IPC.aiSettingsSave, input),
  testAiConnection: () => ipcRenderer.invoke(IPC.aiTest),
  runAi: (request) => ipcRenderer.invoke(IPC.aiRun, request)
};

contextBridge.exposeInMainWorld('api', api);
