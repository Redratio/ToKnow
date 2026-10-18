import { afterEach, describe, expect, it, vi } from 'vitest';
import { setSetting } from '../src/main/repositories/settingRepo';
import { previewFirstDay } from '../src/main/services/onboardingPreviewService';
import type { OnboardingPreviewInput } from '../src/shared/types';
import { makeTestDb } from './helpers/db';

const TODAY = '2099-10-18';

const previewInput: OnboardingPreviewInput = {
  examDate: '2099-12-19',
  intensity: 'standard',
  dailyCapacityMin: 300,
  weeklyTargetDays: 6,
  materials: [
    { subjectCode: 'math', title: '1000 题', kind: 'question_bank' },
    { subjectCode: 'english', title: '真题', kind: 'past_paper' }
  ],
  selfRatings: { math: 3, english: 1, politics: 2, '825': 4 }
};

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('previewFirstDay', () => {
  it('is deterministic for the same input', () => {
    expect(previewFirstDay(previewInput, TODAY)).toEqual(
      previewFirstDay(previewInput, TODAY)
    );
  });

  it('picks the lowest-rated subject and its first chapter', () => {
    const preview = previewFirstDay(previewInput, TODAY);
    // 英语自评最低，其第一个模块的第一个章节是「传统阅读」；
    // 规则草稿统一带上同科目的第一条材料名。
    expect(preview.title).toBe('真题 · 传统阅读');
    expect(preview.plannedMin).toBeGreaterThanOrEqual(10);
    expect(preview.steps.length).toBeGreaterThan(0);
    expect(preview.doneCriteria.length).toBeGreaterThan(0);
  });

  it('breaks rating ties in math, english, politics, 825 order', () => {
    const preview = previewFirstDay(
      {
        ...previewInput,
        selfRatings: { math: 2, english: 2, politics: 2, '825': 2 }
      },
      TODAY
    );
    // 并列时数学优先，其第一个章节是「函数、极限与连续」。
    expect(preview.title).toBe('1000 题 · 函数、极限与连续');
  });

  it('exposes exactly the OnboardingPreview fields', () => {
    const preview = previewFirstDay(previewInput, TODAY);
    expect(Object.keys(preview).sort()).toEqual(
      ['doneCriteria', 'plannedMin', 'rationale', 'steps', 'title'].sort()
    );
    for (const step of preview.steps) {
      expect(Object.keys(step).sort()).toEqual(
        ['plannedMin', 'text'].sort()
      );
    }
  });

  it('never exceeds the resolved capacity and clamps custom capacity', () => {
    const floor = previewFirstDay(
      {
        ...previewInput,
        intensity: 'floor',
        dailyCapacityMin: 999,
        weeklyTargetDays: 7
      },
      TODAY
    );
    expect(floor.plannedMin).toBeLessThanOrEqual(180);

    const custom = previewFirstDay(
      {
        ...previewInput,
        intensity: 'custom',
        dailyCapacityMin: 10,
        weeklyTargetDays: 3
      },
      TODAY
    );
    expect(custom.plannedMin).toBeLessThanOrEqual(60);
  });

  it('uses an accepted capacity override and falls back for invalid values', () => {
    // 预设 standard = 300 → 规则草稿 75 分钟；覆盖 360 → 90 分钟。
    const preset = previewFirstDay(previewInput, TODAY);
    expect(preset.plannedMin).toBe(75);

    const accepted = previewFirstDay(
      { ...previewInput, acceptedCapacityMin: 360 },
      TODAY
    );
    expect(accepted.plannedMin).toBe(90);
    expect(accepted.plannedMin).not.toBe(preset.plannedMin);

    const invalid = previewFirstDay(
      { ...previewInput, acceptedCapacityMin: Number.NaN },
      TODAY
    );
    expect(invalid.plannedMin).toBe(preset.plannedMin);

    const absent = previewFirstDay(
      { ...previewInput, acceptedCapacityMin: undefined },
      TODAY
    );
    expect(absent.plannedMin).toBe(preset.plannedMin);

    // 越界值夹到 60–900：20 → 60 → 15 分钟。
    const clamped = previewFirstDay(
      { ...previewInput, acceptedCapacityMin: 20 },
      TODAY
    );
    expect(clamped.plannedMin).toBe(15);
  });

  it('does not write to the database', () => {
    const db = makeTestDb();
    const before = db
      .prepare(
        `SELECT
           (SELECT COUNT(*) FROM study_profile) AS profiles,
           (SELECT COUNT(*) FROM material) AS materials`
      )
      .get();

    previewFirstDay(previewInput, TODAY);

    const after = db
      .prepare(
        `SELECT
           (SELECT COUNT(*) FROM study_profile) AS profiles,
           (SELECT COUNT(*) FROM material) AS materials`
      )
      .get();
    expect(after).toEqual(before);

    db.close();
  });

  it('never fetches even when AI is enabled in the database', () => {
    const db = makeTestDb();
    setSetting(
      db,
      'ai.config',
      {
        enabled: true,
        baseUrl: 'https://api.deepseek.com/v1',
        model: 'deepseek-chat',
        confirmBeforeSend: true,
        timeoutMs: 20000
      },
      Date.now()
    );
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    previewFirstDay(previewInput, TODAY);

    expect(fetchSpy).not.toHaveBeenCalled();
    db.close();
  });
});
