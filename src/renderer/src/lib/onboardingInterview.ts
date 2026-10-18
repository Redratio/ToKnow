import type {
  Intensity,
  MaterialKind,
  OnboardingInterviewInput,
  SubjectCode
} from '../../../shared/types';

export const INTERVIEW_SUBJECT_CODES: readonly SubjectCode[] = [
  'math',
  'english',
  'politics',
  '825'
];

const SUBJECT_CODE_SET = new Set<string>(INTERVIEW_SUBJECT_CODES);

/** 实际发送给 `onboard.interview` 的字段；签名只覆盖这些字段。 */
export interface InterviewPayload {
  intensity: Intensity;
  capacityMin: number;
  materials: {
    title: string;
    kind: MaterialKind;
    subjectCode: SubjectCode;
  }[];
  answers: [string, string, string];
}

export interface InterviewOutput {
  capacityAdjustMin: number;
  riskSubjects: SubjectCode[];
  traits: { key: string; text: string; confidence?: number }[];
  rationale: string;
}

export interface InterviewTrait {
  key: string;
  text: string;
}

export type InterviewSource = 'ai' | 'fallback';

export type InterviewPhase =
  | 'idle'
  | 'confirming'
  | 'sending'
  | 'draft'
  | 'error'
  | 'dismissed';

export interface InterviewState {
  phase: InterviewPhase;
  /** 已经发放的最大 requestId；下一次请求使用 +1。 */
  nextRequestId: number;
  activeRequestId: number | null;
  activeSignature: string | null;
  draft: InterviewOutput | null;
  source: InterviewSource | null;
  draftSignature: string | null;
  capacityAdjust: number;
  riskSubjects: SubjectCode[];
  traits: InterviewTrait[];
  error: string | null;
}

export const initialInterviewState: InterviewState = {
  phase: 'idle',
  nextRequestId: 0,
  activeRequestId: null,
  activeSignature: null,
  draft: null,
  source: null,
  draftSignature: null,
  capacityAdjust: 0,
  riskSubjects: [],
  traits: [],
  error: null
};

export type InterviewAction =
  | { type: 'confirm' }
  | { type: 'cancelConfirm' }
  | { type: 'send'; requestId: number; signature: string }
  | {
      type: 'result';
      requestId: number;
      signature: string;
      source: InterviewSource;
      output: InterviewOutput;
    }
  | { type: 'fail'; requestId: number; signature: string }
  | { type: 'skip' }
  | { type: 'restore'; signature: string }
  | { type: 'setCapacityAdjust'; value: number }
  | { type: 'removeRisk'; code: SubjectCode }
  | { type: 'removeTrait'; key: string }
  | { type: 'error'; message: string };

function trimAnswers(
  answers: [string, string, string]
): [string, string, string] {
  return [answers[0].trim(), answers[1].trim(), answers[2].trim()];
}

/**
 * 上游签名：强度、容量、资料（实际发送的三个字段）与三问回答。
 * 任一变化都让旧草案失效，避免把旧容量或画像写进提交。
 */
export function interviewSignature(input: InterviewPayload): string {
  return JSON.stringify({
    intensity: input.intensity,
    capacityMin: input.capacityMin,
    materials: input.materials.map((material) => [
      material.title.trim(),
      material.kind,
      material.subjectCode
    ]),
    answers: trimAnswers(input.answers)
  });
}

function clampAdjust(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(60, Math.max(-60, Math.round(value)));
}

function sanitizeRisks(value: unknown): SubjectCode[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<SubjectCode>();
  for (const code of value) {
    if (typeof code === 'string' && SUBJECT_CODE_SET.has(code)) {
      seen.add(code as SubjectCode);
    }
  }
  return INTERVIEW_SUBJECT_CODES.filter((code) => seen.has(code));
}

function sanitizeTraits(value: unknown): InterviewTrait[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const traits: InterviewTrait[] = [];
  for (const item of value) {
    if (typeof item !== 'object' || item === null) continue;
    const candidate = item as Record<string, unknown>;
    if (
      typeof candidate.key !== 'string' ||
      typeof candidate.text !== 'string'
    ) {
      continue;
    }
    const key = candidate.key.trim();
    const text = candidate.text.trim();
    if (key.length === 0 || key.length > 40) continue;
    if (text.length === 0 || text.length > 80) continue;
    if (seen.has(key)) continue;
    seen.add(key);
    traits.push({ key, text });
  }
  return traits;
}

