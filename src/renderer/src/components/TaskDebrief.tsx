import { useState } from 'react';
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

type Phase = 'idle' | 'editing' | 'noted';

/**
 * 完成区：先完成任务，再按用户填写的复盘调用 `task.debrief`。
 * - 空复盘：只完成任务；
 * - AI 成功：展示可编辑的卡点与下一步，确认后写库；
 * - AI 不可用：把原文追加进今日笔记，并明确提示。
 */
export default function TaskDebrief({
  taskId,
  actualMin,
  performance,
  onCompleted,
  onFinished,
  onNoteAppended
}: {
  taskId: string;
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

  async function runDebrief(trimmed: string): Promise<void> {
    let result: Awaited<ReturnType<typeof api.debriefTask>>;
    try {
      result = await api.debriefTask({ taskId, text: trimmed });
    } catch (e) {
      // 原文保留在 textarea 中，用户可直接重试。
      setError(`复盘请求失败：${reasonOf(e)}`);
      return;
    }

    if (result.source === 'ai') {
      setDebrief(result.output);
      setBlockerType(result.output.blockerType);
      setNextAction(result.output.nextAction ?? '');
      setPhase('editing');
      return;
    }

    try {
      const log = await api.appendNote({ text: trimmed });
      // 在用户点「知道了」之前就让打卡表单拿到最新 note，
      // 避免随后保存打卡时用旧值覆盖刚追加的复盘原文。
      onNoteAppended?.(log);
      setPhase('noted');
    } catch (e) {
      setError(`原文保存失败：${reasonOf(e)}`);
    }
  }

  async function submit(): Promise<void> {
    if (busy) return;
    setBusy(true);
    setError(null);
    const trimmed = text.trim();
    try {
      if (!completed) {
        await api.completeTask({
          taskId,
          actualMin: Math.min(600, Math.max(0, actualMin)),
          performance: Math.min(5, Math.max(1, performance))
        });
        setCompleted(true);
        onCompleted();
      }
      if (trimmed.length === 0) {
        onFinished();
        return;
      }
      await runDebrief(trimmed);
    } catch (e) {
      setError(`完成失败：${reasonOf(e)}`);
    } finally {
      setBusy(false);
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
      onFinished();
    } catch (e) {
      setError(`复盘保存失败：${reasonOf(e)}`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="task-complete">
      <label>
        这次卡在哪？（可留空）
        <textarea
          value={text}
          maxLength={600}
          placeholder="例如：公式会背，但计算总出错"
          disabled={phase !== 'idle'}
          onChange={(event) => setText(event.target.value)}
        />
      </label>

      {error && (
        <p className="form-error">
          {error}
          {phase === 'idle' && (
            <button className="link-button" onClick={() => void submit()}>
              重试
            </button>
          )}
        </p>
      )}

      {phase === 'idle' && (
        <button className="primary" disabled={busy} onClick={() => void submit()}>
          {busy ? '记录中…' : '标记完成'}
        </button>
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
          <p>AI 暂时不可用，原文已记入今日笔记。</p>
          <button onClick={onFinished}>知道了</button>
        </div>
      )}
    </div>
  );
}
