import { useEffect, useRef, useState } from 'react';
import type {
  BlockerType,
  DailyLog,
  DebriefDraft
} from '../../../shared/types';
import { api } from '../api';

const BLOCKER_LABELS: Record<BlockerType, string> = {
  concept: '概念不清',
  calculation: '计算失误',
  misread: '审题偏差',
  time: '时间不足',
  state: '状态不佳',
  none: '无明显卡点'
};

function reasonOf(error: unknown): string {
  const raw = String(error);
  const marker = raw.lastIndexOf('Error: ');
  return marker >= 0 ? raw.slice(marker + 7) : raw;
}

type Phase = 'idle' | 'confirming' | 'editing' | 'noted';

/**
 * 完成区：先完成任务，再按用户填写的复盘调用 `task.debrief`。
 * - 空复盘：只完成任务；
 * - 发送前确认开启：先列出会发送的字段，用户可以选择发送、只记本地或取消；
 * - AI 成功：展示可编辑的卡点与下一步，确认后写库；
 * - AI 不可用：把原文追加进今日笔记，并明确提示。
 */
export default function TaskDebrief({
  taskId,
  taskTitle,
  stepTexts,
  actualMin,
  performance,
  onCompleted,
  onFinished,
  onNoteAppended
}: {
  taskId: string;
  taskTitle: string;
  stepTexts: string[];
  actualMin: number;
  performance: number;
  /** 任务已成功标记完成（父组件进入“完成中”展示态）。 */
  onCompleted: () => void;
  /** 复盘流程结束，父组件恢复普通展示。 */
  onFinished: () => void;
  /** fallback 原文追加成功后，立即把最新的 daily log 回传父组件。 */
  onNoteAppended?: (log: DailyLog) => void;
}) {
  const [text, setText] = useState('');
  const [phase, setPhase] = useState<Phase>('idle');
  const [busy, setBusy] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [debrief, setDebrief] = useState<DebriefDraft | null>(null);
  const [blockerType, setBlockerType] = useState<BlockerType>('none');
  const [nextAction, setNextAction] = useState('');
  const [notedLocalOnly, setNotedLocalOnly] = useState(false);

  const aliveRef = useRef(true);
  const requestRef = useRef(0);
  const completeButtonRef = useRef<HTMLButtonElement>(null);
  const confirmPanelRef = useRef<HTMLDivElement>(null);
  const restoreFocusRef = useRef(false);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      // 卸载后到达的响应不能再更新状态。
      requestRef.current += 1;
    };
  }, []);

  useEffect(() => {
    if (phase === 'confirming') confirmPanelRef.current?.focus();
  }, [phase]);

  // 原生 disabled 会先移走焦点，等 React 提交回 idle 且不再 busy 后再归还。
  useEffect(() => {
    if (!busy && restoreFocusRef.current && phase === 'idle') {
      restoreFocusRef.current = false;
      completeButtonRef.current?.focus();
    }
  }, [phase, busy]);

  useEffect(() => {
    if (phase !== 'confirming') return;
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      cancelConfirmation();
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [phase]);

  function isCurrent(requestId: number): boolean {
    return aliveRef.current && requestId === requestRef.current;
  }

  async function runDebrief(trimmed: string): Promise<void> {
    const requestId = ++requestRef.current;
    let result: Awaited<ReturnType<typeof api.debriefTask>>;
    try {
      result = await api.debriefTask({ taskId, text: trimmed });
    } catch (e) {
      if (!isCurrent(requestId)) return;
      // 原文保留在 textarea 中，用户可直接重试。
      setError(`复盘请求失败：${reasonOf(e)}`);
      return;
    }

    if (!isCurrent(requestId)) return;

    if (result.source === 'ai') {
      setDebrief(result.output);
      setBlockerType(result.output.blockerType);
      setNextAction(result.output.nextAction ?? '');
      setPhase('editing');
      return;
    }

    try {
      const log = await api.appendNote({ text: trimmed });
      if (!isCurrent(requestId)) return;
      // 在用户点「知道了」之前就让打卡表单拿到最新 note，
      // 避免随后保存打卡时用旧值覆盖刚追加的复盘原文。
      setNotedLocalOnly(false);
      onNoteAppended?.(log);
      setPhase('noted');
    } catch (e) {
      if (!isCurrent(requestId)) return;
      setError(`原文保存失败：${reasonOf(e)}`);
    }
  }

  async function submit(): Promise<void> {
    if (busy) return;
    const trimmed = text.trim();
    setBusy(true);
    setError(null);
    try {
      if (!completed) {
        await api.completeTask({
          taskId,
          actualMin: Math.min(600, Math.max(0, actualMin)),
          performance: Math.min(5, Math.max(1, performance))
        });
        if (!aliveRef.current) return;
        setCompleted(true);
        onCompleted();
      }
      if (trimmed.length === 0) {
        onFinished();
        return;
      }

      // 设置读不到时按“需要确认”处理，避免把反思原文直接发出去。
      let needsConfirm = true;
      try {
        const settings = await api.getAiSettings();
        needsConfirm = settings.confirmBeforeSend !== false;
      } catch {
        needsConfirm = true;
      }
      if (!aliveRef.current) return;

      if (needsConfirm) {
        setPhase('confirming');
        return;
      }
      await runDebrief(trimmed);
    } catch (e) {
      if (aliveRef.current) setError(`完成失败：${reasonOf(e)}`);
    } finally {
      if (aliveRef.current) setBusy(false);
    }
  }

  async function sendConfirmed(): Promise<void> {
    if (busy) return;
    const trimmed = text.trim();
    if (trimmed.length === 0) return;
    setBusy(true);
    setError(null);
    try {
      await runDebrief(trimmed);
    } finally {
      if (aliveRef.current) setBusy(false);
    }
  }

  /** 明确选择本地保存：只追加今日笔记，绝不调用 debriefTask。 */
  async function keepLocal(): Promise<void> {
    if (busy) return;
    const trimmed = text.trim();
    if (trimmed.length === 0) return;
    const requestId = ++requestRef.current;
    setBusy(true);
    setError(null);
    try {
      const log = await api.appendNote({ text: trimmed });
      if (!isCurrent(requestId)) return;
      setNotedLocalOnly(true);
      onNoteAppended?.(log);
      setPhase('noted');
    } catch (e) {
      if (!isCurrent(requestId)) return;
      setError(`原文保存失败：${reasonOf(e)}`);
    } finally {
      if (aliveRef.current) setBusy(false);
    }
  }

  async function confirmDebrief(): Promise<void> {
    if (busy || !debrief) return;
    setBusy(true);
    setError(null);
    try {
      await api.applyDebrief({
        taskId,
        blockerType,
        nextAction: nextAction.trim().length > 0 ? nextAction.trim() : null
      });
      if (aliveRef.current) onFinished();
    } catch (e) {
      if (aliveRef.current) setError(`复盘保存失败：${reasonOf(e)}`);
    } finally {
      if (aliveRef.current) setBusy(false);
    }
  }

  function cancelConfirmation(): void {
    if (phase !== 'confirming') return;
    // 让在途请求失效，迟到的响应不能把界面推到 editing/noted。
    requestRef.current += 1;
    restoreFocusRef.current = true;
    setError(null);
    setPhase('idle');
  }

  return (
    <div className="task-complete">
      <label>
        这次卡在哪？（会发送给 AI；不想发送就留空）
        <textarea
          value={text}
          maxLength={600}
          placeholder="例如：公式会背，但计算总出错"
          disabled={phase !== 'idle'}
          onChange={(event) => setText(event.target.value)}
        />
      </label>

      {error && (
        <p className="form-error" role="alert">
          {error}
          {phase === 'idle' && (
            <button className="link-button" onClick={() => void submit()}>
              重试
            </button>
          )}
        </p>
      )}

      {phase === 'idle' && (
        <button
          ref={completeButtonRef}
          className="primary"
          disabled={busy}
          onClick={() => void submit()}
        >
          {busy ? '记录中…' : '标记完成'}
        </button>
      )}

      {phase === 'confirming' && (
        <div
          className="debrief-panel debrief-confirm"
          role="group"
          aria-label="发送前确认"
          tabIndex={-1}
          ref={confirmPanelRef}
        >
          <h4>发送前确认</h4>
          <p className="debrief-lead">将发送以下内容给已配置的 AI：</p>
          <ul className="debrief-sends">
            <li>任务标题：{taskTitle}</li>
            <li>任务步骤：{stepTexts.length ? stepTexts.join('；') : '无'}</li>
            <li>实际用时：{actualMin} 分钟</li>
            <li>本次复盘：{text.trim()}</li>
          </ul>
          <p className="debrief-hint">
            AI 只返回卡点类型和下一步建议；结果先在本地显示，不会自动写入。
          </p>
          <div className="task-actions">
            <button
              className="primary"
              disabled={busy}
              onClick={() => void sendConfirmed()}
            >
              {busy ? '发送中…' : '发送并分析'}
            </button>
            <button disabled={busy} onClick={() => void keepLocal()}>
              只记入今日笔记
            </button>
            <button disabled={busy} onClick={cancelConfirmation}>
              取消
            </button>
          </div>
        </div>
      )}

      {phase === 'editing' && debrief && (
        <div className="debrief-panel">
          <h4>完成复盘</h4>
          <label>
            卡点类型
            <select
              value={blockerType}
              onChange={(event) =>
                setBlockerType(event.target.value as BlockerType)
              }
            >
              {(Object.keys(BLOCKER_LABELS) as BlockerType[]).map((key) => (
                <option key={key} value={key}>
                  {BLOCKER_LABELS[key]}
                </option>
              ))}
            </select>
          </label>
          <label>
            下一步（可留空）
            <input
              value={nextAction}
              maxLength={120}
              placeholder="下次先做什么"
              onChange={(event) => setNextAction(event.target.value)}
            />
          </label>
          <div className="task-actions">
            <button
              className="primary"
              disabled={busy}
              onClick={() => void confirmDebrief()}
            >
              {busy ? '保存中…' : '确认复盘'}
            </button>
            <button disabled={busy} onClick={onFinished}>
              暂不记录
            </button>
          </div>
        </div>
      )}

      {phase === 'noted' && (
        <div className="debrief-noted">
          <p>
            {notedLocalOnly
              ? '原文已记入今日笔记。'
              : 'AI 暂时不可用，原文已记入今日笔记。'}
          </p>
          <button onClick={onFinished}>知道了</button>
        </div>
      )}
    </div>
  );
}
