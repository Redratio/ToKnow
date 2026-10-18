import { describe, expect, it } from 'vitest';
import { getActiveProfile } from '../src/main/repositories/profileRepo';
import { getSetting } from '../src/main/repositories/settingRepo';
import {
  submitOnboarding,
  validateOnboarding
} from '../src/main/services/onboardingService';
import type { OnboardingInput } from '../src/shared/types';
import { makeTestDb } from './helpers/db';

const TODAY = '2099-10-18';
const EXAM_DATE = '2099-12-19';

const baseInput: OnboardingInput = {
  name: '小明',
  examDate: EXAM_DATE,
  intensity: 'standard',
  weeklyTargetDays: 6,
  dailyCapacityMin: 300,
  materials: [],
  selfRatings: { math: 2, english: 3, politics: 0, '825': 1 }
};

function input(overrides: Partial<OnboardingInput> = {}): OnboardingInput {
  return { ...baseInput, ...overrides };
}

function countTables(db: ReturnType<typeof makeTestDb>) {
  return db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM study_profile) AS profiles,
         (SELECT COUNT(*) FROM subject) AS subjects,
         (SELECT COUNT(*) FROM module) AS modules,
         (SELECT COUNT(*) FROM knowledge_node) AS nodes,
         (SELECT COUNT(*) FROM user_node_state) AS states,
         (SELECT COUNT(*) FROM material) AS materials,
         (SELECT COUNT(*) FROM setting) AS settings`
    )
    .get();
}

describe('validateOnboarding', () => {
  it('accepts a valid input without materials', () => {
    expect(validateOnboarding(input(), TODAY)).toEqual([]);
  });

  it('rejects empty name, a real-calendar impossible date, bad capacity and bad rating', () => {
    const errors = validateOnboarding(
      input({
        name: '  ',
        examDate: '2026-02-30',
        intensity: 'custom',
        dailyCapacityMin: 10,
        weeklyTargetDays: 4,
        selfRatings: { math: 9, unknown: 2 }
      }),
      TODAY
    );
    expect(errors).toEqual(
      expect.arrayContaining([
        'name_required',
        'exam_date_invalid',
        'capacity_range',
        'rating_range'
      ])
    );
  });

  it('rejects invalid intensity, weekly days and interview capacity', () => {
    const errors = validateOnboarding(
      input({
        intensity: 'extreme' as OnboardingInput['intensity'],
        weeklyTargetDays: 8,
        interview: {
          answers: ['', '  ', '回答'],
          acceptedCapacityMin: 30
        }
      }),
      TODAY
    );
    expect(errors).toEqual(
      expect.arrayContaining([
        'intensity_invalid',
        'weekly_days_range',
        'interview_answers_invalid',
        'interview_capacity_range'
      ])
    );
  });

  it('rejects invalid material title, kind, subject and too many materials', () => {
    const errors = validateOnboarding(
      input({
        materials: [
          { subjectCode: 'math', title: '   ', kind: 'book' },
          {
            subjectCode: 'english',
            title: '真题',
            kind: 'video' as OnboardingInput['materials'][number]['kind']
          },
          {
            subjectCode: 'physics' as OnboardingInput['materials'][number]['subjectCode'],
            title: '讲义',
            kind: 'notes'
          }
        ]
      }),
      TODAY
    );
    expect(errors).toEqual(
      expect.arrayContaining([
        'material_title_required',
        'material_kind_invalid',
        'material_subject_invalid'
      ])
    );

    const tooMany = validateOnboarding(
      input({
        materials: Array.from({ length: 41 }, (_, index) => ({
          subjectCode: 'math' as const,
          title: `资料 ${index}`,
          kind: 'book' as const
        }))
      }),
      TODAY
    );
    expect(tooMany).toContain('materials_too_many');
  });

  it('rejects a title longer than 60 characters', () => {
    const errors = validateOnboarding(
      input({
        materials: [
          { subjectCode: 'math', title: '题'.repeat(61), kind: 'question_bank' }
        ]
      }),
      TODAY
    );
    expect(errors).toContain('material_title_too_long');
  });

  it('rejects a past exam date', () => {
    const errors = validateOnboarding(
      input({ examDate: '2099-10-18' }),
      TODAY
    );
    expect(errors).toContain('exam_date_past');
  });

  it('returns input_invalid for null instead of throwing', () => {
    expect(
      validateOnboarding(null as unknown as OnboardingInput, TODAY)
    ).toEqual(['input_invalid']);
  });
});

describe('submitOnboarding', () => {
  it('creates profile, seeds tree and applies subject ratings', () => {
    const db = makeTestDb();
    const { profile, warnings } = submitOnboarding(db, input(), TODAY);

    expect(profile.examDate).toBe(EXAM_DATE);
    expect(profile.intensity).toBe('standard');
    expect(getActiveProfile(db)?.id).toBe(profile.id);
    expect(warnings).toContain('materials_empty');

    const counts = db
      .prepare('SELECT COUNT(*) AS c FROM subject WHERE profile_id = ?')
      .get(profile.id) as { c: number };
    expect(counts.c).toBe(4);

    const mathState = db
      .prepare(
        `SELECT AVG(uns.mastery) AS avg_mastery, AVG(uns.self_rating) AS avg_rating
         FROM user_node_state uns
         JOIN knowledge_node n ON n.id = uns.node_id
         JOIN module m ON m.id = n.module_id
         JOIN subject s ON s.id = m.subject_id
         WHERE uns.profile_id = ? AND s.code = 'math'`
      )
      .get(profile.id) as { avg_mastery: number; avg_rating: number };
    expect(mathState.avg_mastery).toBe(2);
    expect(mathState.avg_rating).toBe(2);

    db.close();
  });

  it('lets a preset override client capacity and weekly days', () => {
    const db = makeTestDb();
    const { profile } = submitOnboarding(
      db,
      input({
        intensity: 'floor',
        dailyCapacityMin: 999,
        weeklyTargetDays: 7
      }),
      TODAY
    );

    expect(profile.dailyCapacityMin).toBe(180);
    expect(profile.weeklyTargetDays).toBe(5);
    expect(profile.capacitySource).toBe('intensity');
    expect(profile.capacityConfidence).toBe(0.5);

    db.close();
  });

  it('keeps custom capacity and weekly days with capacitySource user', () => {
    const db = makeTestDb();
    const { profile } = submitOnboarding(
      db,
      input({
        intensity: 'custom',
        dailyCapacityMin: 240,
        weeklyTargetDays: 4
      }),
      TODAY
    );

    expect(profile.dailyCapacityMin).toBe(240);
    expect(profile.weeklyTargetDays).toBe(4);
    expect(profile.intensity).toBe('custom');
    expect(profile.capacitySource).toBe('user');

    db.close();
  });

  it('stores materials with the matching subject and a null note', () => {
    const db = makeTestDb();
    const { profile, warnings } = submitOnboarding(
      db,
      input({
        materials: [
          {
            subjectCode: 'math',
            title: '  1000 题  ',
            kind: 'question_bank',
            edition: '  2026 版  '
          },
          { subjectCode: 'english', title: '真题', kind: 'past_paper' },
          { subjectCode: '825', title: '讲义', kind: 'notes', edition: '  ' }
        ]
      }),
      TODAY
    );

    expect(warnings).not.toContain('materials_empty');
    const rows = db
      .prepare(
        `SELECT m.title, m.kind, m.edition, m.note, m.active, s.code
         FROM material m
         JOIN subject s ON s.id = m.subject_id
         WHERE m.profile_id = ?
         ORDER BY s.order_index, m.title`
      )
      .all(profile.id) as {
      title: string;
      kind: string;
      edition: string | null;
      note: string | null;
      active: number;
      code: string;
    }[];

    expect(rows).toHaveLength(3);
    expect(rows).toEqual(
      expect.arrayContaining([
        {
          title: '1000 题',
          kind: 'question_bank',
          edition: '2026 版',
          note: null,
          active: 1,
          code: 'math'
        },
        {
          title: '真题',
          kind: 'past_paper',
          edition: null,
          note: null,
          active: 1,
          code: 'english'
        },
        {
          title: '讲义',
          kind: 'notes',
          edition: null,
          note: null,
          active: 1,
          code: '825'
        }
      ])
    );

    db.close();
  });

  it('applies accepted AI capacity and traits without storing the answers', () => {
    const db = makeTestDb();
    const answers = [
      'SENTINEL_ANSWER_ONE',
      'SENTINEL_ANSWER_TWO',
      'SENTINEL_ANSWER_THREE'
    ] as [string, string, string];

    const { profile } = submitOnboarding(
      db,
      input({
        interview: {
          answers,
          acceptedCapacityMin: 240,
          acceptedTraits: [
            { key: 'rhythm', text: '晚上效率更高' },
            { key: 'risk', text: '电路暂态最没底' }
          ],
          acceptedRiskSubjects: ['825', 'math', '825']
        }
      }),
      TODAY
    );

    expect(profile.dailyCapacityMin).toBe(240);
    expect(profile.capacitySource).toBe('ai');
    expect(profile.capacityConfidence).toBe(0.5);

    const traits = getSetting<{
      traits: { key: string; text: string }[];
      riskSubjects: string[];
      acceptedCapacityMin: number | null;
      source: string;
      updatedAt: number;
    }>(db, 'profile.traits', {
      traits: [],
      riskSubjects: [],
      acceptedCapacityMin: null,
      source: '',
      updatedAt: 0
    });
    expect(traits).toMatchObject({
      traits: [
        { key: 'rhythm', text: '晚上效率更高' },
        { key: 'risk', text: '电路暂态最没底' }
      ],
      riskSubjects: ['math', '825'],
      acceptedCapacityMin: 240,
      source: 'ai'
    });
    expect(typeof traits.updatedAt).toBe('number');

    const tables = db
      .prepare(
        `SELECT name FROM sqlite_master
         WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`
      )
      .all() as { name: string }[];
    const dump = JSON.stringify(
      tables.map((table) =>
        db.prepare(`SELECT * FROM "${table.name}"`).all()
      )
    );
    for (const answer of answers) {
      expect(dump).not.toContain(answer);
    }

    db.close();
  });

  it('rejects a second onboarding without changing the database', () => {
    const db = makeTestDb();
    const first = submitOnboarding(
      db,
      input({
        materials: [{ subjectCode: 'math', title: '1000 题', kind: 'book' }]
      }),
      TODAY
    );
    const before = countTables(db);

    expect(() =>
      submitOnboarding(
        db,
        input({ name: '另一次引导', materials: [] }),
        TODAY
      )
    ).toThrow('PROFILE_EXISTS');
    expect(countTables(db)).toEqual(before);
    expect(getActiveProfile(db)?.id).toBe(first.profile.id);

    db.close();
  });

  it('rejects invalid onboarding before any write', () => {
    const db = makeTestDb();
    const before = countTables(db);

    expect(() =>
      submitOnboarding(
        db,
        input({
          intensity: 'custom',
          dailyCapacityMin: 10,
          weeklyTargetDays: 4,
          materials: [{ subjectCode: 'math', title: '资料', kind: 'book' }]
        }),
        TODAY
      )
    ).toThrow('INVALID_ONBOARDING:capacity_range');
    expect(countTables(db)).toEqual(before);

    db.close();
  });

  it('wraps null input as INVALID_ONBOARDING:input_invalid before any write', () => {
    const db = makeTestDb();
    const before = countTables(db);

    expect(() =>
      submitOnboarding(db, null as unknown as OnboardingInput, TODAY)
    ).toThrow('INVALID_ONBOARDING:input_invalid');
    expect(countTables(db)).toEqual(before);

    db.close();
  });
});
