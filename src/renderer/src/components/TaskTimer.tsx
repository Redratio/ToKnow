import { useEffect, useState } from 'react';

interface TimerState {
  startedAt: number | null;
  accumulatedMs: number;
  running: boolean;
}

const EMPTY: TimerState = {
  startedAt: null,
  accumulatedMs: 0,
  running: false
};

function storageKey(taskId: string): string {
  return `toknow.timer.${taskId}`;
}

function readState(taskId: string): TimerState {
  try {
    const raw = window.sessionStorage.getItem(storageKey(taskId));
    if (!raw) return EMPTY;
    const parsed = JSON.parse(raw) as Partial<TimerState>;
    const accumulatedMs =
      typeof parsed.accumulatedMs === 'number' &&
      Number.isFinite(parsed.accumulatedMs) &&
      parsed.accumulatedMs >= 0
        ? parsed.accumulatedMs
        : 0;
    const running = parsed.running === true;
    const startedAt =
      running &&
      typeof parsed.startedAt === 'number' &&
      Number.isFinite(parsed.startedAt)
        ? parsed.startedAt
        : null;
    return { startedAt, accumulatedMs, running: running && startedAt !== null };
  } catch {
    return EMPTY;
  }
}

function format(totalMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(totalMs / 1000));
  const minutes = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  return `${minutes}:${seconds}`;
}

/**
 * 纯前端计时器：刷新页面后从 sessionStorage 恢复，不写数据库。
 * 「结束」把累计秒数向上取整为分钟交给完成流程。
 */
export default function TaskTimer({
  taskId,
  onEnd
}: {
  taskId: string;
  onEnd: (minutes: number) => void;
}) {
  const [state, setState] = useState<TimerState>(() => readState(taskId));
  const [, tick] = useState(0);

  useEffect(() => {
    if (!state.running) return;
    const id = window.setInterval(() => tick((value) => value + 1), 500);
    return () => window.clearInterval(id);
  }, [state.running]);

  useEffect(() => {
    try {
      if (
        !state.running &&
        state.startedAt === null &&
        state.accumulatedMs === 0
      ) {
        window.sessionStorage.removeItem(storageKey(taskId));
      } else {
        window.sessionStorage.setItem(
          storageKey(taskId),
          JSON.stringify(state)
        );
      }
    } catch {
      // 存储不可用时计时仍应继续工作。
    }
  }, [state, taskId]);

  const now = Date.now();
  const elapsed =
    state.accumulatedMs +
    (state.running && state.startedAt !== null
      ? Math.max(0, now - state.startedAt)
      : 0);

  function start(): void {
    if (state.running) return;
    setState((current) => ({
      accumulatedMs: current.accumulatedMs,
      startedAt: Date.now(),
      running: true
    }));
  }

  function pause(): void {
    setState((current) => {
      if (!current.running || current.startedAt === null) return current;
      return {
        accumulatedMs:
          current.accumulatedMs + Math.max(0, Date.now() - current.startedAt),
        startedAt: null,
        running: false
      };
    });
  }

  function end(): void {
    const total =
      state.accumulatedMs +
      (state.running && state.startedAt !== null
        ? Math.max(0, Date.now() - state.startedAt)
        : 0);
    try {
      window.sessionStorage.removeItem(storageKey(taskId));
    } catch {
      // 忽略存储错误。
    }
    setState(EMPTY);
    onEnd(Math.ceil(total / 60_000));
  }

  return (
    <div className="task-timer">
      <span className="timer-display" aria-live="polite">
        {format(elapsed)}
      </span>
      {state.running ? (
        <button className="secondary" onClick={pause}>
          暂停
        </button>
      ) : (
        <button className="secondary" onClick={start}>
          {elapsed > 0 ? '继续' : '开始计时'}
        </button>
      )}
      <button
        disabled={elapsed === 0}
        onClick={end}
        title="结束并把用时填入实际分钟"
      >
        结束
      </button>
    </div>
  );
}
