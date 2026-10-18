import type { ZodType } from 'zod';
import type { AiConfig } from '../../shared/types';

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/** Minimal response surface needed from `fetch`, so tests can inject a fake. */
export interface HttpResponseLike {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

export interface FetchInitLike {
  method: string;
  headers: Record<string, string>;
  body: string;
  signal: AbortSignal;
}

export type FetchLike = (
  url: string,
  init: FetchInitLike
) => Promise<HttpResponseLike>;

/** Response metadata that does not change the parsed output type. */
export interface ChatJsonMeta {
  model?: string;
}

export interface ChatJsonOptions {
  /** Defaults to 2048: DeepSeek recommends >= 1024 for JSON mode. */
  maxTokens?: number;
  /** Filled with the response model name when the server returns one. */
  meta?: ChatJsonMeta;
}

const DEFAULT_MAX_TOKENS = 2048;
const JSON_INSTRUCTION = 'Respond with a single valid json object.';

const defaultFetch: FetchLike = (url, init) => globalThis.fetch(url, init);

function endpointFor(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
}

function isRetryable(status: number): boolean {
  return status === 429 || status >= 500;
}

function delay(ms: number): Promise<void> {
  return ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve();
}

/**
 * DeepSeek's JSON mode rejects requests whose messages do not contain the
 * literal word "json". Append an instruction only when it is missing.
 */
function withJsonInstruction(messages: ChatMessage[]): ChatMessage[] {
  const hasJson = messages.some((message) => /\bjson\b/i.test(message.content));
  return hasJson
    ? messages
    : [...messages, { role: 'system', content: JSON_INSTRUCTION }];
}

function extractContent(payload: unknown): unknown {
  if (typeof payload !== 'object' || payload === null) return undefined;
  const choices = (payload as { choices?: unknown }).choices;
  if (!Array.isArray(choices) || choices.length === 0) return undefined;
  const first = choices[0];
  if (typeof first !== 'object' || first === null) return undefined;
  const message = (first as { message?: unknown }).message;
  if (typeof message !== 'object' || message === null) return undefined;
  return (message as { content?: unknown }).content;
}

function extractModel(payload: unknown): string | undefined {
  if (typeof payload !== 'object' || payload === null) return undefined;
  const model = (payload as { model?: unknown }).model;
  return typeof model === 'string' && model.length > 0 ? model : undefined;
}

function timeoutPromise(signal: AbortSignal): Promise<never> {
  return new Promise((_resolve, reject) => {
    if (signal.aborted) {
      reject(new Error('AI_TIMEOUT'));
      return;
    }
    signal.addEventListener('abort', () => reject(new Error('AI_TIMEOUT')), {
      once: true
    });
  });
}

interface AttemptResponse {
  ok: boolean;
  status: number;
  payload: unknown;
}

/**
 * One HTTP attempt. The abort timer stays active through `response.json()`, so
 * a server that stalls the body is bounded by `timeoutMs` too.
 */
async function requestOnce(
  url: string,
  apiKey: string,
  body: string,
  timeoutMs: number,
  fetchImpl: FetchLike
): Promise<AttemptResponse> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1, timeoutMs));
  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body,
      signal: controller.signal
    });

    if (!response.ok) {
      return { ok: false, status: response.status, payload: null };
    }

    let payload: unknown;
    try {
      payload = await Promise.race([
        response.json(),
        timeoutPromise(controller.signal)
      ]);
    } catch (error) {
      if (error instanceof Error && error.message === 'AI_TIMEOUT') throw error;
      throw new Error(controller.signal.aborted ? 'AI_TIMEOUT' : 'AI_INVALID_RESPONSE');
    }

    if (controller.signal.aborted) throw new Error('AI_TIMEOUT');
    return { ok: true, status: response.status, payload };
  } catch (error) {
    if (
      error instanceof Error &&
      (error.message === 'AI_TIMEOUT' || error.message === 'AI_INVALID_RESPONSE')
    ) {
      throw error;
    }
    // Never surface the underlying error: it may contain request details.
    // 同时识别环境抛出的 AbortError（即使 signal 尚未标记 aborted），
    // 统一映射为超时；其余网络错误一律映射为 AI_NETWORK。
    const aborted =
      controller.signal.aborted ||
      (error instanceof Error && error.name === 'AbortError');
    throw new Error(aborted ? 'AI_TIMEOUT' : 'AI_NETWORK');
  } finally {
    clearTimeout(timer);
  }
}

function parseContent<T>(
  payload: unknown,
  schema: ZodType<T>,
  options: ChatJsonOptions
): T {
  if (options.meta) {
    const model = extractModel(payload);
    if (model) options.meta.model = model;
  }

  const content = extractContent(payload);
  if (typeof content !== 'string') throw new Error('AI_INVALID_RESPONSE');

  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    throw new Error('AI_INVALID_JSON');
  }

  const result = schema.safeParse(parsed);
  if (!result.success) throw new Error('AI_SCHEMA_MISMATCH');
  return result.data;
}

/**
 * Sends one OpenAI-compatible chat completion and parses the JSON content
 * through `schema`. Retries exactly once on 429/5xx. Errors are bare codes and
 * never contain the API key or the raw response body.
 */
export async function chatJson<T>(
  cfg: AiConfig,
  apiKey: string,
  messages: ChatMessage[],
  schema: ZodType<T>,
  fetchImpl: FetchLike = defaultFetch,
  retryDelayMs = 100,
  options: ChatJsonOptions = {}
): Promise<T> {
  const url = endpointFor(cfg.baseUrl);
  const body = JSON.stringify({
    model: cfg.model,
    messages: withJsonInstruction(messages),
    temperature: 0.2,
    max_tokens: options.maxTokens ?? DEFAULT_MAX_TOKENS,
    response_format: { type: 'json_object' }
  });

  for (let attempt = 1; ; attempt += 1) {
    const response = await requestOnce(
      url,
      apiKey,
      body,
      cfg.timeoutMs,
      fetchImpl
    );

    if (response.ok) return parseContent(response.payload, schema, options);

    if (isRetryable(response.status) && attempt === 1) {
      await delay(retryDelayMs);
      continue;
    }

    throw new Error(`AI_HTTP_${response.status}`);
  }
}
