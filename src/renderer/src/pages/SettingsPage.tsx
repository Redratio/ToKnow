import { useEffect, useState } from 'react';
import type { AppSettings } from '../../../shared/ipc';
import type { AiConfig, AiSettingsView } from '../../../shared/types';
import { api } from '../api';

type TestState =
  | { status: 'idle' }
  | { status: 'testing' }
  | { status: 'success'; latencyMs: number; model: string }
  | { status: 'failure'; errorCode: string };

const SAVE_ERROR_TEXT: Record<string, string> = {
  'INVALID_AI_CONFIG:base_url': 'Base URL 格式不正确',
  'INVALID_AI_CONFIG:model': '模型名不能为空',
  'INVALID_AI_CONFIG:timeout_ms': '超时需在 1000–120000 毫秒之间',
  'INVALID_AI_CONFIG:api_key': 'API Key 格式不正确',
  SECRETS_UNAVAILABLE: '系统不支持加密存储，密钥未保存'
};

const TEST_ERROR_TEXT: Record<string, string> = {
  NO_KEY: '尚未配置 API Key',
  SECRETS_UNAVAILABLE: '系统不支持加密存储',
  AI_TIMEOUT: '连接超时',
  AI_NETWORK: '网络连接失败',
  AI_INVALID_JSON: '模型返回的不是有效 JSON',
  AI_INVALID_RESPONSE: '模型返回格式异常',
  AI_SCHEMA_MISMATCH: '模型返回内容不符合约定',
  AI_KEY_UNAVAILABLE: '无法读取已保存的 API Key',
  AI_UNKNOWN: '测试失败'
};

function toForm(view: AiSettingsView): AiConfig {
  return {
    enabled: view.enabled,
    baseUrl: view.baseUrl,
    model: view.model,
    confirmBeforeSend: view.confirmBeforeSend,
    timeoutMs: view.timeoutMs
  };
}

/** Extracts a bare code from an IPC error without exposing a stack. */
function codeFromError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error);
  const match = /(?:^|:\s)([A-Z][A-Z0-9_]*(?::[a-z_]+)?)$/.exec(message);
  return match ? match[1] : message;
}

function describeTestError(code: string): string {
  if (TEST_ERROR_TEXT[code]) return TEST_ERROR_TEXT[code];
  const http = /^AI_HTTP_(\d{3})$/.exec(code);
  if (http) return `服务返回 HTTP ${http[1]}`;
  return code;
}

