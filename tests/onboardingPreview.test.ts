import { describe, expect, it } from 'vitest';
import { ConcretizeOut } from '../src/main/ai/capabilities/schemas';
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

describe('previewFirstDay', () => {
  it('is deterministic for the same input', () => {
    expect(previewFirstDay(previewInput, TODAY)).toEqual(
      previewFirstDay(previewInput, TODAY)
    );
  });

  it('picks the lowest-rated subject and its first chapter', () => {
    const preview = previewFirstDay(previewInput, TODAY);
    // 英语自评最低，其第一个模块的第一个章节是「传统阅读」。
    expect(preview.title).toBe('传统阅读');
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
    expect(preview.title).toBe('函数、极限与连续');
  });

  it('produces output accepted by ConcretizeOut', () => {
    const parsed = ConcretizeOut.safeParse(
      previewFirstDay(previewInput, TODAY)
    );
    expect(parsed.success).toBe(true);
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
});
