import { describe, expect, it } from 'vitest';
import {
  buildAiSettingsSavePayload,
  toAiSettingsDraft,
  type AiSettingsDraft
} from '../src/renderer/src/lib/aiSettingsForm';
import type { AiSettingsView } from '../src/shared/types';

const baseConfig = {
  enabled: true,
  baseUrl: 'https://api.deepseek.com/v1',
  model: 'deepseek-chat',
  confirmBeforeSend: true,
  timeoutMs: 20000
};

function draft(overrides: Partial<AiSettingsDraft> = {}): AiSettingsDraft {
  return { ...baseConfig, apiKey: '', clearKeyRequested: false, ...overrides };
}

const withKey: Pick<AiSettingsView, 'hasKey'> = { hasKey: true };

describe('buildAiSettingsSavePayload', () => {
  it('includes a typed key on first-time entry', () => {
    const payload = buildAiSettingsSavePayload(
      draft({ apiKey: 'sk-first-abcd' }),
      { hasKey: false }
    );
    expect(payload.apiKey).toBe('sk-first-abcd');
  });

  it('omits the key when an existing key is left blank', () => {
    const payload = buildAiSettingsSavePayload(draft(), withKey);
    expect('apiKey' in payload).toBe(false);
  });

  it('includes a typed key after pressing 更换', () => {
    const payload = buildAiSettingsSavePayload(
      draft({ apiKey: '  sk-replacement-wxyz  ' }),
      withKey
    );
    expect(payload.apiKey).toBe('sk-replacement-wxyz');
  });

  it('sends an explicit null when the user clears the key', () => {
    const payload = buildAiSettingsSavePayload(
      draft({ clearKeyRequested: true }),
      withKey
    );
    expect(payload.apiKey).toBeNull();
  });

  it('still sends the current config fields', () => {
    const payload = buildAiSettingsSavePayload(
      draft({ enabled: false, model: 'other-model' }),
      withKey
    );
    expect(payload).toMatchObject({
      enabled: false,
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'other-model',
      confirmBeforeSend: true,
      timeoutMs: 20000
    });
  });
});

describe('toAiSettingsDraft', () => {
  it('never carries the mask or plaintext into the draft key field', () => {
    const view: AiSettingsView = {
      ...baseConfig,
      hasKey: true,
      keyMask: 'sk-••••ab12',
      secretsAvailable: true
    };
    expect(toAiSettingsDraft(view)).toMatchObject({
      ...baseConfig,
      apiKey: '',
      clearKeyRequested: false
    });
  });
});
