import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type {
  AiConfig,
  AiRunRequest,
  AiRunResult,
  AiSettingsSaveInput,
  AiSettingsView,
  AiTestResult
} from '../../shared/types';
import { getProfileById } from '../repositories/profileRepo';
import {
  deleteSetting,
  getSetting,
  setSetting
} from '../repositories/settingRepo';
import {
  buildContext,
  EMPTY_CONTEXT,
  normalizeLocator,
  type AiContext
} from './aiContext';
import { getCapability } from './capabilities/registry';
import type { Capability } from './capabilities/types';
import {
  chatJson,
  type ChatJsonMeta,
  type ChatMessage,
  type FetchLike
} from './modelAdapter';
import type { SecretStore } from './secretStore';

export const AI_CONFIG_KEY = 'ai.config';
export const AI_KEY_CIPHER_KEY = 'ai.keyCipher';
export const AI_KEY_MASK_KEY = 'ai.keyMask';

export const DEFAULT_AI_CONFIG: AiConfig = {
  enabled: false,
  baseUrl: 'https://api.deepseek.com/v1',
  model: 'deepseek-chat',
  confirmBeforeSend: true,
  timeoutMs: 20000
};

const TEST_TIMEOUT_MS = 10000;

type UrlCheck = 'ok' | 'invalid' | 'insecure';

function checkBaseUrl(value: string): UrlCheck {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return 'invalid';
  }
  if (
    (url.protocol !== 'http:' && url.protocol !== 'https:') ||
    url.hostname.length === 0
  ) {
    return 'invalid';
  }
  // Plain HTTP is only acceptable for a local model server.
  if (
    url.protocol === 'http:' &&
    url.hostname !== 'localhost' &&
    url.hostname !== '127.0.0.1'
  ) {
    return 'insecure';
  }
  return 'ok';
}

/** Reads stored config, coercing each field back to a safe default. */
export function getAiConfig(db: Database.Database): AiConfig {
  const raw = getSetting<unknown>(db, AI_CONFIG_KEY, null);
  if (typeof raw !== 'object' || raw === null) return { ...DEFAULT_AI_CONFIG };
  const stored = raw as Record<string, unknown>;

  return {
    enabled:
      typeof stored.enabled === 'boolean'
        ? stored.enabled
        : DEFAULT_AI_CONFIG.enabled,
    baseUrl:
      typeof stored.baseUrl === 'string' &&
      checkBaseUrl(stored.baseUrl) === 'ok'
        ? stored.baseUrl
        : DEFAULT_AI_CONFIG.baseUrl,
    model:
      typeof stored.model === 'string' && stored.model.trim().length > 0
        ? stored.model
        : DEFAULT_AI_CONFIG.model,
    confirmBeforeSend:
      typeof stored.confirmBeforeSend === 'boolean'
        ? stored.confirmBeforeSend
        : DEFAULT_AI_CONFIG.confirmBeforeSend,
    timeoutMs:
      typeof stored.timeoutMs === 'number' &&
      Number.isInteger(stored.timeoutMs) &&
      stored.timeoutMs >= 1000 &&
      stored.timeoutMs <= 120000
        ? stored.timeoutMs
        : DEFAULT_AI_CONFIG.timeoutMs
  };
}

function readCipher(db: Database.Database): string | null {
  const value = getSetting<unknown>(db, AI_KEY_CIPHER_KEY, null);
  return typeof value === 'string' && value.length > 0 ? value : null;
}

/** The decrypted key stays inside the main process; never expose it via IPC. */
export function getAiApiKey(
  db: Database.Database,
  secrets: SecretStore
): string | null {
  const cipher = readCipher(db);
  if (!cipher || !secrets.available()) return null;
  try {
    const plain = secrets.decrypt(cipher);
    return plain.length > 0 ? plain : null;
  } catch {
    return null;
  }
}

export function maskApiKey(plain: string): string {
  const key = plain.trim();
  if (key.length === 0) return '';
  if (key.length <= 8) return '••••';
  return `${key.slice(0, 3)}••••${key.slice(-4)}`;
}

