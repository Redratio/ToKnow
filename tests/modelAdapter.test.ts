import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';
import { chatJson, type FetchLike } from '../src/main/ai/modelAdapter';
import type { AiConfig } from '../src/shared/types';

const schema = z.object({ answer: z.string() });

const cfg: AiConfig = {
  baseUrl: 'https://api.test/v1',
  model: 'm',
  timeoutMs: 50,
  confirmBeforeSend: false,
  enabled: true
};

function okResponse(content: string, model = 'm') {
  return {
    ok: true,
    status: 200,
    json: async () => ({
      model,
      choices: [{ message: { content } }]
    })
  };
}

function handlerOf(fetchImpl: unknown): FetchLike {
  return fetchImpl as FetchLike;
}

describe('chatJson', () => {
  it('parses a valid JSON response and sends the expected request', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(okResponse('{"answer":"ok"}'));

    await expect(
      chatJson(
        cfg,
        'k',
        [{ role: 'user', content: 'return json' }],
        schema,
        handlerOf(fetchImpl)
      )
    ).resolves.toEqual({ answer: 'ok' });

    expect(fetchImpl).toHaveBeenCalledTimes(1);
    const [url, init] = fetchImpl.mock.calls[0] as [
      string,
      { method: string; headers: Record<string, string>; body: string; signal: AbortSignal }
    ];
    expect(url).toBe('https://api.test/v1/chat/completions');
    expect(init.method).toBe('POST');
    expect(init.headers.Authorization).toBe('Bearer k');
    expect(JSON.parse(init.body)).toEqual({
      model: 'm',
      messages: [{ role: 'user', content: 'return json' }],
      temperature: 0.2,
      max_tokens: 2048,
      response_format: { type: 'json_object' }
    });
  });

  it('injects a JSON instruction when the messages do not mention json', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(okResponse('{"answer":"ok"}'));

    await chatJson(
      cfg,
      'k',
      [{ role: 'user', content: '你好' }],
      schema,
      handlerOf(fetchImpl)
    );

    const [, init] = fetchImpl.mock.calls[0] as [string, { body: string }];
    const body = JSON.parse(init.body) as {
      messages: { role: string; content: string }[];
      max_tokens: number;
    };
    expect(body.messages).toHaveLength(2);
    expect(body.messages[1]).toMatchObject({ role: 'system' });
    expect(body.messages[1].content).toMatch(/\bjson\b/i);
    expect(body.max_tokens).toBeGreaterThanOrEqual(1024);
  });

  it('throws AI_INVALID_JSON when content is not JSON', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(okResponse('not-json'));

    await expect(
      chatJson(cfg, 'k', [{ role: 'user', content: 'hi' }], schema, handlerOf(fetchImpl))
    ).rejects.toThrow('AI_INVALID_JSON');
  });

  it('throws AI_SCHEMA_MISMATCH when JSON does not match the schema', async () => {
    const fetchImpl = vi.fn().mockResolvedValue(okResponse('{"answer":42}'));

    await expect(
      chatJson(cfg, 'k', [{ role: 'user', content: 'hi' }], schema, handlerOf(fetchImpl))
    ).rejects.toThrow('AI_SCHEMA_MISMATCH');
  });

  it('throws AI_TIMEOUT when the request aborts', async () => {
    const fetchImpl = vi.fn(
      (_url: string, init: { signal: AbortSignal }) =>
        new Promise((_resolve, reject) => {
          init.signal.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
          });
        })
    );

    await expect(
      chatJson(
        { ...cfg, timeoutMs: 10 },
        'k',
        [{ role: 'user', content: 'hi' }],
        schema,
        handlerOf(fetchImpl)
      )
    ).rejects.toThrow('AI_TIMEOUT');
  });

  it('times out while reading the response body', async () => {
    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: () =>
        new Promise((resolve) =>
          setTimeout(
            () =>
              resolve({
                choices: [{ message: { content: '{"answer":"late"}' } }]
              }),
            200
          )
        )
    });

    await expect(
      chatJson(
        { ...cfg, timeoutMs: 30 },
        'k',
        [{ role: 'user', content: 'return json' }],
        schema,
        handlerOf(fetchImpl)
      )
    ).rejects.toThrow('AI_TIMEOUT');
  });

  it('retries once on 429 then succeeds', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce({ ok: false, status: 429, json: async () => ({}) })
      .mockResolvedValueOnce(okResponse('{"answer":"ok"}'));

    await expect(
      chatJson(cfg, 'k', [{ role: 'user', content: 'hi' }], schema, handlerOf(fetchImpl), 0)
    ).resolves.toEqual({ answer: 'ok' });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('retries once on 5xx and surfaces the final status', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue({ ok: false, status: 503, json: async () => ({}) });

    await expect(
      chatJson(cfg, 'k', [{ role: 'user', content: 'hi' }], schema, handlerOf(fetchImpl), 0)
    ).rejects.toThrow('AI_HTTP_503');
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it('does not retry on a 4xx response', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValue({ ok: false, status: 401, json: async () => ({}) });

    await expect(
      chatJson(cfg, 'k', [{ role: 'user', content: 'hi' }], schema, handlerOf(fetchImpl), 0)
    ).rejects.toThrow('AI_HTTP_401');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('never puts the API key or raw body in the error message', async () => {
    const apiKey = 'sk-secret-do-not-leak';
    const bodySentinel = 'RAW_RESPONSE_SENTINEL';

    const fetchImpl = vi
      .fn()
      .mockRejectedValue(new Error(`boom ${apiKey}`));
    await expect(
      chatJson(cfg, apiKey, [], schema, handlerOf(fetchImpl))
    ).rejects.toSatisfy((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      return !message.includes(apiKey) && !message.includes(bodySentinel);
    });

    const badJson = vi.fn().mockResolvedValue(okResponse(bodySentinel));
    await expect(
      chatJson(cfg, apiKey, [], schema, handlerOf(badJson))
    ).rejects.toSatisfy((error: unknown) => {
      const message = error instanceof Error ? error.message : String(error);
      return !message.includes(apiKey) && !message.includes(bodySentinel);
    });
  });
});
