import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import type { Bootstrap, AppSettings } from '../../../shared/ipc';
import { daysBetween, getStudyDate } from '../../../shared/date';
import type {
  AiSettingsView,
  Intensity,
  Material,
  MaterialKind,
  SubjectCode,
  TreeSubject
} from '../../../shared/types';
import {
  buildAiSettingsSavePayload,
  toAiSettingsDraft,
  type AiSettingsDraft
} from '../lib/aiSettingsForm';
import { api } from '../api';
import { Button } from '../components/ui/Button';
import { Field } from '../components/ui/Field';
import { SectionLabel } from '../components/ui/SectionLabel';
import { Skeleton } from '../components/ui/Skeleton';

type TestState =
  | { status: 'idle' }
  | { status: 'testing' }
  | { status: 'success'; latencyMs: number; model: string }
  | { status: 'failure'; errorCode: string };

const SAVE_ERROR_TEXT: Record<string, string> = {
  'INVALID_AI_CONFIG:base_url': 'Base URL 格式不正确',
  'INVALID_AI_CONFIG:insecure_url':
    '仅 localhost / 127.0.0.1 可使用 http://，其他地址请使用 https://',
  'INVALID_AI_CONFIG:model': '模型名不能为空',
  'INVALID_AI_CONFIG:timeout_ms': '超时需在 1000–120000 毫秒之间',
  'INVALID_AI_CONFIG:api_key': 'API Key 格式不正确',
  SECRETS_UNAVAILABLE: '系统不支持加密存储，密钥未保存',
  UNKNOWN: '保存失败，请稍后重试'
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
  AI_UNKNOWN: '测试失败',
  UNKNOWN: '未知错误'
};

const INTENSITY_LABEL: Record<Intensity, string> = {
  floor: '保底',
  standard: '标准',
  sprint: '冲刺',
  custom: '自定义'
};

const CAPACITY_SOURCE_LABEL = {
  intensity: '按强度推导',
  ai: 'AI 建议',
  observed: '按观察调整',
  user: '用户设定'
} as const;

const MATERIAL_KINDS: { value: MaterialKind; label: string }[] = [
  { value: 'book', label: '图书' },
  { value: 'question_bank', label: '题库' },
  { value: 'past_paper', label: '真题' },
  { value: 'notes', label: '笔记' },
  { value: 'other', label: '其他' }
];

const MATERIAL_KIND_LABEL = Object.fromEntries(
  MATERIAL_KINDS.map((kind) => [kind.value, kind.label])
) as Record<MaterialKind, string>;

/** Extracts a bare code from an IPC error without exposing a stack. */
function codeFromError(error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  const match = /(?:^|:\s)([A-Z][A-Z0-9_]*(?::[a-z_]+)?)$/.exec(message);
  return match ? match[1] : 'UNKNOWN';
}

function reasonOf(error: unknown): string {
  const raw = String(error);
  const marker = raw.lastIndexOf('Error: ');
  return marker >= 0 ? raw.slice(marker + 7) : raw;
}

function describeTestError(code: string): string {
  if (TEST_ERROR_TEXT[code]) return TEST_ERROR_TEXT[code];
  const http = /^AI_HTTP_(\d{3})$/.exec(code);
  if (http) return `服务返回 HTTP ${http[1]}`;
  return TEST_ERROR_TEXT.UNKNOWN;
}

interface MaterialEdit {
  title: string;
  kind: MaterialKind;
  edition: string;
}