export function getAiSettings(
  db: Database.Database,
  secrets: SecretStore
): AiSettingsView {
  const config = getAiConfig(db);
  const cipher = readCipher(db);
  const secretsAvailable = secrets.available();

  // The mask is stored at save time, so reading settings never decrypts the
  // key. Missing masks (legacy data) fall back to a fully hidden mask.
  let keyMask = '';
  if (cipher) {
    const storedMask = getSetting<unknown>(db, AI_KEY_MASK_KEY, '');
    keyMask =
      typeof storedMask === 'string' && storedMask.length > 0
        ? storedMask
        : '••••';
  }

  return {
    ...config,
    hasKey: cipher !== null,
    keyMask,
    secretsAvailable
  };
}

function validateSaveInput(input: AiSettingsSaveInput): void {
  if (input.enabled !== undefined && typeof input.enabled !== 'boolean') {
    throw new Error('INVALID_AI_CONFIG:enabled');
  }
  if (input.confirmBeforeSend !== undefined) {
    if (typeof input.confirmBeforeSend !== 'boolean') {
      throw new Error('INVALID_AI_CONFIG:confirm_before_send');
    }
  }
  if (input.baseUrl !== undefined) {
    if (typeof input.baseUrl !== 'string') {
      throw new Error('INVALID_AI_CONFIG:base_url');
    }
    const check = checkBaseUrl(input.baseUrl.trim());
    if (check === 'invalid') throw new Error('INVALID_AI_CONFIG:base_url');
    if (check === 'insecure') throw new Error('INVALID_AI_CONFIG:insecure_url');
  }
  if (input.model !== undefined) {
    if (typeof input.model !== 'string' || input.model.trim().length === 0) {
      throw new Error('INVALID_AI_CONFIG:model');
    }
  }
  if (input.timeoutMs !== undefined) {
    if (
      typeof input.timeoutMs !== 'number' ||
      !Number.isInteger(input.timeoutMs) ||
      input.timeoutMs < 1000 ||
      input.timeoutMs > 120000
    ) {
      throw new Error('INVALID_AI_CONFIG:timeout_ms');
    }
  }
  if (
    input.apiKey !== undefined &&
    input.apiKey !== null &&
    typeof input.apiKey !== 'string'
  ) {
    throw new Error('INVALID_AI_CONFIG:api_key');
  }
}

export function saveAiSettings(
  db: Database.Database,
  secrets: SecretStore,
  input: AiSettingsSaveInput,
  nowMs: number = Date.now()
): AiSettingsView {
  validateSaveInput(input);

  const current = getAiConfig(db);
  const next: AiConfig = {
    enabled: input.enabled ?? current.enabled,
    baseUrl: (
      input.baseUrl !== undefined ? input.baseUrl.trim() : current.baseUrl
    ).replace(/\/+$/, ''),
    model: input.model !== undefined ? input.model.trim() : current.model,
    confirmBeforeSend: input.confirmBeforeSend ?? current.confirmBeforeSend,
    timeoutMs: input.timeoutMs ?? current.timeoutMs
  };

  // Encrypt before writing anything so an unavailable store cannot leave the
  // config half-updated. Empty strings mean "keep the existing key".
  let cipherToStore: string | null | undefined;
  let maskToStore: string | undefined;
  if (input.apiKey === null) {
    cipherToStore = null;
  } else if (typeof input.apiKey === 'string' && input.apiKey.trim().length > 0) {
    const plain = input.apiKey.trim();
    if (!secrets.available()) throw new Error('SECRETS_UNAVAILABLE');
    try {
      cipherToStore = secrets.encrypt(plain);
    } catch {
      throw new Error('SECRETS_UNAVAILABLE');
    }
    maskToStore = maskApiKey(plain);
  }

  db.transaction(() => {
    setSetting(db, AI_CONFIG_KEY, next, nowMs);
    if (cipherToStore === null) {
      deleteSetting(db, AI_KEY_CIPHER_KEY);
      deleteSetting(db, AI_KEY_MASK_KEY);
    } else if (typeof cipherToStore === 'string') {
      setSetting(db, AI_KEY_CIPHER_KEY, cipherToStore, nowMs);
      setSetting(db, AI_KEY_MASK_KEY, maskToStore ?? '••••', nowMs);
    }
  })();

  return getAiSettings(db, secrets);
}

