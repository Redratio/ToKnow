import { daysBetween, getStudyDate, isCalendarDate } from '../../shared/date';
import { resolveIntensity } from '../../shared/intensity';
import type {
  OnboardingPreview,
  OnboardingPreviewInput,
  SubjectCode
} from '../../shared/types';

export type { OnboardingPreview, OnboardingPreviewInput } from '../../shared/types';
import type { AiContext } from '../ai/aiContext';
import { taskConcretize } from '../ai/capabilities/taskConcretize';
import { TARGET_TREE } from '../seed/targetTree';

const SUBJECT_ORDER: readonly SubjectCode[] = [
  'math',
  'english',
  'politics',
  '825'
];

function ratingOf(input: OnboardingPreviewInput, code: SubjectCode): number {
  const raw = input.selfRatings?.[code];
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return 0;
  return Math.min(5, Math.max(0, raw));
}

function lowestRatedSubject(input: OnboardingPreviewInput): SubjectCode {
  let chosen = SUBJECT_ORDER[0];
  let lowest = ratingOf(input, chosen);
  for (const code of SUBJECT_ORDER.slice(1)) {
    const rating = ratingOf(input, code);
    if (rating < lowest) {
      chosen = code;
      lowest = rating;
    }
  }
  return chosen;
}

function daysLeftFor(examDate: string, today: string): number {
  return isCalendarDate(examDate) ? daysBetween(today, examDate) : 0;
}

function clampCapacity(value: number): number {
  const rounded = Number.isFinite(value) ? Math.round(value) : 60;
  return Math.min(900, Math.max(60, rounded));
}

/**
 * 引导第 5 步的「首日预览」：只走 `task.concretize` 的规则回退，
 * 不联网、不读取设置/密钥、不写数据库。渲染层随后用同一规则生成真实任务。
 */
export function previewFirstDay(
  input: OnboardingPreviewInput,
  today: string = getStudyDate(new Date())
): OnboardingPreview {
  const resolved = resolveIntensity(
    input.intensity,
    input.dailyCapacityMin,
    input.weeklyTargetDays
  );
  // 已确认的容量修正优先于档位解析；非法值（非有限数）回退到解析结果。
  const capacityMin =
    typeof input.acceptedCapacityMin === 'number' &&
    Number.isFinite(input.acceptedCapacityMin)
      ? clampCapacity(input.acceptedCapacityMin)
      : clampCapacity(resolved.dailyCapacityMin);

  const subjectCode = lowestRatedSubject(input);
  const seedSubject = TARGET_TREE.find(
    (subject) => subject.code === subjectCode
  ) ?? TARGET_TREE[0];
  const seedModule = seedSubject.modules[0];
  const chapter = seedModule.chapters[0];
  const materials = Array.isArray(input.materials) ? input.materials : [];

  const context: AiContext = {
    profile: {
      examDate: isCalendarDate(input.examDate) ? input.examDate : '',
      daysLeft: daysLeftFor(input.examDate, today),
      intensity: input.intensity,
      capacityMin
    },
    materials: materials.map((material, index) => ({
      id: `draft-${index}`,
      title: material.title,
      kind: material.kind,
      subjectCode: material.subjectCode,
      edition:
        typeof material.edition === 'string' && material.edition.trim().length > 0
          ? material.edition.trim()
          : null
    })),
    node: {
      id: `preview-${subjectCode}`,
      title: chapter.title,
      subjectName: seedSubject.name,
      subjectCode: seedSubject.code,
      moduleName: seedModule.name,
      examWeight: chapter.examWeight,
      mastery: ratingOf(input, subjectCode),
      targetMastery: chapter.targetMastery,
      lastStudiedAt: null
    },
    recentCompletion: { days: 0, plannedMin: 0, actualMin: 0 },
    recentTaskTitles: []
  };

  // 只暴露 OnboardingPreview 声明的五个字段；ConcretizeOutput 的
  // materialId/materialRef/suggestedMaterial 属于任务具体化，不进入预览契约。
  const output = taskConcretize.fallback(context, {});
  return {
    title: output.title,
    plannedMin: output.plannedMin,
    steps: output.steps.map((item) => ({
      text: item.text,
      plannedMin: item.plannedMin
    })),
    doneCriteria: output.doneCriteria,
    rationale: output.rationale
  };
}
