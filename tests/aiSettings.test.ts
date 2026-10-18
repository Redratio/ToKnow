import type Database from 'better-sqlite3';
import { describe, expect, it, vi } from 'vitest';
import {
  getAiSettings,
  saveAiSettings,
  testAiConnection,
  DEFAULT_AI_CONFIG
} from '../src/main/ai/aiService';
import type { FetchLike } from '../src/main/ai/modelAdapter';
import type { SecretStore } from '../src/main/ai/secretStore';
import { makeTestDb } from './helpers/db';

function memorySecrets(): SecretStore {
  return {
    available: () => true,
    encrypt: (plain) => `enc:${Buffer.from(plain, 'utf8').toString('base64')}`,
    decrypt: (cipher) => Buffer.from(cipher.slice(4), 'base64').toString('utf8')
  };
}

const unavailableSecrets: SecretStore = {
  available: () => false,
  encrypt: () => {
    throw new Error('ENCRYPTION_UNAVAILABLE');
  },
  decrypt: () => {
    throw new Error('ENCRYPTION_UNAVAILABLE');
  }
};

function settingValue(db: Database.Database, key: string): string | null {
  const row = db
    .prepare('SELECT value_json FROM setting WHERE key = ?')
    .get(key) as { value_json: string } | undefined;
  return row?.value_json ?? null;
}

function handlerOf(fetchImpl: unknown): FetchLike {
  return fetchImpl as FetchLike;
}