function bareErrorCode(error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  if (
    /^AI_(TIMEOUT|NETWORK|INVALID_JSON|INVALID_RESPONSE|SCHEMA_MISMATCH|HTTP_\d{3})$/.test(
      message
    ) ||
    message === 'SECRETS_UNAVAILABLE' ||
    message === 'NO_KEY'
  ) {
    return message;
  }
  return 'AI_UNKNOWN';
}

/**
 * Sends a minimal `{"ping":true}` completion with a 10s timeout. Never writes
 * config, business data, or call logs.
 */
export async function testAiConnection(
  db: Database.Database,
  secrets: SecretStore,
  fetchImpl?: FetchLike,
  retryDelayMs = 100
): Promise<AiTestResult> {
  const cipher = readCipher(db);
  if (!cipher) return { ok: false, errorCode: 'NO_KEY' };
  if (!secrets.available()) {
    return { ok: false, errorCode: 'SECRETS_UNAVAILABLE' };
  }

  let apiKey: string;
  try {
    apiKey = secrets.decrypt(cipher);
  } catch {
    return { ok: false, errorCode: 'AI_KEY_UNAVAILABLE' };
  }
  if (apiKey.length === 0) return { ok: false, errorCode: 'NO_KEY' };

  const cfg: AiConfig = { ...getAiConfig(db), timeoutMs: TEST_TIMEOUT_MS };
  const startedAt = Date.now();
  const meta: ChatJsonMeta = {};

  try {
    await chatJson(
      cfg,
      apiKey,
      [{ role: 'user', content: '请只返回 json：{"ping":true}' }],
      z.unknown(),
      fetchImpl,
      retryDelayMs,
      { meta }
    );
    return {
      ok: true,
      latencyMs: Date.now() - startedAt,
      model: meta.model ?? cfg.model
    };
  } catch (error) {
    return { ok: false, errorCode: bareErrorCode(error) };
  }
}

/**
 * Concretize 的后处理：模型给出的 materialId 必须存在于本次上下文材料列表，
 * 否则置 null（保留 suggestedMaterial）。绝不隐式创建材料。
 */
function finalizeOutput<O>(
  capabilityId: string,
  context: AiContext,
  output: O
): O {
  if (capabilityId !== 'task.concretize') return output;

  const candidate = output as unknown as { materialId?: unknown };
  const materialId = candidate.materialId;
  if (materialId === null || materialId === undefined) return output;
  if (typeof materialId !== 'string') return output;

  const allowed = new Set(context.materials.map((material) => material.id));
  if (allowed.has(materialId)) return output;

  return {
    ...(output as unknown as Record<string, unknown>),
    materialId: null
  } as unknown as O;
}

/**
 * 只记录能力、模型、耗时、结果与错误码；永不写入请求/响应正文。
 * best-effort：日志写入失败（如表被锁、磁盘问题）绝不影响调用方结果。
 */
