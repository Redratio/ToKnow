import type Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { getProfileById } from '../src/main/repositories/profileRepo';
import { setSetting } from '../src/main/repositories/settingRepo';
import { insertTask } from '../src/main/repositories/taskRepo';
import {
  applyCalibration,
  getCalibration
} from '../src/main/services/calibrationService';
import type { Task } from '../src/shared/types';
import { insertTestProfile, makeTestDb } from './helpers/db';

const NOW = new Date(2026, 9, 18, 12, 0, 0).getTime();
const EIGHT_DAYS_LATER = new Date(2026, 9, 26, 12, 0, 0).getTime();
const SIX_DAYS_LATER = new Date(2026, 9, 24, 12, 0, 0).getTime();

function setCapacity(
  db: Database.Database,
  profileId: string,
  capacityMin: number
): void {
  db.prepare(
    'UPDATE study_profile SET daily_capacity_min = ? WHERE id = ?'
  ).run(capacityMin, profileId);
}

function addTask(
  db: Database.Database,
  profileId: string,
  id: string,
  date: string,
  plannedMin: number,
  actualMin: number | null,
  status: Task['status'] = 'done'
): void {
  insertTask(db, {
    id,
    profileId,
    title: id,
    type: 'study',
    plannedMin,
    actualMin,
    scheduledDate: date,
    status,
    priorityScore: 0,
    isMainline: false,
    source: 'manual',
    locked: false,
    notes: null,
    materialId: null,
    materialRef: null,
    specificity: 'coarse',
    doneCriteria: null,
    createdAt: 1,
    updatedAt: 1
  });
}

/** 4 个样本日，每天 100 分钟计划，合计完成 312 分钟（78%）。 */
function seedSeventyEightPercent(
  db: Database.Database,
  profileId: string,
  dates: string[],
  prefix: string
): void {
  dates.forEach((date, index) => {
    addTask(
      db,
      profileId,
      `${prefix}-${index}`,
      date,
      100,
      [100, 100, 100, 12][index]
    );
  });
}

const SEED_DAYS = ['2026-10-11', '2026-10-12', '2026-10-13', '2026-10-14'];
const NEXT_WINDOW_DAYS = [
  '2026-10-19',
  '2026-10-20',
  '2026-10-21',
  '2026-10-22'
];