export default function SettingsPage() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const [ai, setAi] = useState<AiSettingsView | null>(null);
  const [aiForm, setAiForm] = useState<AiConfig | null>(null);
  const [aiLoadFailed, setAiLoadFailed] = useState(false);
  const [apiKey, setApiKey] = useState('');
  const [changingKey, setChangingKey] = useState(false);
  const [aiMessage, setAiMessage] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [testState, setTestState] = useState<TestState>({ status: 'idle' });

  useEffect(() => {
    api.getSettings().then(setSettings).catch(() => setLoadFailed(true));
    api
      .getAiSettings()
      .then((view) => {
        setAi(view);
        setAiForm(toForm(view));
      })
      .catch(() => setAiLoadFailed(true));
  }, []);

  async function backup(): Promise<void> {
    setBusy(true);
    setMessage('');
    try {
      const result = await api.exportBackup();
      setMessage(`已导出：${result.jsonPath}`);
    } catch (e) {
      setMessage(`导出失败：${String(e)}`);
    } finally {
      setBusy(false);
    }
  }

  function updateAi<K extends keyof AiConfig>(key: K, value: AiConfig[K]): void {
    setAiForm((prev) => (prev ? { ...prev, [key]: value } : prev));
  }

  async function saveAi(): Promise<void> {
    if (!aiForm) return;
    setAiBusy(true);
    setAiMessage('');
    try {
      const keyToSend =
        changingKey && apiKey.trim().length > 0 ? apiKey.trim() : undefined;
      const view = await api.saveAiSettings(
        keyToSend === undefined ? aiForm : { ...aiForm, apiKey: keyToSend }
      );
      setAi(view);
      setAiForm(toForm(view));
      setApiKey('');
      setChangingKey(false);
      setAiMessage('已保存');
    } catch (e) {
      const code = codeFromError(e);
      setAiMessage(`保存失败：${SAVE_ERROR_TEXT[code] ?? code}`);
    } finally {
      setAiBusy(false);
    }
  }

  async function testConnection(): Promise<void> {
    setTestState({ status: 'testing' });
    try {
      const result = await api.testAiConnection();
      if (result.ok) {
        setTestState({
          status: 'success',
          latencyMs: result.latencyMs,
          model: result.model
        });
      } else {
        setTestState({ status: 'failure', errorCode: result.errorCode });
      }
    } catch (e) {
      setTestState({ status: 'failure', errorCode: codeFromError(e) });
    }
  }

  return (
    <section className="page narrow">
      <h1>设置</h1>
      <div className="settings-stack">
        <div className="panel">
          <h2>本地数据</h2>
          <p className="muted">所有数据只保存在这台电脑，不会上传。</p>
          <dl className="kv">
            <dt>数据库</dt>
            <dd>{settings?.dbPath ?? (loadFailed ? '读取失败' : '读取中…')}</dd>
            <dt>备份目录</dt>
            <dd>{settings?.backupDir ?? (loadFailed ? '读取失败' : '读取中…')}</dd>
            <dt>版本</dt>
            <dd>{settings?.version ?? (loadFailed ? '读取失败' : '-')}</dd>
          </dl>
          <button className="primary" disabled={busy} onClick={() => void backup()}>
            {busy ? '正在导出…' : '导出备份'}
          </button>
          {message && <p className="message">{message}</p>}
        </div>

        <div className="panel">
          <h2>AI 模型</h2>
          <p className="muted">
            使用任意 OpenAI 兼容接口。API Key 仅加密保存在本机，渲染层不会持有明文。
          </p>

          {!aiForm && (
            <p className="muted">{aiLoadFailed ? '读取失败' : '读取中…'}</p>
          )}

          {aiForm && (
            <>
              <label className="inline-check">
                <input
                  type="checkbox"
                  checked={aiForm.enabled}
                  onChange={(e) => updateAi('enabled', e.target.checked)}
                />
                <span>启用 AI 功能</span>
              </label>

              <label>
                Base URL
                <input
                  value={aiForm.baseUrl}
                  onChange={(e) => updateAi('baseUrl', e.target.value)}
                  spellCheck={false}
                />
              </label>

              <label>
                模型
                <input
                  value={aiForm.model}
                  onChange={(e) => updateAi('model', e.target.value)}
                  spellCheck={false}
                />
              </label>

              <div className="ai-key-field">
                <span className="ai-key-label">API Key</span>
                {ai?.hasKey && !changingKey ? (
                  <div className="ai-key-row">
                    <span className="ai-key-mask">{ai.keyMask}</span>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => {
                        setChangingKey(true);
                        setApiKey('');
                      }}
                    >
                      更换
                    </button>
                  </div>
                ) : (
                  <input
                    type="password"
                    value={apiKey}
                    autoComplete="off"
                    placeholder={
                      ai?.secretsAvailable === false
                        ? '系统不支持加密存储'
                        : ai?.hasKey
                          ? '输入新的 API Key'
                          : '输入 API Key'
                    }
                    disabled={ai?.secretsAvailable === false}
                    onChange={(e) => setApiKey(e.target.value)}
                  />
                )}
                {ai?.secretsAvailable === false && (
                  <p className="form-error">
                    当前系统不支持加密存储，API Key 不会被保存；其他设置仍可保存。
                  </p>
                )}
              </div>

              <label className="inline-check">
                <input
                  type="checkbox"
                  checked={aiForm.confirmBeforeSend}
                  onChange={(e) =>
                    updateAi('confirmBeforeSend', e.target.checked)
                  }
                />
                <span>发送前先确认内容</span>
              </label>

              <label>
                超时（毫秒）
                <input
                  type="number"
                  min={1000}
                  max={120000}
                  step={1000}
                  value={aiForm.timeoutMs}
                  onChange={(e) => updateAi('timeoutMs', Number(e.target.value))}
                />
              </label>

              <div className="ai-actions">
                <button
                  className="primary"
                  disabled={aiBusy}
                  onClick={() => void saveAi()}
                >
                  {aiBusy ? '正在保存…' : '保存 AI 设置'}
                </button>
                <button
                  type="button"
                  className="secondary"
                  disabled={testState.status === 'testing'}
                  onClick={() => void testConnection()}
                >
                  {testState.status === 'testing' ? '正在测试…' : '测试连接'}
                </button>
              </div>

              {testState.status === 'success' && (
                <p className="message">
                  连接成功 · {testState.latencyMs} ms · {testState.model}
                </p>
              )}
              {testState.status === 'failure' && (
                <p className="form-error">
                  连接失败：{describeTestError(testState.errorCode)}
                </p>
              )}
              {aiMessage && <p className="message">{aiMessage}</p>}
              <p className="muted">测试连接使用已保存的配置，不会写入任何业务数据。</p>
            </>
          )}
        </div>
      </div>
    </section>
  );
}