function writeAiCallLog(
  db: Database.Database,
  capability: string,
  model: string,
  durationMs: number,
  ok: boolean,
  errorCode: string | null
): void {
  try {
    db.prepare(
      `INSERT INTO ai_call_log
        (id, capability, model, duration_ms, ok, error_code, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(
      randomUUID(),
      capability,
      model,
      Math.max(0, Math.round(durationMs)),
      ok ? 1 : 0,
      errorCode,
      Date.now()
    );
  } catch {
    // 日志不是业务数据，失败时静默吞掉。
  }
}

/**
 * 唯一 AI 调用入口。渲染层只传 `{ capability, input, locator }`；主进程用
 * `profileId + locator` 重建上下文，绝不信任渲染层传入的上下文。
 *
 * 抛错契约：本函数只会因调用方缺陷抛错——
 * 1. `UNKNOWN_CAPABILITY`：能力未注册；
 * 2. `INVALID_CAPABILITY_INPUT:<id>`：输入未通过能力 schema。
 * 其余情况（无档案、禁用、无 Key、网络、超时、非法 JSON、schema 不匹配、
 * 配置/日志/回退自身异常）一律 resolve 为 `ok: true` 的回退结果，绝不 reject。
 */
export async function run<O = unknown>(
  db: Database.Database,
  secrets: SecretStore,
  profileId: string | null,
  request: AiRunRequest,
  fetchImpl?: FetchLike,
  retryDelayMs = 100
): Promise<AiRunResult<O>> {
  const rawRequest =
    typeof request === 'object' && request !== null
      ? (request as unknown as Record<string, unknown>)
      : {};
  const capabilityId =
    typeof rawRequest.capability === 'string' ? rawRequest.capability : '';

  // 未注册能力直接抛错：这是调用方缺陷，不应静默回退。
  const capability = getCapability(capabilityId) as Capability<unknown, O>;

  // 输入先过能力自己的 schema；不合法属于调用方缺陷，也不发起网络请求。
  const parsedInput = capability.input.safeParse(rawRequest.input);
  if (!parsedInput.success) {
    throw new Error(`INVALID_CAPABILITY_INPUT:${capability.id}`);
  }
  const input = parsedInput.data;

  const fallbackFor = (
    context: AiContext,
    errorCode: string
  ): AiRunResult<O> => ({
    ok: true,
    output: finalizeOutput(
      capability.id,
      context,
      capability.fallback(context, input)
    ),
    source: 'fallback',
    errorCode
  });

  // 上下文来源：
  // - `requiresProfile === false`（如引导期 onboard.interview）只用已校验输入；
  // - 其余能力必须能按 profileId 找到档案，否则不建上下文、不联网，直接回退。
  let context: AiContext;
  if (capability.requiresProfile === false) {
    context = capability.buildStandaloneContext!(input);
  } else if (!profileId || !getProfileById(db, profileId)) {
    return fallbackFor(EMPTY_CONTEXT, 'PROFILE_NOT_FOUND');
  } else {
    context = buildContext(db, profileId, normalizeLocator(rawRequest.locator));
  }

  const fallback = (errorCode: string): AiRunResult<O> =>
    fallbackFor(context, errorCode);

  // 配置/密钥读取异常不应把调用方拖进 reject。
  let cfg: AiConfig;
  let apiKey: string | null;
  try {
    cfg = getAiConfig(db);
    apiKey = getAiApiKey(db, secrets);
  } catch {
    return fallback('AI_UNKNOWN');
  }
  if (!cfg.enabled || !apiKey) {
    // 禁用 / 无 Key 的短路路径不发起请求，也不写 ai_call_log。
    return fallback('AI_DISABLED');
  }

  const messages: ChatMessage[] = [
    { role: 'system', content: capability.systemPrompt },
    {
      role: 'user',
      content: capability.buildUserMessage(context, input)
    }
  ];
  // 仅在结构不符时追加一次修复消息；消息中出现字面量 "json" 也是 JSON
  // 模式的要求。其余失败（非法 JSON、网络、超时、HTTP）不做修复重试。
  const repairMessages: ChatMessage[] = [
    ...messages,
    {
      role: 'user',
      content:
        '上一次回复不符合约定的 JSON 结构。请只输出 json，字段与类型严格符合系统提示中的要求，不要任何解释。'
    }
  ];

  let finalErrorCode: string | null = null;

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const attemptStartedAt = Date.now();
    const meta: ChatJsonMeta = {};

    try {
      // 每次真实尝试恰好一行日志，各自记录本次耗时；不记录正文。
      const output = await chatJson<O>(
        cfg,
        apiKey,
        attempt === 0 ? messages : repairMessages,
        capability.output,
        fetchImpl,
        retryDelayMs,
        { meta }
      );
      // 先完成后处理再记成功日志：后处理抛错时本次尝试只能留下失败行，
      // 不能同时出现 ok=1 与 ok=0 两行。
      const finalized = finalizeOutput(capability.id, context, output);
      writeAiCallLog(
        db,
        capability.id,
        meta.model ?? cfg.model,
        Date.now() - attemptStartedAt,
        true,
        null
      );
      return {
        ok: true,
        output: finalized,
        source: 'ai'
      };
    } catch (error) {
      const errorCode = bareErrorCode(error);
      writeAiCallLog(
        db,
        capability.id,
        meta.model ?? cfg.model,
        Date.now() - attemptStartedAt,
        false,
        errorCode
      );
      finalErrorCode = errorCode;
      if (attempt === 0 && errorCode === 'AI_SCHEMA_MISMATCH') {
        continue;
      }
      return fallback(errorCode);
    }
  }

  // 理论上不可达：第二次尝试必然成功返回或在上面的 catch 中回退。
  return fallback(finalErrorCode ?? 'AI_UNKNOWN');
}