describe('AI settings', () => {
  it('returns defaults when nothing has been saved', () => {
    const db = makeTestDb();
    const view = getAiSettings(db, memorySecrets());

    expect(view).toEqual({
      ...DEFAULT_AI_CONFIG,
      hasKey: false,
      keyMask: '',
      secretsAvailable: true
    });
    expect(DEFAULT_AI_CONFIG).toEqual({
      enabled: false,
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
      confirmBeforeSend: true,
      timeoutMs: 20000
    });
    db.close();
  });

  it('saves config and key separately, then reads only a mask', () => {
    const db = makeTestDb();
    const secrets = memorySecrets();
    const apiKey = 'sk-abcdefghijab12';

    const saved = saveAiSettings(db, secrets, {
      enabled: true,
      baseUrl: 'https://api.example.com/v1',
      model: 'deepseek-chat',
      confirmBeforeSend: false,
      timeoutMs: 15000,
      apiKey
    });

    expect(saved).toEqual({
      enabled: true,
      baseUrl: 'https://api.example.com/v1',
      model: 'deepseek-chat',
      confirmBeforeSend: false,
      timeoutMs: 15000,
      hasKey: true,
      keyMask: 'sk-••••ab12',
      secretsAvailable: true
    });

    const view = getAiSettings(db, secrets);
    expect(view).toEqual(saved);
    expect(view.keyMask).toBe('sk-••••ab12');

    // The plaintext key is not returned and is not written in either setting.
    expect(JSON.stringify(view)).not.toContain(apiKey);
    expect(settingValue(db, 'ai.config')).not.toContain(apiKey);
    expect(settingValue(db, 'ai.config')).not.toContain('apiKey');
    expect(settingValue(db, 'ai.keyCipher')).not.toContain(apiKey);
  });

  it('keeps the existing key when apiKey is undefined and can clear it with null', () => {
    const db = makeTestDb();
    const secrets = memorySecrets();

    saveAiSettings(db, secrets, { apiKey: 'sk-first1111' });
    saveAiSettings(db, secrets, { model: 'another-model' });
    expect(getAiSettings(db, secrets).hasKey).toBe(true);
    expect(getAiSettings(db, secrets).model).toBe('another-model');

    const cleared = saveAiSettings(db, secrets, { apiKey: null });
    expect(cleared.hasKey).toBe(false);
    expect(cleared.keyMask).toBe('');
    expect(settingValue(db, 'ai.keyCipher')).toBeNull();
    db.close();
  });

  it('never stores plaintext when encryption is unavailable', () => {
    const db = makeTestDb();

    const view = getAiSettings(db, unavailableSecrets);
    expect(view.secretsAvailable).toBe(false);
    expect(view.hasKey).toBe(false);

    // Other settings still save; only the key is refused.
    const saved = saveAiSettings(db, unavailableSecrets, {
      enabled: true,
      model: 'deepseek-chat'
    });
    expect(saved.enabled).toBe(true);
    expect(saved.hasKey).toBe(false);

    expect(() =>
      saveAiSettings(db, unavailableSecrets, { apiKey: 'sk-should-not-persist' })
    ).toThrow('SECRETS_UNAVAILABLE');
    expect(settingValue(db, 'ai.keyCipher')).toBeNull();
    db.close();
  });

  it('reports an existing ciphertext as configured even if decryption is unavailable', () => {
    const db = makeTestDb();
    saveAiSettings(db, memorySecrets(), { apiKey: 'sk-abcdefghijab12' });

    const view = getAiSettings(db, unavailableSecrets);
    expect(view.hasKey).toBe(true);
    expect(view.keyMask).toBe('••••');
    expect(view.secretsAvailable).toBe(false);
    db.close();
  });

  it('returns NO_KEY from testConnection when no key is saved', async () => {
    const db = makeTestDb();
    const fetchImpl = vi.fn();

    const result = await testAiConnection(db, memorySecrets(), handlerOf(fetchImpl), 0);
    expect(result).toEqual({ ok: false, errorCode: 'NO_KEY' });
    expect(fetchImpl).not.toHaveBeenCalled();
    db.close();
  });

  it('returns latency and model from a successful minimal test request', async () => {
    const db = makeTestDb();
    const secrets = memorySecrets();
    saveAiSettings(db, secrets, {
      model: 'deepseek-chat',
      apiKey: 'sk-test-abcdef'
    });

    const fetchImpl = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({ choices: [{ message: { content: '{"pong":true}' } }] })
    });

    const before = settingValue(db, 'ai.config');
    const result = await testAiConnection(db, secrets, handlerOf(fetchImpl), 0);

    expect(result).toMatchObject({ ok: true, model: 'deepseek-chat' });
    if (result.ok) expect(result.latencyMs).toBeGreaterThanOrEqual(0);

    const [url, init] = fetchImpl.mock.calls[0] as [
      string,
      { body: string; headers: Record<string, string> }
    ];
    expect(url).toBe('https://api.deepseek.com/v1/chat/completions');
    expect(init.headers.Authorization).toBe('Bearer sk-test-abcdef');
    const body = JSON.parse(init.body) as {
      messages: { role: string; content: string }[];
      model: string;
    };
    expect(body.messages).toEqual([{ role: 'user', content: '{"ping":true}' }]);
    expect(body.model).toBe('deepseek-chat');

    // Test connections never touch business data or settings.
    expect(settingValue(db, 'ai.config')).toBe(before);
    const logCount = db
      .prepare('SELECT COUNT(*) AS n FROM ai_call_log')
      .get() as { n: number };
    expect(logCount.n).toBe(0);
    db.close();
  });

  it('returns a bare error code from a failed test connection', async () => {
    const db = makeTestDb();
    const secrets = memorySecrets();
    const apiKey = 'sk-test-abcdef';
    saveAiSettings(db, secrets, { apiKey });

    const fetchImpl = vi.fn().mockResolvedValue({
      ok: false,
      status: 401,
      json: async () => ({ error: `invalid key ${apiKey}` })
    });

    const result = await testAiConnection(db, secrets, handlerOf(fetchImpl), 0);
    expect(result).toEqual({ ok: false, errorCode: 'AI_HTTP_401' });
    expect(JSON.stringify(result)).not.toContain(apiKey);
    db.close();
  });

  it('rejects invalid configuration without writing it', () => {
    const db = makeTestDb();
    const secrets = memorySecrets();

    expect(() =>
      saveAiSettings(db, secrets, { baseUrl: 'not a url' })
    ).toThrow('INVALID_AI_CONFIG:base_url');
    expect(() =>
      saveAiSettings(db, secrets, { timeoutMs: 1 })
    ).toThrow('INVALID_AI_CONFIG:timeout_ms');
    expect(() =>
      saveAiSettings(db, secrets, { model: '   ' })
    ).toThrow('INVALID_AI_CONFIG:model');
    expect(settingValue(db, 'ai.config')).toBeNull();
    db.close();
  });
});
