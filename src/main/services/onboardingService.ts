import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { getStudyDate, isCalendarDate } from '../../shared/date';
import { isPresetIntensity, resolveIntensity } from '../../shared/intensity';
import type {
  CapacitySource,
  MaterialKind,
  OnboardingInput,
  OnboardingResult,
  Profile,
  SubjectCode
} from '../../shared/types';
import { insertMaterial } from '../repositories/materialRepo';
import { insertProfile } from '../repositories/profileRepo';
import { setSetting } from '../repositories/settingRepo';
import { seedTargetTree } from '../seed/targetTree';

export type {
  OnboardingInput,
  OnboardingResult
} from '../../shared/types';

const SUBJECT_CODES: ReadonlySet<string> = new Set<SubjectCode>([
  'math',
  'english',
  'politics',
  '825'
]);

const MATERIAL_KINDS: ReadonlySet<string> = new Set<MaterialKind>([
  'book',
  'question_bank',
  'past_paper',
  'notes',
  'other'
]);

const INTENSITIES: ReadonlySet<string> = new Set([
  'floor',
  'standard',
  'sprint',
  'custom'
]);

const MAX_MATERIALS = 40;
const MAX_MATERIAL_TITLE = 60;
const MAX_ANSWER_LENGTH = 500;

const PROFILE_TRAITS_SETTING_KEY = 'profile.traits';

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function normalizeMaterials(input: OnboardingInput): OnboardingInput['materials'] {
  return Array.isArray(input.materials) ? input.materials : [];
}

function validAnswers(value: unknown): value is [string, string, string] {
  return (
    Array.isArray(value) &&
    value.length === 3 &&
    value.every(
      (answer) =>
        typeof answer === 'string' &&
        answer.trim().length > 0 &&
        answer.trim().length <= MAX_ANSWER_LENGTH
    )
  );
}

/**
 * 只返回错误码；任何写入之前由 `submitOnboarding` 统一调用。
 * 预设档位不校验客户端容量/每周天数，因为它们会被预设覆盖。
 */
export function validateOnboarding(
  input: OnboardingInput,
  today = getStudyDate(new Date())
): string[] {
  if (!isRecord(input) || Array.isArray(input)) {
    return ['input_invalid'];
  }

  const errors: string[] = [];
  const candidate = input as unknown as Record<string, unknown>;

  if (typeof candidate.name !== 'string' || candidate.name.trim().length === 0) {
    errors.push('name_required');
  }

  const examDate = candidate.examDate;
  if (!isCalendarDate(examDate)) {
    errors.push('exam_date_invalid');
  } else if (examDate <= today) {
    errors.push('exam_date_past');
  }

  const intensity = candidate.intensity;
  const intensityIsValid =
    typeof intensity === 'string' && INTENSITIES.has(intensity);
  const intensityIsPreset =
    typeof intensity === 'string' && isPresetIntensity(intensity);
  if (!intensityIsValid) {
    errors.push('intensity_invalid');
  }
  // 预设档位以 preset 覆盖客户端值，因此不校验；自定义与非法档位都按
  // 客户端值校验，避免非法档位把越界数据带进落库逻辑。
  if (!intensityIsPreset) {
    const capacity = candidate.dailyCapacityMin;
    if (
      typeof capacity !== 'number' ||
      !Number.isFinite(capacity) ||
      capacity < 60 ||
      capacity > 900
    ) {
      errors.push('capacity_range');
    }

    const weeklyDays = candidate.weeklyTargetDays;
    if (
      typeof weeklyDays !== 'number' ||
      !Number.isInteger(weeklyDays) ||
      weeklyDays < 1 ||
      weeklyDays > 7
    ) {
      errors.push('weekly_days_range');
    }
  }

  const ratings = candidate.selfRatings;
  if (!isRecord(ratings)) {
    errors.push('rating_range');
  } else {
    for (const [code, value] of Object.entries(ratings)) {
      if (
        !SUBJECT_CODES.has(code) ||
        typeof value !== 'number' ||
        !Number.isFinite(value) ||
        value < 0 ||
        value > 5
      ) {
        errors.push('rating_range');
        break;
      }
    }
  }

  const materials = normalizeMaterials(input);
  if (materials.length > MAX_MATERIALS) {
    errors.push('materials_too_many');
  }
  for (const material of materials) {
    if (!isRecord(material)) {
      errors.push('material_title_required', 'material_kind_invalid');
      continue;
    }
    const title = material.title;
    if (typeof title !== 'string' || title.trim().length === 0) {
      errors.push('material_title_required');
    } else if (title.trim().length > MAX_MATERIAL_TITLE) {
      errors.push('material_title_too_long');
    }

    if (
      typeof material.kind !== 'string' ||
      !MATERIAL_KINDS.has(material.kind)
    ) {
      errors.push('material_kind_invalid');
    }

    if (
      typeof material.subjectCode !== 'string' ||
      !SUBJECT_CODES.has(material.subjectCode)
    ) {
      errors.push('material_subject_invalid');
    }
  }

  const interview = candidate.interview;
  if (interview !== undefined && interview !== null) {
    if (!isRecord(interview)) {
      errors.push('interview_answers_invalid');
    } else {
      if (!validAnswers(interview.answers)) {
        errors.push('interview_answers_invalid');
      }
      const acceptedCapacity = interview.acceptedCapacityMin;
      if (
        acceptedCapacity !== undefined &&
        (typeof acceptedCapacity !== 'number' ||
          !Number.isInteger(acceptedCapacity) ||
          acceptedCapacity < 60 ||
          acceptedCapacity > 900)
      ) {
        errors.push('interview_capacity_range');
      }
    }
  }

  return [...new Set(errors)];
}

