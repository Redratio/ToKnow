import { describe, expect, it, vi } from 'vitest';
import { createHandlers, registerIpc } from '../src/main/ipc';
import { IPC } from '../src/shared/ipc';
import { makeTestDb } from './helpers/db';
import { makeTestSecrets } from './helpers/secrets';

describe('ipc handlers', () => {
  it('runs the onboarding → plan → complete → check-in flow', async () => {
    const db = makeTestDb();
    const handlers = createHandlers({
      db,
      dbPath: ':memory:',
      backupDir: 'C:/tmp/toknow-test',
      version: '0.1.0',
      secrets: makeTestSecrets()
    });

    expect(handlers.bootstrap().profile).toBeNull();

    const { profile } = handlers.submitOnboarding({
      name: '小明',
      examDate: '2099-12-19',
      intensity: 'standard',
      weeklyTargetDays: 6,
      dailyCapacityMin: 300,
      materials: [],
      selfRatings: { math: 2, english: 3, politics: 0, '825': 1 }
    });
    expect(handlers.bootstrap().profile?.id).toBe(profile.id);

    const preview = handlers.getOnboardingPreview({
      examDate: '2099-12-19',
      intensity: 'standard',
      dailyCapacityMin: 300,
      weeklyTargetDays: 6,
      materials: [],
      selfRatings: { math: 2, english: 3, politics: 0, '825': 1 }
    });
    expect(preview.plannedMin).toBeGreaterThan(0);

    const today = handlers.getToday();
    expect(today.plan.mainline).not.toBeNull();
    expect(today.totalCount).toBe(3);

    const result = handlers.completeTask({
      taskId: today.plan.mainline!.id,
      actualMin: 40,
      performance: 4
    });
    expect(result.task.status).toBe('done');

    const log = handlers.checkIn({
      date: today.date,
      sleepHours: 7,
      energy: 4,
      mood: 3,
      focusSelf: 4,
      note: '完成主线'
    });
    expect(log.note).toBe('完成主线');
    expect(handlers.getToday().dailyLog?.id).toBe(log.id);

    expect(handlers.getTree()).toHaveLength(4);
    expect(handlers.getSettings().dbPath).toBe(':memory:');

    const material = handlers.createMaterial({
      subjectCode: 'math',
      title: '  电路理论  ',
      kind: 'book'
    });
    expect(material).toMatchObject({
      profileId: profile.id,
      title: '电路理论',
      active: true
    });
    expect(handlers.listMaterials().map((m) => m.id)).toContain(material.id);

    const updatedMaterial = handlers.updateMaterial(material.id, {
      title: '电路理论·第二版',
      active: false
    });
    expect(updatedMaterial.title).toBe('电路理论·第二版');
    expect(handlers.listMaterials().map((m) => m.id)).not.toContain(material.id);
    expect(
      handlers
        .listMaterials({ includeInactive: true })
        .map((m) => m.id)
    ).toContain(material.id);

    expect(handlers.getAiSettings()).toMatchObject({
      enabled: false,
      hasKey: false
    });
    expect(await handlers.testAiConnection()).toEqual({
      ok: false,
      errorCode: 'NO_KEY'
    });
    const ai = handlers.saveAiSettings({ apiKey: 'sk-ipc-test-abcd' });
    expect(ai.hasKey).toBe(true);
    expect(ai.keyMask).toBe('sk-••••abcd');
    db.close();
  });

  it('registers every IPC constant exactly once', () => {
    const registered: string[] = [];
    const handle = vi.fn((channel: string) => {
      registered.push(channel);
    });
    const ipcMain = { handle } as unknown as Parameters<typeof registerIpc>[0];
    const db = makeTestDb();

    registerIpc(
      ipcMain,
      createHandlers({
        db,
        dbPath: ':memory:',
        backupDir: 'C:/tmp/toknow-test',
        version: '0.1.0',
        secrets: makeTestSecrets()
      })
    );

    expect(handle).toHaveBeenCalledTimes(Object.keys(IPC).length);
    expect(registered).toHaveLength(Object.keys(IPC).length);
    expect(new Set(registered)).toEqual(new Set(Object.values(IPC)));

    expect(IPC.materialList).toBe('material:list');
    expect(IPC.materialCreate).toBe('material:create');
    expect(IPC.materialUpdate).toBe('material:update');
    expect(IPC.onboardingPreview).toBe('profile:onboarding:preview');
    expect(IPC.aiSettingsGet).toBe('ai:settings:get');
    expect(IPC.aiSettingsSave).toBe('ai:settings:save');
    expect(IPC.aiTest).toBe('ai:test');
    expect(IPC.aiRun).toBe('ai:run');
    db.close();
  });
});
