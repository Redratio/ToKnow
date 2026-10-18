import { useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { AiRunResult } from '../../../shared/types';
import { api } from '../api';
import { Button } from './ui/Button';

type Phase = 'idle' | 'confirming' | 'running' | 'draft' | 'saving';

const RUN_ERROR = '这次没拿到结果，可以再试或手动填写';
const SAVE_ERROR = '没有保存成功，内容还在，可以再试一次';

export function AiAction<T>({
  label,
  sends,
  run,
  children,
  onConfirm,
  onDone,
  disabled = false
}: {
  label: string;
  sends: string[];
  run: () => Promise<AiRunResult<T>>;
  children: (draft: T, setDraft: (next: T) => void) => ReactNode;
  onConfirm?: (draft: T) => Promise<void>;
  onDone?: () => void;
  disabled?: boolean;
}) {
  // 只读模式：只展示返回内容，不提供保存入口（如节点追问）。
  const readOnly = onConfirm === undefined;
  const [phase, setPhase] = useState<Phase>('idle');
  const [checking, setChecking] = useState(false);
  const [draft, setDraft] = useState<T | null>(null);
  const [source, setSource] = useState<'ai' | 'fallback' | null>(null);
  const [runFailed, setRunFailed] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [focusRequest, setFocusRequest] = useState(0);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const saveRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const previousPhaseRef = useRef<Phase>('idle');
  const focusTargetRef = useRef<'trigger' | 'save' | null>(null);
  const requestRef = useRef(0);
  const aliveRef = useRef(true);

  useEffect(() => {
    aliveRef.current = true;
    return () => {
      aliveRef.current = false;
      requestRef.current += 1;
    };
  }, []);

  useEffect(() => {
    const previous = previousPhaseRef.current;
    previousPhaseRef.current = phase;
    // 只为新出现的确认/草稿面板接管焦点；保存失败回到草稿时保留在保存按钮上。
    if (phase === 'confirming' || (phase === 'draft' && previous === 'running')) {
      panelRef.current?.focus();
    }
  }, [phase]);

  // 失败/取消后，等 React 提交完成再归还焦点（原生 disabled 会先把焦点丢到 body）。
  useEffect(() => {
    if (focusRequest === 0) return;
    const target = focusTargetRef.current;
    if (target === 'trigger' && phase === 'idle') {
      focusTargetRef.current = null;
      if (aliveRef.current) triggerRef.current?.focus();
    } else if (target === 'save' && phase === 'draft') {
      focusTargetRef.current = null;
      if (aliveRef.current) saveRef.current?.focus();
    }
  }, [focusRequest, phase]);

  function requestFocus(target: 'trigger' | 'save'): void {
    focusTargetRef.current = target;
    setFocusRequest((value) => value + 1);
  }

  useEffect(() => {
    if (phase !== 'confirming') return;
    function onKeyDown(event: KeyboardEvent): void {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setPhase('idle');
      requestFocus('trigger');
    }
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [phase]);

  function returnToIdle(): void {
    setDraft(null);
    setSource(null);
    setSaveFailed(false);
    setPhase('idle');
    requestFocus('trigger');
  }

  async function execute(): Promise<void> {
    const requestId = ++requestRef.current;
    setPhase('running');
    setRunFailed(false);
    setSaveFailed(false);
    try {
      const result = await run();
      if (!aliveRef.current || requestId !== requestRef.current) return;
      setDraft(result.output);
      setSource(result.source);
      setPhase('draft');
    } catch {
      if (!aliveRef.current || requestId !== requestRef.current) return;
      setRunFailed(true);
      setPhase('idle');
      requestFocus('trigger');
    }
  }

  async function trigger(): Promise<void> {
    if (disabled || checking || phase !== 'idle') return;
    setRunFailed(false);
    setSaveFailed(false);
    setChecking(true);

    // 设置读不到时按“需要确认”处理，避免把内容直接发出去。
    let needsConfirm = true;
    try {
      const settings = await api.getAiSettings();
      needsConfirm = settings.confirmBeforeSend !== false;
    } catch {
      needsConfirm = true;
    }
    if (!aliveRef.current) return;
    setChecking(false);

    if (needsConfirm) {
      setPhase('confirming');
    } else {
      await execute();
    }
  }

  async function save(): Promise<void> {
    const confirm = onConfirm;
    if (readOnly || draft === null || !confirm) return;
    setPhase('saving');
    setSaveFailed(false);
    try {
      await confirm(draft);
    } catch {
      if (!aliveRef.current) return;
      setSaveFailed(true);
      setPhase('draft');
      requestFocus('save');
      return;
    }

    // 保存成功后再回到 idle，onDone 的异常与保存失败完全隔离。
    if (!aliveRef.current) return;
    setDraft(null);
    setSource(null);
    setPhase('idle');
    requestFocus('trigger');
    try {
      onDone?.();
    } catch (error) {
      console.error('AiAction onDone failed', error);
    }
  }

  return (
    <div className="ai-action">
      <div className="ai-action-trigger">
        <Button
          ref={triggerRef}
          busy={checking || phase === 'running'}
          busyLabel="正在处理…"
          disabled={disabled || phase !== 'idle'}
          onClick={() => void trigger()}
        >
          {label}
        </Button>
        {phase === 'draft' && (
          <span className="ai-action-state">
            {readOnly ? '已生成回答' : '草稿待确认'}
          </span>
        )}
      </div>

      {runFailed && (
        <p className="ai-action-error" role="alert">
          {RUN_ERROR}
        </p>
      )}

      {phase === 'confirming' && (
        <div
          className="ai-confirm"
          role="group"
          aria-label="发送前确认"
          tabIndex={-1}
          ref={panelRef}
        >
          <p className="ai-confirm-title">发送前确认</p>
          <p className="ai-confirm-lead">将发送：</p>
          {sends.length > 0 ? (
            <ul className="ai-confirm-list">
              {sends.map((item, index) => (
                <li key={`${index}-${item}`}>{item}</li>
              ))}
            </ul>
          ) : (
            <p className="ai-confirm-lead">本次操作所需的上下文。</p>
          )}
          <p className="ai-action-note">只发送上面列出的内容。</p>
          <div className="ai-action-buttons">
            <Button onClick={returnToIdle}>取消</Button>
            <Button variant="primary" onClick={() => void execute()}>
              发送
            </Button>
          </div>
        </div>
      )}

      {(phase === 'draft' || phase === 'saving') &&
        draft !== null &&
        source !== null && (
        <div
          className="ai-draft-panel"
          role="group"
          aria-label={readOnly ? `${label}回答` : `${label}草稿`}
          tabIndex={-1}
          ref={panelRef}
        >
          <div className="ai-draft-head">
            <span className="ai-draft-title">{label}</span>
            <span
              className={
                source === 'fallback'
                  ? 'ai-source ai-source-fallback'
                  : 'ai-source'
              }
              role="status"
            >
              {source === 'fallback'
                ? '当前是规则结果'
                : readOnly
                  ? 'AI 回答'
                  : 'AI 草稿，确认后生效'}
            </span>
          </div>
          <div className="ai-draft-body">{children(draft, setDraft)}</div>
          {!readOnly && saveFailed && (
            <p className="ai-action-error" role="alert">
              {SAVE_ERROR}
            </p>
          )}
          <div className="ai-action-buttons">
            {readOnly ? (
              <Button onClick={returnToIdle}>关闭</Button>
            ) : (
              <>
                <Button onClick={returnToIdle} disabled={phase === 'saving'}>
                  取消
                </Button>
                <Button
                  ref={saveRef}
                  variant="primary"
                  busy={phase === 'saving'}
                  busyLabel="正在保存…"
                  onClick={() => void save()}
                >
                  确认并保存
                </Button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