/** 画像条目只保留渲染层确认过的 key/text，丢弃其它字段与空白项。 */
function sanitizeTraits(
  value: unknown
): { key: string; text: string }[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const traits: { key: string; text: string }[] = [];
  for (const item of value) {
    if (!isRecord(item)) continue;
    if (typeof item.key !== 'string' || typeof item.text !== 'string') continue;
    const key = item.key.trim();
    const text = item.text.trim();
    if (key.length === 0 || key.length > 40) continue;
    if (text.length === 0 || text.length > 80) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    traits.push({ key, text });
  }
  return traits;
}

/** 风险科目只接受四个合法 code，去重并保持固定顺序。 */
function sanitizeRiskSubjects(value: unknown): SubjectCode[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  for (const code of value) {
    if (typeof code === 'string' && SUBJECT_CODES.has(code)) {
      seen.add(code);
    }
  }
  return (['math', 'english', 'politics', '825'] as SubjectCode[]).filter(
    (code) => seen.has(code)
  );
}

/**
 * 引导落库的唯一入口。重复档案检查、校验、profile、目标树、资料、自评与
 * 画像设置全部在同一个事务内完成；任何一步失败都不会留下半套数据。
 * `interview.answers` 永远不会写入数据库。
 */
export function submitOnboarding(
  db: Database.Database,
  input: OnboardingInput,
  today = getStudyDate(new Date())
): OnboardingResult {
  const run = db.transaction((): OnboardingResult => {
    // P0 只支持单档案。重复提交必须在任何写入之前拒绝。
    const existing = db
      .prepare(
        'SELECT 1 FROM study_profile WHERE deleted_at IS NULL LIMIT 1'
      )
      .get();
    if (existing) throw new Error('PROFILE_EXISTS');

    const errors = validateOnboarding(input, today);
    if (errors.length > 0) {
      throw new Error(`INVALID_ONBOARDING:${errors.join(',')}`);
    }

    const resolved = resolveIntensity(
      input.intensity,
      input.dailyCapacityMin,
      input.weeklyTargetDays
    );
    const acceptedCapacity = input.interview?.acceptedCapacityMin;
    const capacitySource: CapacitySource =
      acceptedCapacity !== undefined ? 'ai' : resolved.capacitySource;
    const dailyCapacityMin = acceptedCapacity ?? resolved.dailyCapacityMin;

    const profile: Profile = {
      id: randomUUID(),
      name: input.name.trim(),
      examDate: input.examDate,
      dailyCapacityMin,
      timezone: 'Asia/Shanghai',
      active: true,
      intensity: input.intensity,
      weeklyTargetDays: resolved.weeklyTargetDays,
      capacitySource,
      capacityConfidence: 0.5
    };

    const materials = normalizeMaterials(input);
    const now = Date.now();

    insertProfile(db, profile);
    seedTargetTree(db, profile.id);

    const subjectRows = db
      .prepare(
        `SELECT id, code FROM subject
         WHERE profile_id = ? AND deleted_at IS NULL`
      )
      .all(profile.id) as { id: string; code: string }[];
    const subjectByCode = new Map(
      subjectRows.map((subject) => [subject.code, subject.id])
    );

    for (const material of materials) {
      const subjectId = subjectByCode.get(material.subjectCode);
      if (!subjectId) throw new Error('SUBJECT_NOT_FOUND');
      insertMaterial(db, {
        id: randomUUID(),
        profileId: profile.id,
        subjectId,
        title: material.title.trim(),
        kind: material.kind,
        edition:
          typeof material.edition === 'string' && material.edition.trim().length > 0
            ? material.edition.trim()
            : null,
        note: null,
        active: true
      });
    }

    const updateState = db.prepare(
      `UPDATE user_node_state
       SET self_rating = ?, mastery = ?, confidence = 0.5, updated_by = 'self', updated_at = ?
       WHERE profile_id = ?
         AND node_id IN (
           SELECT n.id FROM knowledge_node n
           JOIN module m ON m.id = n.module_id
           JOIN subject s ON s.id = m.subject_id
           WHERE s.profile_id = ? AND s.code = ?
         )`
    );

    for (const [code, rating] of Object.entries(input.selfRatings)) {
      updateState.run(rating, rating, now, profile.id, profile.id, code);
    }

    const interview = input.interview;
    if (
      interview !== undefined &&
      (interview.acceptedTraits !== undefined ||
        interview.acceptedCapacityMin !== undefined ||
        interview.acceptedRiskSubjects !== undefined)
    ) {
      setSetting(
        db,
        PROFILE_TRAITS_SETTING_KEY,
        {
          traits: sanitizeTraits(interview.acceptedTraits),
          riskSubjects: sanitizeRiskSubjects(interview.acceptedRiskSubjects),
          acceptedCapacityMin: interview.acceptedCapacityMin ?? null,
          source: 'ai',
          updatedAt: Date.now()
        },
        now
      );
    }

    return {
      profile,
      warnings: materials.length === 0 ? ['materials_empty'] : []
    };
  });

  return run();
}