function restingPhase(state: InterviewState): InterviewPhase {
  if (state.draft !== null) return 'draft';
  if (state.error !== null) return 'error';
  return 'idle';
}

function isActiveRequest(
  state: InterviewState,
  requestId: number,
  signature: string
): boolean {
  return (
    state.phase === 'sending' &&
    state.activeRequestId === requestId &&
    state.activeSignature === signature
  );
}

export function interviewReducer(
  state: InterviewState,
  action: InterviewAction
): InterviewState {
  switch (action.type) {
    case 'confirm':
      // 任何真正发送的入口都必须先到这里；同时让在途请求失效。
      return {
        ...state,
        phase: 'confirming',
        activeRequestId: null,
        activeSignature: null,
        error: null
      };
    case 'cancelConfirm':
      return { ...state, phase: restingPhase(state) };
    case 'send':
      // 没有确认就发送（含重试）一律忽略。
      if (state.phase !== 'confirming') return state;
      return {
        ...state,
        phase: 'sending',
        nextRequestId: Math.max(state.nextRequestId, action.requestId),
        activeRequestId: action.requestId,
        activeSignature: action.signature,
        error: null
      };
    case 'result': {
      if (!isActiveRequest(state, action.requestId, action.signature)) {
        return state;
      }
      return {
        ...state,
        phase: 'draft',
        activeRequestId: null,
        activeSignature: null,
        draft: {
          capacityAdjustMin: clampAdjust(action.output.capacityAdjustMin),
          riskSubjects: sanitizeRisks(action.output.riskSubjects),
          traits: sanitizeTraits(action.output.traits),
          rationale:
            typeof action.output.rationale === 'string'
              ? action.output.rationale
              : ''
        },
        source: action.source,
        draftSignature: action.signature,
        capacityAdjust: clampAdjust(action.output.capacityAdjustMin),
        riskSubjects: sanitizeRisks(action.output.riskSubjects),
        traits: sanitizeTraits(action.output.traits),
        error: null
      };
    }
    case 'fail': {
      if (!isActiveRequest(state, action.requestId, action.signature)) {
        return state;
      }
      return {
        ...state,
        phase: 'error',
        activeRequestId: null,
        activeSignature: null,
        error: '生成草案失败。已填写的三问都还在，可以重试。'
      };
    }
    case 'skip':
      // 跳过会立刻让在途请求失效；迟到的结果不会写回。
      return {
        ...state,
        phase: 'dismissed',
        activeRequestId: null,
        activeSignature: null,
        error: null
      };
    case 'restore':
      if (state.draft && state.draftSignature === action.signature) {
        return { ...state, phase: 'draft', error: null };
      }
      return {
        ...state,
        phase: 'idle',
        draft: null,
        source: null,
        draftSignature: null,
        capacityAdjust: 0,
        riskSubjects: [],
        traits: [],
        error: null
      };
    case 'setCapacityAdjust':
      return { ...state, capacityAdjust: clampAdjust(action.value) };
    case 'removeRisk':
      return {
        ...state,
        riskSubjects: state.riskSubjects.filter(
          (code) => code !== action.code
        )
      };
    case 'removeTrait':
      return {
        ...state,
        traits: state.traits.filter((trait) => trait.key !== action.key)
      };
    case 'error':
      return { ...state, phase: 'error', error: action.message };
    default:
      return state;
  }
}

/** 草案可见、来源为 AI、且与当前上游完全一致。 */
export function isDraftCurrent(
  state: InterviewState,
  signature: string
): boolean {
  return (
    state.phase === 'draft' &&
    state.draft !== null &&
    state.draftSignature === signature
  );
}

/**
 * 提交时唯一允许的 interview 数据。fallback、已跳过、确认中、发送中或
 * 上游已变化都返回 undefined。
 */
export function selectAcceptedInterview(
  state: InterviewState,
  input: InterviewPayload
): OnboardingInterviewInput | undefined {
  if (!isDraftCurrent(state, interviewSignature(input))) return undefined;
  if (state.source !== 'ai') return undefined;

  const accepted: OnboardingInterviewInput = {
    answers: trimAnswers(input.answers),
    acceptedCapacityMin: Math.min(
      900,
      Math.max(60, Math.round(input.capacityMin + state.capacityAdjust))
    )
  };
  if (state.traits.length > 0) accepted.acceptedTraits = state.traits;
  if (state.riskSubjects.length > 0) {
    accepted.acceptedRiskSubjects = [...state.riskSubjects];
  }
  return accepted;
}
