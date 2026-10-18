import type {
  AiConfig,
  AiSettingsSaveInput,
  AiSettingsView
} from '../../../shared/types';

export interface AiSettingsDraft extends AiConfig {
  /** Raw contents of the password input. Never rendered back as text. */
  apiKey: string;
  /** Set when the user explicitly asks to delete the stored key. */
  clearKeyRequested: boolean;
}

export function toAiSettingsDraft(view: AiSettingsView): AiSettingsDraft {
  return {
    enabled: view.enabled,
    baseUrl: view.baseUrl,
    model: view.model,
    confirmBeforeSend: view.confirmBeforeSend,
    timeoutMs: view.timeoutMs,
    apiKey: '',
    clearKeyRequested: false
  };
}

/**
 * Builds the IPC payload. A typed key is always sent, regardless of how the
 * key field became visible (first-time entry or 更换). A blank input keeps
 * the stored key; an explicit clear sends `null`.
 */
export function buildAiSettingsSavePayload(
  draft: AiSettingsDraft,
  current: Pick<AiSettingsView, 'hasKey'> | null
): AiSettingsSaveInput {
  const { apiKey, clearKeyRequested, ...config } = draft;

  if (clearKeyRequested && current?.hasKey) {
    return { ...config, apiKey: null };
  }

  const trimmed = apiKey.trim();
  return trimmed.length > 0 ? { ...config, apiKey: trimmed } : config;
}
