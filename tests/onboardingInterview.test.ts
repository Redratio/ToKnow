import { describe, expect, it } from 'vitest';
import {
  initialInterviewState,
  interviewReducer,
  interviewSignature,
  selectAcceptedInterview,
  type InterviewOutput,
  type InterviewPayload,
  type InterviewState
} from '../src/renderer/src/lib/onboardingInterview';

const payload: InterviewPayload = {
  intensity: 'standard',
  capacityMin: 300,
  materials: [
    { title: '1000 题', kind: 'question_bank', subjectCode: 'math' },
    { title: '真题', kind: 'past_paper', subjectCode: 'english' }
  ],
  answers: [' 回答一 ', '回答二', '回答三']
};

const output: InterviewOutput = {
  capacityAdjustMin: -30,
  riskSubjects: ['825', 'math', '825'],
  traits: [
    { key: 'rhythm', text: '晚上效率更高', confidence: 0.6 },
    { key: 'rhythm', text: '重复 key 应被丢弃', confidence: 0.5 },
    { key: 'risk', text: '电路暂态最没底', confidence: 0.5 }
  ],
  rationale: '先降一点容量。'
};

function startRequest(
  state: InterviewState = initialInterviewState,
  current: InterviewPayload = payload
): { state: InterviewState; requestId: number; signature: string } {
  const signature = interviewSignature(current);
  const confirming = interviewReducer(state, { type: 'confirm' });
  const requestId = confirming.nextRequestId + 1;
  return {
    state: interviewReducer(confirming, {
      type: 'send',
      requestId,
      signature
    }),
    requestId,
    signature
  };
}

function complete(
  state: InterviewState,
  requestId: number,
  signature: string,
  source: 'ai' | 'fallback' = 'ai'
): InterviewState {
  return interviewReducer(state, {
    type: 'result',
    requestId,
    signature,
    source,
    output
  });
}

describe('onboarding interview state machine', () => {
  it('ignores a late result after the user skipped', () => {
    const request = startRequest();
    const skipped = interviewReducer(request.state, { type: 'skip' });
    const late = complete(skipped, request.requestId, request.signature);

    expect(late).toBe(skipped);
    expect(late.phase).toBe('dismissed');
    expect(late.draft).toBeNull();
    expect(selectAcceptedInterview(late, payload)).toBeUndefined();
  });

  it('requires the confirm step for every request, including retries', () => {
    const noConfirm = interviewReducer(initialInterviewState, {
      type: 'send',
      requestId: 1,
      signature: interviewSignature(payload)
    });
    expect(noConfirm).toBe(initialInterviewState);

    const first = startRequest();
    const withDraft = complete(first.state, first.requestId, first.signature);

    const retryWithoutConfirm = interviewReducer(withDraft, {
      type: 'send',
      requestId: withDraft.nextRequestId + 1,
      signature: interviewSignature(payload)
    });
    expect(retryWithoutConfirm).toBe(withDraft);

    const confirming = interviewReducer(withDraft, { type: 'confirm' });
    expect(confirming.phase).toBe('confirming');
    expect(selectAcceptedInterview(confirming, payload)).toBeUndefined();

    const retried = startRequest(withDraft);
    expect(retried.state.phase).toBe('sending');
    expect(retried.requestId).toBeGreaterThan(first.requestId);
  });

  it('invalidates an accepted draft when upstream input changes', () => {
    const request = startRequest();
    const accepted = complete(request.state, request.requestId, request.signature);
    expect(selectAcceptedInterview(accepted, payload)).toBeDefined();

    const changes: InterviewPayload[] = [
      { ...payload, intensity: 'floor' },
      { ...payload, capacityMin: 240 },
      {
        ...payload,
        materials: [{ title: '880 题', kind: 'question_bank', subjectCode: 'math' }]
      },
      { ...payload, answers: ['回答一', '回答二', '改过的回答'] }
    ];
    for (const changed of changes) {
      expect(selectAcceptedInterview(accepted, changed)).toBeUndefined();
    }
  });

  it('never submits a fallback result as interview data', () => {
    const request = startRequest();
    const fallback = complete(
      request.state,
      request.requestId,
      request.signature,
      'fallback'
    );

    expect(fallback.phase).toBe('draft');
    expect(selectAcceptedInterview(fallback, payload)).toBeUndefined();
  });

  it('submits only when accepted and the draft signature still matches', () => {
    const request = startRequest();
    const accepted = complete(request.state, request.requestId, request.signature);

    expect(selectAcceptedInterview(accepted, payload)).toEqual({
      answers: ['回答一', '回答二', '回答三'],
      acceptedCapacityMin: 270,
      acceptedTraits: [
        { key: 'rhythm', text: '晚上效率更高' },
        { key: 'risk', text: '电路暂态最没底' }
      ],
      acceptedRiskSubjects: ['math', '825']
    });
  });

  it('lets the user cancel risk subjects and traits before submitting', () => {
    const request = startRequest();
    let state = complete(request.state, request.requestId, request.signature);
    state = interviewReducer(state, { type: 'removeRisk', code: '825' });
    state = interviewReducer(state, { type: 'removeTrait', key: 'rhythm' });

    expect(selectAcceptedInterview(state, payload)).toEqual({
      answers: ['回答一', '回答二', '回答三'],
      acceptedCapacityMin: 270,
      acceptedTraits: [{ key: 'risk', text: '电路暂态最没底' }],
      acceptedRiskSubjects: ['math']
    });
  });

  it('ignores an old response after a retry has started', () => {
    const first = startRequest();
    const firstDone = complete(first.state, first.requestId, first.signature);
    const retry = startRequest(firstDone);
    const stale = complete(retry.state, first.requestId, first.signature);
    expect(stale).toBe(retry.state);

    const fresh = complete(retry.state, retry.requestId, retry.signature);
    expect(fresh.phase).toBe('draft');
    expect(selectAcceptedInterview(fresh, payload)).toBeDefined();
  });
});
