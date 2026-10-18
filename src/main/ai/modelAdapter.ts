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

async function sendOnce(
  url: string,
  apiKey: string,
  body: string,
  timeoutMs: number,
  fetchImpl: FetchLike
): Promise<HttpResponseLike> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(1, timeoutMs));
  try {
    return await fetchImpl(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body,
      signal: controller.signal
    });
  } catch {
    // Never surface the underlying error: it may contain request details.
    throw new Error(controller.signal.aborted ? 'AI_TIMEOUT' : 'AI_NETWORK');
  } finally {
    clearTimeout(timer);
  }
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

async function parseResponse<T>(
  response: HttpResponseLike,
  schema: ZodType<T>
): Promise<T> {
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new Error('AI_INVALID_RESPONSE');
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
  retryDelayMs = 100
): Promise<T> {
  const url = endpointFor(cfg.baseUrl);
  const body = JSON.stringify({
    model: cfg.model,
    messages,
    temperature: 0.2,
    response_format: { type: 'json_object' }
  });

  for (let attempt = 1; ; attempt += 1) {
    const response = await sendOnce(url, apiKey, body, cfg.timeoutMs, fetchImpl);

    if (response.ok) return parseResponse(response, schema);

    if (isRetryable(response.status) && attempt === 1) {
      await delay(retryDelayMs);
      continue;
    }

    throw new Error(`AI_HTTP_${response.status}`);
  }
}