describe('getCalibration', () => {
  it('returns null when there are fewer than 4 sample days', () => {
    const db = makeTestDb();
    insertTestProfile(db);
    setCapacity(db, 'profile-test', 300);
    addTask(db, 'profile-test', 'd1', '2026-10-15', 100, 78);
    addTask(db, 'profile-test', 'd2', '2026-10-16', 100, 78);
    addTask(db, 'profile-test', 'd3', '2026-10-17', 100, 78);

    expect(getCalibration(db, 'profile-test', NOW)).toBeNull();
    db.close();
  });

  it('suggests 270 when four days complete 78% of a 300-minute capacity', () => {
    const db = makeTestDb();
    insertTestProfile(db);
    setCapacity(db, 'profile-test', 300);
    seedSeventyEightPercent(db, 'profile-test', SEED_DAYS, 'seed');

    expect(getCalibration(db, 'profile-test', NOW)).toEqual({
      currentMin: 300,
      suggestedMin: 270,
      sampleDays: 4,
      actualRatio: 0.78,
      reason: '近 7 天完成计划的 78%，建议把日容量从 300 调到 270。'
    });
    db.close();
  });

  it('excludes today and tasks older than the window from amounts and sample days', () => {
    const db = makeTestDb();
    insertTestProfile(db);
    setCapacity(db, 'profile-test', 300);
    seedSeventyEightPercent(db, 'profile-test', SEED_DAYS, 'seed');
    // 窗口外：今天仍在进行，10-10 已超出最近 7 天。若被计入，比例和样本日都会变。
    addTask(db, 'profile-test', 'today', '2026-10-18', 100, 500);
    addTask(db, 'profile-test', 'old', '2026-10-10', 100, 500);

    const suggestion = getCalibration(db, 'profile-test', NOW);
    expect(suggestion).not.toBeNull();
    expect(suggestion?.sampleDays).toBe(4);
    expect(suggestion?.actualRatio).toBe(0.78);
    expect(suggestion?.suggestedMin).toBe(270);
    db.close();
  });

  it('returns null inside the 5% dead band', () => {
    const db = makeTestDb();
    insertTestProfile(db);
    setCapacity(db, 'profile-test', 480);
    addTask(db, 'profile-test', 'b1', '2026-10-11', 25, 25);
    addTask(db, 'profile-test', 'b2', '2026-10-12', 25, 25);
    addTask(db, 'profile-test', 'b3', '2026-10-13', 25, 25);
    addTask(db, 'profile-test', 'b4', '2026-10-14', 25, 23);

    expect(getCalibration(db, 'profile-test', NOW)).toBeNull();
    db.close();
  });

  it('suppresses suggestions for 7 days after declining, then returns', () => {
    const db = makeTestDb();
    insertTestProfile(db);
    setCapacity(db, 'profile-test', 300);
    seedSeventyEightPercent(db, 'profile-test', SEED_DAYS, 'seed');
    seedSeventyEightPercent(db, 'profile-test', NEXT_WINDOW_DAYS, 'next');

    expect(getCalibration(db, 'profile-test', NOW)).not.toBeNull();
    const unchanged = applyCalibration(db, 'profile-test', false, NOW);
    expect(unchanged.dailyCapacityMin).toBe(300);
    expect(unchanged.capacitySource).toBe('user');
    expect(getCalibration(db, 'profile-test', NOW)).toBeNull();
    expect(getCalibration(db, 'profile-test', SIX_DAYS_LATER)).toBeNull();
    expect(getCalibration(db, 'profile-test', EIGHT_DAYS_LATER)).not.toBeNull();
    db.close();
  });

  it('applies the suggestion and suppresses the next one for 7 days', () => {
    const db = makeTestDb();
    insertTestProfile(db);
    setCapacity(db, 'profile-test', 300);
    seedSeventyEightPercent(db, 'profile-test', SEED_DAYS, 'seed');

    const updated = applyCalibration(db, 'profile-test', true, NOW);
    expect(updated).toMatchObject({
      dailyCapacityMin: 270,
      capacitySource: 'observed',
      capacityConfidence: 0.7
    });
    expect(getProfileById(db, 'profile-test')).toMatchObject({
      dailyCapacityMin: 270,
      capacitySource: 'observed',
      capacityConfidence: 0.7
    });
    expect(getCalibration(db, 'profile-test', NOW)).toBeNull();
    expect(getCalibration(db, 'profile-test', SIX_DAYS_LATER)).toBeNull();
    expect(() => applyCalibration(db, 'profile-test', true, NOW)).toThrow(
      'NO_CALIBRATION'
    );
    db.close();
  });

  it('throws NO_CALIBRATION when accepting without a current suggestion', () => {
    const db = makeTestDb();
    insertTestProfile(db);
    addTask(db, 'profile-test', 'only', '2026-10-17', 100, 50);

    expect(() => applyCalibration(db, 'profile-test', true, NOW)).toThrow(
      'NO_CALIBRATION'
    );
    expect(getProfileById(db, 'profile-test')?.dailyCapacityMin).toBe(480);
    db.close();
  });

  it('isolates another profile tasks from the sample', () => {
    const db = makeTestDb();
    insertTestProfile(db);
    setCapacity(db, 'profile-test', 300);
    insertTestProfile(db, 'profile-other');
    setCapacity(db, 'profile-other', 480);
    seedSeventyEightPercent(db, 'profile-test', SEED_DAYS, 'own');
    // 另一档案在同一窗口内每天大量计划且零完成，若串档会显著拉低比例。
    SEED_DAYS.forEach((date, index) => {
      addTask(db, 'profile-other', `other-${index}`, date, 500, 0);
    });

    const own = getCalibration(db, 'profile-test', NOW);
    expect(own?.actualRatio).toBe(0.78);
    expect(own?.sampleDays).toBe(4);

    const other = getCalibration(db, 'profile-other', NOW);
    expect(other?.currentMin).toBe(480);
    expect(other?.actualRatio).toBe(0);
    db.close();
  });

  it('clamps the low bound at 60 minutes', () => {
    const db = makeTestDb();
    insertTestProfile(db);
    setCapacity(db, 'profile-test', 61);
    SEED_DAYS.forEach((date, index) => {
      addTask(db, 'profile-test', `low-${index}`, date, 100, 0);
    });

    expect(getCalibration(db, 'profile-test', NOW)?.suggestedMin).toBe(60);
    db.close();
  });

  it('clamps the high bound at +10% and at 900 minutes', () => {
    const tenPercentDb = makeTestDb();
    insertTestProfile(tenPercentDb);
    setCapacity(tenPercentDb, 'profile-test', 300);
    SEED_DAYS.forEach((date, index) => {
      addTask(tenPercentDb, 'profile-test', `high-${index}`, date, 100, 200);
    });
    expect(getCalibration(tenPercentDb, 'profile-test', NOW)?.suggestedMin).toBe(
      330
    );
    tenPercentDb.close();

    const capDb = makeTestDb();
    insertTestProfile(capDb);
    setCapacity(capDb, 'profile-test', 850);
    SEED_DAYS.forEach((date, index) => {
      addTask(capDb, 'profile-test', `cap-${index}`, date, 100, 200);
    });
    expect(getCalibration(capDb, 'profile-test', NOW)?.suggestedMin).toBe(900);
    capDb.close();
  });

  it('counts a day with a non-deleted task even when planned minutes are zero', () => {
    const db = makeTestDb();
    insertTestProfile(db);
    setCapacity(db, 'profile-test', 300);
    // 三天 78%，第四天计划 0 但实际 10：只有把零计划日计入样本才够 4 天。
    ['2026-10-14', '2026-10-15', '2026-10-16'].forEach((date, index) => {
      addTask(db, 'profile-test', `zero-fixture-${index}`, date, 100, 78);
    });
    addTask(db, 'profile-test', 'zero-planned', '2026-10-17', 0, 10);

    expect(getCalibration(db, 'profile-test', NOW)).toEqual({
      currentMin: 300,
      suggestedMin: 270,
      sampleDays: 4,
      actualRatio: 0.81,
      reason: '近 7 天完成计划的 81%，建议把日容量从 300 调到 270。'
    });
    db.close();
  });

  it('ignores a malformed dismissedAt value', () => {
    const db = makeTestDb();
    insertTestProfile(db);
    setCapacity(db, 'profile-test', 300);
    seedSeventyEightPercent(db, 'profile-test', SEED_DAYS, 'seed');
    setSetting(db, 'calibration.dismissedAt', 'not-a-number', NOW);

    expect(getCalibration(db, 'profile-test', NOW)).not.toBeNull();
    db.close();
  });

  it('ignores a future dismissedAt timestamp', () => {
    const db = makeTestDb();
    insertTestProfile(db);
    setCapacity(db, 'profile-test', 300);
    seedSeventyEightPercent(db, 'profile-test', SEED_DAYS, 'seed');
    setSetting(db, 'calibration.dismissedAt', NOW + 86_400_000, NOW);

    expect(getCalibration(db, 'profile-test', NOW)).not.toBeNull();
    db.close();
  });

  it('returns null at 4% inside the dead band', () => {
    const db = makeTestDb();
    insertTestProfile(db);
    setCapacity(db, 'profile-test', 300);
    SEED_DAYS.forEach((date, index) => {
      addTask(db, 'profile-test', `band-4-${index}`, date, 100, 96);
    });

    expect(getCalibration(db, 'profile-test', NOW)).toBeNull();
    db.close();
  });

  it('suggests at 6% outside the dead band', () => {
    const db = makeTestDb();
    insertTestProfile(db);
    setCapacity(db, 'profile-test', 300);
    SEED_DAYS.forEach((date, index) => {
      addTask(db, 'profile-test', `band-6-${index}`, date, 100, 94);
    });

    expect(getCalibration(db, 'profile-test', NOW)?.suggestedMin).toBe(282);
    db.close();
  });

  it('returns null when the rounded suggestion equals the current capacity', () => {
    const db = makeTestDb();
    insertTestProfile(db);
    setCapacity(db, 'profile-test', 60);
    SEED_DAYS.forEach((date, index) => {
      addTask(db, 'profile-test', `same-${index}`, date, 100, 95);
    });

    expect(getCalibration(db, 'profile-test', NOW)).toBeNull();
    db.close();
  });

  it('includes a sample day exactly at today-1', () => {
    const db = makeTestDb();
    insertTestProfile(db);
    setCapacity(db, 'profile-test', 300);
    ['2026-10-14', '2026-10-15', '2026-10-16', '2026-10-17'].forEach(
      (date, index) => {
        addTask(db, 'profile-test', `boundary-${index}`, date, 100, 78);
      }
    );

    const suggestion = getCalibration(db, 'profile-test', NOW);
    expect(suggestion?.sampleDays).toBe(4);
    expect(suggestion?.suggestedMin).toBe(270);
    db.close();
  });

  it('throws NO_CALIBRATION when accepting after the data changed', () => {
    const db = makeTestDb();
    insertTestProfile(db);
    setCapacity(db, 'profile-test', 300);
    seedSeventyEightPercent(db, 'profile-test', SEED_DAYS, 'seed');
    expect(getCalibration(db, 'profile-test', NOW)).not.toBeNull();

    // 页面停留期间数据变成 100%：重新计算落在死区，旧建议不能再生效。
    db.prepare("UPDATE task SET actual_min = planned_min WHERE id LIKE 'seed-%'").run();

    expect(() => applyCalibration(db, 'profile-test', true, NOW)).toThrow(
      'NO_CALIBRATION'
    );
    expect(getProfileById(db, 'profile-test')?.dailyCapacityMin).toBe(300);
    db.close();
  });
});
