import { useState } from 'react';
import type { TaskStep } from '../../../shared/types';
import { api } from '../api';

function reasonOf(error: unknown): string {
  const raw = String(error);
  const marker = raw.lastIndexOf('Error: ');
  return marker >= 0 ? raw.slice(marker + 7) : raw;
}

export default function TaskSteps({
  steps,
  onChanged
}: {
  steps: TaskStep[];
  onChanged: () => void;
}) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ id: string; done: boolean } | null>(
    null
  );
  const [error, setError] = useState<string | null>(null);

  if (steps.length === 0) return null;

  async function toggle(stepId: string, done: boolean): Promise<void> {
    if (busyId) return;
    setBusyId(stepId);
    setError(null);
    setFailed(null);
    try {
      await api.toggleStep(stepId, done);
      onChanged();
    } catch (e) {
      setFailed({ id: stepId, done });
      setError(`步骤更新失败：${reasonOf(e)}`);
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="task-steps">
      <h4>步骤</h4>
      <ol>
        {steps.map((step) => (
          <li key={step.id} className={step.done ? 'step done' : 'step'}>
            <label className="step-row">
              <input
                type="checkbox"
                checked={step.done}
                disabled={busyId !== null}
                aria-label={`步骤：${step.text}`}
                onChange={(event) =>
                  void toggle(step.id, event.target.checked)
                }
              />
              <span className="step-text">{step.text}</span>
              <span className="muted">{step.plannedMin} 分钟</span>
            </label>
          </li>
        ))}
      </ol>
      {error && (
        <p className="form-error" role="alert">
          {error}
          {failed && (
            <button
              className="link-button"
              onClick={() => void toggle(failed.id, failed.done)}
            >
              重试
            </button>
          )}
        </p>
      )}
    </div>
  );
}