export default function SettingsPage() {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [settingsFailed, setSettingsFailed] = useState(false);
  const [boot, setBoot] = useState<Bootstrap | null>(null);
  const [bootFailed, setBootFailed] = useState(false);

  const [tree, setTree] = useState<TreeSubject[] | null>(null);
  const [treeFailed, setTreeFailed] = useState(false);
  const [materials, setMaterials] = useState<Material[] | null>(null);
  const [materialsFailed, setMaterialsFailed] = useState(false);
  const [filterSubjectId, setFilterSubjectId] = useState('all');

  const [addSubjectId, setAddSubjectId] = useState('');
  const [addTitle, setAddTitle] = useState('');
  const [addKind, setAddKind] = useState<MaterialKind>('book');
  const [addEdition, setAddEdition] = useState('');
  const [adding, setAdding] = useState(false);
  const [materialMessage, setMaterialMessage] = useState('');
  const [materialError, setMaterialError] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<MaterialEdit | null>(null);
  const [savingMaterialId, setSavingMaterialId] = useState<string | null>(null);
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);

  const [ai, setAi] = useState<AiSettingsView | null>(null);
  const [aiDraft, setAiDraft] = useState<AiSettingsDraft | null>(null);
  const [aiLoadFailed, setAiLoadFailed] = useState(false);
  const [changingKey, setChangingKey] = useState(false);
  const [aiMessage, setAiMessage] = useState('');
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [testState, setTestState] = useState<TestState>({ status: 'idle' });
  const testRequestRef = useRef(0);

  const [backupMessage, setBackupMessage] = useState('');
  const [backupBusy, setBackupBusy] = useState(false);

  const loadMaterials = useCallback(async (): Promise<void> => {
    setMaterialsFailed(false);
    try {
      setMaterials(await api.listMaterials());
    } catch {
      setMaterialsFailed(true);
    }
  }, []);

  useEffect(() => {
    api.getSettings().then(setSettings).catch(() => setSettingsFailed(true));
    api.bootstrap().then(setBoot).catch(() => setBootFailed(true));
    api
      .getTree()
      .then(setTree)
      .catch(() => setTreeFailed(true));
    api
      .getAiSettings()
      .then((view) => {
        setAi(view);
        setAiDraft(toAiSettingsDraft(view));
      })
      .catch(() => setAiLoadFailed(true));
    void loadMaterials();
  }, [loadMaterials]);

  useEffect(() => {
    if (tree && tree.length > 0 && addSubjectId === '') {
      setAddSubjectId(tree[0].id);
    }
  }, [tree, addSubjectId]);

  const subjectOptions = (tree ?? []).map((subject) => ({
    id: subject.id,
    code: subject.code as SubjectCode,
    name: subject.name
  }));

  const visibleMaterials = (materials ?? []).filter(
    (material) =>
      filterSubjectId === 'all' || material.subjectId === filterSubjectId
  );

  async function addMaterial(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (adding) return;
    setMaterialMessage('');
    setMaterialError(null);
    const subject = subjectOptions.find((option) => option.id === addSubjectId);
    if (!subject) {
      setMaterialError('请选择一个科目。');
      return;
    }
    setAdding(true);
    try {
      await api.createMaterial({
        subjectCode: subject.code,
        title: addTitle,
        kind: addKind,
        edition: addEdition.trim() || undefined
      });
      setAddTitle('');
      setAddEdition('');
      await loadMaterials();
      setMaterialMessage('已添加资料');
    } catch (e) {
      // 失败时保留输入，便于直接修改后重试。
      setMaterialError(`添加失败：${reasonOf(e)}`);
    } finally {
      setAdding(false);
    }
  }

  function startEdit(material: Material): void {
    setEditingId(material.id);
    setEditDraft({
      title: material.title,
      kind: material.kind,
      edition: material.edition ?? ''
    });
    setConfirmRemoveId(null);
  }

  async function saveEdit(material: Material): Promise<void> {
    if (!editDraft || savingMaterialId !== null) return;
    setMaterialMessage('');
    setMaterialError(null);
    setSavingMaterialId(material.id);
    try {
      await api.updateMaterial(material.id, {
        title: editDraft.title,
        kind: editDraft.kind,
        edition: editDraft.edition.trim() || null
      });
      setEditingId(null);
      setEditDraft(null);
      await loadMaterials();
      setMaterialMessage('已保存资料');
    } catch (e) {
      // 保留编辑中的值，用户可以直接重试。
      setMaterialError(`保存失败：${reasonOf(e)}`);
    } finally {
      setSavingMaterialId(null);
    }
  }

  async function removeMaterial(material: Material): Promise<void> {
    if (savingMaterialId !== null) return;
    if (confirmRemoveId !== material.id) {
      setConfirmRemoveId(material.id);
      return;
    }
    setMaterialMessage('');
    setMaterialError(null);
    setSavingMaterialId(material.id);
    try {
      await api.updateMaterial(material.id, { active: false });
      setConfirmRemoveId(null);
      if (editingId === material.id) {
        setEditingId(null);
        setEditDraft(null);
      }
      await loadMaterials();
      setMaterialMessage('已移除资料');
    } catch (e) {
      setMaterialError(`移除失败：${reasonOf(e)}`);
    } finally {
      setSavingMaterialId(null);
    }
  }

  async function backup(): Promise<void> {
    setBackupBusy(true);
    setBackupMessage('');
    try {
      const result = await api.exportBackup();
      setBackupMessage(`已导出：${result.jsonPath}`);
    } catch (e) {
      setBackupMessage(`导出失败：${String(e)}`);
    } finally {
      setBackupBusy(false);
    }
  }

  function updateAi<K extends keyof AiSettingsDraft>(
    key: K,
    value: AiSettingsDraft[K]
  ): void {
    // 配置一改，旧连接测试结果和保存错误都不再代表当前配置。
    testRequestRef.current += 1;
    setTestState({ status: 'idle' });
    setAiError(null);
    setAiDraft((prev) => (prev ? { ...prev, [key]: value } : prev));
  }

  async function persistAi(clearKeyRequested = false): Promise<void> {
    if (!aiDraft) return;
    setAiBusy(true);
    setAiMessage('');
    setAiError(null);
    // 保存会让在途测试与旧结果失效。
    testRequestRef.current += 1;
    setTestState({ status: 'idle' });
    try {
      const payload = buildAiSettingsSavePayload(
        { ...aiDraft, clearKeyRequested },
        ai
      );
      const view = await api.saveAiSettings(payload);
      setAi(view);
      setAiDraft(toAiSettingsDraft(view));
      setChangingKey(false);
      setAiMessage(clearKeyRequested ? '已清除 API Key' : '已保存');
    } catch (e) {
      const code = codeFromError(e);
      setAiError(
        `保存失败：${SAVE_ERROR_TEXT[code] ?? SAVE_ERROR_TEXT.UNKNOWN}`
      );
    } finally {
      setAiBusy(false);
    }
  }

  async function testConnection(): Promise<void> {
    const requestId = ++testRequestRef.current;
    setTestState({ status: 'testing' });
    try {
      const result = await api.testAiConnection();
      if (requestId !== testRequestRef.current) return;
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
      if (requestId !== testRequestRef.current) return;
      setTestState({ status: 'failure', errorCode: codeFromError(e) });
    }
  }

  const profile = boot?.profile ?? null;
  const today = getStudyDate(new Date());
  const daysLeft = profile ? daysBetween(today, profile.examDate) : 0;

  return (
    <section className="page settings-page">
      <div className="page-head">
        <div>
          <h1>设置</h1>
          <p className="muted">档案、资料、AI 与备份都在本机完成，不上传。</p>
        </div>
      </div>

      <section className="settings-section">
        <SectionLabel index="01">档案</SectionLabel>
        {bootFailed && (
          <p className="form-error" role="alert">
            档案读取失败。
          </p>
        )}
        {!boot && !bootFailed && <Skeleton lines={4} height={18} />}
        {profile && (
          <dl className="kv">
            <dt>姓名</dt>
            <dd>{profile.name}</dd>
            <dt>考试日期</dt>
            <dd>{profile.examDate}</dd>
            <dt>剩余天数</dt>
            <dd>{daysLeft} 天</dd>
            <dt>强度</dt>
            <dd>{INTENSITY_LABEL[profile.intensity]}</dd>
            <dt>每日容量</dt>
            <dd>{profile.dailyCapacityMin} 分钟</dd>
            <dt>每周目标</dt>
            <dd>{profile.weeklyTargetDays} 天</dd>
            <dt>容量来源</dt>
            <dd>
              {CAPACITY_SOURCE_LABEL[profile.capacitySource]} · 置信度{' '}
              {Math.round(profile.capacityConfidence * 100)}%
            </dd>
          </dl>
        )}
      </section>

      <section className="settings-section">
        <SectionLabel index="02">资料库</SectionLabel>
        <p className="muted">只列出启用中的资料。移除后不再出现在任务选择里。</p>

        <div className="material-toolbar">
          <label className="inline-select">
            科目筛选
            <select
              value={filterSubjectId}
              onChange={(event) => setFilterSubjectId(event.target.value)}
            >
              <option value="all">全部</option>
              {subjectOptions.map((subject) => (
                <option key={subject.id} value={subject.id}>
                  {subject.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        {treeFailed && (
          <p className="form-error" role="alert">
            科目读取失败，暂时无法按科目筛选或新增资料。
          </p>
        )}

        {materialsFailed ? (
          <div className="settings-inline-error" role="alert">
            <span>资料读取失败。</span>
            <Button onClick={() => void loadMaterials()}>重试</Button>
          </div>
        ) : !materials ? (
          <Skeleton lines={4} height={22} />
        ) : visibleMaterials.length === 0 ? (
          <p className="muted">
            {materials.length === 0
              ? '还没有资料。'
              : '这个科目下还没有资料。'}
          </p>
        ) : (
          <ul className="material-list">
            {visibleMaterials.map((material) => {
              const editing = editingId === material.id && editDraft !== null;
              const busy = savingMaterialId === material.id;
              return (
                <li className="material-item" key={material.id}>
                  {editing && editDraft ? (
                    <div className="material-edit">
                      <Field label="标题">
                        <input
                          value={editDraft.title}
                          maxLength={120}
                          onChange={(event) =>
                            setEditDraft({
                              ...editDraft,
                              title: event.target.value
                            })
                          }
                        />
                      </Field>
                      <Field label="类型">
                        <select
                          value={editDraft.kind}
                          onChange={(event) =>
                            setEditDraft({
                              ...editDraft,
                              kind: event.target.value as MaterialKind
                            })
                          }
                        >
                          {MATERIAL_KINDS.map((kind) => (
                            <option key={kind.value} value={kind.value}>
                              {kind.label}
                            </option>
                          ))}
                        </select>
                      </Field>
                      <Field label="版本">
                        <input
                          value={editDraft.edition}
                          maxLength={80}
                          onChange={(event) =>
                            setEditDraft({
                              ...editDraft,
                              edition: event.target.value
                            })
                          }
                        />
                      </Field>
                      <div className="material-actions">
                        <Button
                          variant="primary"
                          busy={busy}
                          busyLabel="保存中…"
                          onClick={() => void saveEdit(material)}
                        >
                          保存
                        </Button>
                        <Button
                          disabled={busy}
                          onClick={() => {
                            setEditingId(null);
                            setEditDraft(null);
                          }}
                        >
                          取消
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <>
                      <div className="material-main">
                        <span className="material-title">{material.title}</span>
                        <span className="material-meta">
                          {MATERIAL_KIND_LABEL[material.kind]}
                          {material.edition ? ` · ${material.edition}` : ''}
                        </span>
                      </div>
                      <div className="material-actions">
                        <button
                          type="button"
                          className="link-button"
                          disabled={busy}
                          onClick={() => startEdit(material)}
                        >
                          编辑
                        </button>
                        {confirmRemoveId === material.id ? (
                          <>
                            <button
                              type="button"
                              className="link-button danger-link"
                              disabled={busy}
                              onClick={() => void removeMaterial(material)}
                            >
                              确认移除
                            </button>
                            <button
                              type="button"
                              className="link-button"
                              onClick={() => setConfirmRemoveId(null)}
                            >
                              取消
                            </button>
                          </>
                        ) : (
                          <button
                            type="button"
                            className="link-button"
                            disabled={busy}
                            onClick={() => void removeMaterial(material)}
                          >
                            移除
                          </button>
                        )}
                      </div>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
        )}

        <form className="material-add" onSubmit={(event) => void addMaterial(event)}>
          <Field label="科目">
            <select
              value={addSubjectId}
              disabled={treeFailed || subjectOptions.length === 0}
              onChange={(event) => setAddSubjectId(event.target.value)}
            >
              {subjectOptions.length === 0 && <option value="">无可用科目</option>}
              {subjectOptions.map((subject) => (
                <option key={subject.id} value={subject.id}>
                  {subject.name}
                </option>
              ))}
            </select>
          </Field>
          <Field label="标题">
            <input
              value={addTitle}
              maxLength={120}
              required
              placeholder="如：电路理论·基础篇"
              onChange={(event) => setAddTitle(event.target.value)}
            />
          </Field>
          <Field label="类型">
            <select
              value={addKind}
              onChange={(event) =>
                setAddKind(event.target.value as MaterialKind)
              }
            >
              {MATERIAL_KINDS.map((kind) => (
                <option key={kind.value} value={kind.value}>
                  {kind.label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="版本（可选）">
            <input
              value={addEdition}
              maxLength={80}
              placeholder="如：第二版"
              onChange={(event) => setAddEdition(event.target.value)}
            />
          </Field>
          <div className="material-add-action">
            <Button
              type="submit"
              variant="primary"
              busy={adding}
              busyLabel="添加中…"
              disabled={treeFailed || subjectOptions.length === 0}
            >
              添加资料
            </Button>
          </div>
        </form>

        {materialError && (
          <p className="form-error" role="alert">
            {materialError}
          </p>
        )}
        {materialMessage && <p className="message">{materialMessage}</p>}
      </section>

      <section className="settings-section">
        <SectionLabel index="03">AI 模型</SectionLabel>
        <p className="muted">
          使用任意 OpenAI 兼容接口。API Key 仅加密保存在本机；已保存的 Key 不会以明文返回；新输入的 Key 只在本次编辑中临时保留。
        </p>

        {!aiDraft && (
          <p className="muted">{aiLoadFailed ? '读取失败' : '读取中…'}</p>
        )}

        {aiDraft && (
          <div className="settings-form">
            <label className="inline-check">
              <input
                type="checkbox"
                checked={aiDraft.enabled}
                onChange={(e) => updateAi('enabled', e.target.checked)}
              />
              <span>启用 AI 功能</span>
            </label>

            <label>
              Base URL
              <input
                value={aiDraft.baseUrl}
                onChange={(e) => updateAi('baseUrl', e.target.value)}
                spellCheck={false}
              />
            </label>

            <label>
              模型
              <input
                value={aiDraft.model}
                onChange={(e) => updateAi('model', e.target.value)}
                spellCheck={false}
              />
            </label>

            <div className="ai-key-field">
              {ai?.hasKey && !changingKey ? (
                <>
                  <span className="ai-key-label">API Key</span>
                  <div className="ai-key-row">
                    <span className="ai-key-mask">{ai.keyMask}</span>
                    <button
                      type="button"
                      className="secondary"
                      onClick={() => {
                        setChangingKey(true);
                        updateAi('apiKey', '');
                      }}
                    >
                      更换
                    </button>
                    <button
                      type="button"
                      className="secondary"
                      disabled={aiBusy}
                      onClick={() => void persistAi(true)}
                    >
                      清除 Key
                    </button>
                  </div>
                </>
              ) : (
                <>
                  <label className="ai-key-label" htmlFor="ai-key">
                    API Key
                  </label>
                  <input
                    id="ai-key"
                    type="password"
                    value={aiDraft.apiKey}
                    autoComplete="off"
                    aria-describedby={
                      ai?.secretsAvailable === false
                        ? 'ai-key-warning'
                        : undefined
                    }
                    placeholder={
                      ai?.secretsAvailable === false
                        ? '系统不支持加密存储'
                        : ai?.hasKey
                          ? '输入新的 API Key'
                          : '输入 API Key'
                    }
                    disabled={ai?.secretsAvailable === false}
                    onChange={(e) => updateAi('apiKey', e.target.value)}
                  />
                </>
              )}
              {ai?.secretsAvailable === false && (
                <p className="form-error" id="ai-key-warning">
                  当前系统不支持加密存储，API Key 不会被保存；其他设置仍可保存。
                </p>
              )}
            </div>

            <label className="inline-check">
              <input
                type="checkbox"
                checked={aiDraft.confirmBeforeSend}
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
                value={aiDraft.timeoutMs}
                onChange={(e) => updateAi('timeoutMs', Number(e.target.value))}
              />
            </label>

            <div className="ai-actions">
              <button
                className="primary"
                disabled={aiBusy}
                onClick={() => void persistAi()}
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
              <p className="form-error" role="alert">
                连接失败：{describeTestError(testState.errorCode)}
              </p>
            )}
            {aiError && (
              <p className="form-error" role="alert">
                {aiError}
              </p>
            )}
            {aiMessage && <p className="message">{aiMessage}</p>}
            <p className="muted">测试连接使用已保存的配置，不会写入任何业务数据。</p>
          </div>
        )}
      </section>

      <section className="settings-section">
        <SectionLabel index="04">备份</SectionLabel>
        <p className="muted">
          备份目录：{settings?.backupDir ?? (settingsFailed ? '读取失败' : '读取中…')}
        </p>
        <div className="settings-inline-action">
          <Button busy={backupBusy} busyLabel="正在导出…" onClick={() => void backup()}>
            导出备份
          </Button>
          {backupMessage && <p className="message">{backupMessage}</p>}
        </div>
      </section>

      <section className="settings-section">
        <SectionLabel index="05">关于</SectionLabel>
        <dl className="kv">
          <dt>版本</dt>
          <dd>{settings?.version ?? (settingsFailed ? '读取失败' : '-')}</dd>
          <dt>数据库</dt>
          <dd>{settings?.dbPath ?? (settingsFailed ? '读取失败' : '读取中…')}</dd>
          <dt>备份目录</dt>
          <dd>
            {settings?.backupDir ?? (settingsFailed ? '读取失败' : '读取中…')}
          </dd>
        </dl>
        <p className="muted settings-privacy">
          本地优先：所有数据只保存在这台电脑，不会上传；日记与笔记原文不会发送给
          AI；备份只写到本机目录。API Key 加密保存，不会显示或导出。
        </p>
      </section>
    </section>
  );
}
