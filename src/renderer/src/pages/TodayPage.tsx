import { useEffect, useState } from 'react';
import { hasCheckin } from '../../../shared/dailyLog';
import type {
  ConcretizeDraft,
  DailyLog,
  Task,
  TaskDraft,
  TodayView
} from '../../../shared/types';
import { api } from '../api';
import TaskDebrief from '../components/TaskDebrief';
import TaskSteps from '../components/TaskSteps';
import TaskTimer from '../components/TaskTimer';

function reasonOf(error: unknown): string {
  const raw = String(error);
  const marker = raw.lastIndexOf('Error: ');
  return marker >= 0 ? raw.slice(marker + 7) : raw;
}

function parseSleep(raw: string): number | null | undefined {
  if (raw.trim() === '') return null;
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0 || value > 24) return undefined;
  return value;
}

function clampNumber(raw: string, min: number, max: number): number {
  const value = Number(raw);
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function DraftPanel({
  draft,
  source,
  materialNames,
  busy,
  onDraft,
  onCancel,
  onConfirm
}: {
  draft: ConcretizeDraft;
  source: 'ai' | 'fallback';
  materialNames: Record<string, string>;
  busy: boolean;
  onDraft: (next: ConcretizeDraft) => void;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  function updateStep(
    index: number,
    patch: Partial<{ text: string; plannedMin: number }>
  ): void {
    onDraft({
      ...draft,
      steps: draft.steps.map((step, current) =>
        current === index ? { ...step, ...patch } : step
      )
    });
  }

  const materialName = draft.materialId
    ? materialNames[draft.materialId]
    : null;

  return (
    <div className="draft-panel">
      <div className="draft-head">
        <strong>{source === 'ai' ? 'AI 草稿 · 请确认' : '规则草稿'}</strong>
        <span className="muted">
          {materialName
            ? `材料：${materialName}`
            : draft.suggestedMaterial
              ? `建议新增材料：${draft.suggestedMaterial.title}`
              : '未绑定材料'}
        </span>
      </div>

      <label>
        标题
        <input
          value={draft.title}
          maxLength={60}
          onChange={(event) =>
            onDraft({ ...draft, title: event.target.value })
          }
        />
      </label>

      <div className="draft-row">
        <label>
          材料引用
          <input
            value={draft.materialRef}
            maxLength={60}
            placeholder="如第 3 章 12–20 题"
            onChange={(event) =>
              onDraft({ ...draft, materialRef: event.target.value })
            }
          />
        </label>
        <label>
          计划分钟（10–180）
          <input
            type="number"
            min={10}
            max={180}
            value={draft.plannedMin}
            onChange={(event) =>
              onDraft({
                ...draft,
                plannedMin: clampNumber(event.target.value, 10, 180)
              })
            }
          />
        </label>
      </div>

      <div className="draft-steps">
        <span className="muted">步骤（1–6 步）</span>
        {draft.steps.map((step, index) => (
          <div className="draft-step" key={index}>
            <span className="draft-step-index">{index + 1}</span>
            <input
              value={step.text}
              maxLength={60}
              aria-label={`步骤 ${index + 1} 文本`}
              onChange={(event) =>
                updateStep(index, { text: event.target.value })
              }
            />
            <input
              type="number"
              min={1}
              max={120}
              className="draft-step-min"
              aria-label={`步骤 ${index + 1} 分钟`}
              value={step.plannedMin}
              onChange={(event) =>
                updateStep(index, {
                  plannedMin: clampNumber(event.target.value, 1, 120)
                })
              }
            />
            {draft.steps.length > 1 && (
              <button
                className="link-button"
                aria-label={`删除步骤 ${index + 1}`}
                onClick={() =>
                  onDraft({
                    ...draft,
                    steps: draft.steps.filter(
                      (_, current) => current !== index
                    )
                  })
                }
              >
                删除
              </button>
            )}
          </div>
        ))}
        {draft.steps.length < 6 && (
          <button
            className="secondary"
            onClick={() =>
              onDraft({
                ...draft,
                steps: [...draft.steps, { text: '', plannedMin: 10 }]
              })
            }
          >
            添加步骤
          </button>
        )}
      </div>

      <label>
        完成标准
        <input
          value={draft.doneCriteria}
          maxLength={80}
          onChange={(event) =>
            onDraft({ ...draft, doneCriteria: event.target.value })
          }
        />
      </label>

      <div className="task-actions">
        <button className="primary" disabled={busy} onClick={onConfirm}>
          {busy ? '写入中…' : '确认草稿'}
        </button>
        <button disabled={busy} onClick={onCancel}>
          取消
        </button>
      </div>
    </div>
  );
}

function TaskCard({
  task,
  mainline,
  materialNames,
  onChanged,
  onNoteAppended
}: {
  task: Task;
  mainline: boolean;
  materialNames: Record<string, string>;
  onChanged: () => void;
  onNoteAppended: (log: DailyLog) => void;
}) {
  const [minutes, setMinutes] = useState(task.plannedMin);
  const [performance, setPerformance] = useState(3);
  const [justCompleted, setJustCompleted] = useState(false);

  const [draft, setDraft] = useState<ConcretizeDraft | null>(null);
  const [draftSource, setDraftSource] = useState<'ai' | 'fallback'>('fallback');
  const [draftBusy, setDraftBusy] = useState(false);
  const [draftError, setDraftError] = useState<string | null>(null);

  const materialName = task.materialId
    ? materialNames[task.materialId]
    : null;

  async function concretize(): Promise<void> {
    if (draftBusy) return;
    setDraftBusy(true);
    setDraftError(null);
    try {
      const result = await api.concretizeTask(task.id);
      setDraft({
        ...result.output,
        steps: result.output.steps.map((step) => ({ ...step }))
      });
      setDraftSource(result.source === 'ai' ? 'ai' : 'fallback');
    } catch (e) {
      setDraftError(`生成草稿失败：${reasonOf(e)}`);
    } finally {
      setDraftBusy(false);
    }
  }

  async function confirmDraft(): Promise<void> {
    if (!draft || draftBusy) return;
    setDraftBusy(true);
    setDraftError(null);
    const input: TaskDraft = {
      title: draft.title,
      materialId: draft.materialId,
      materialRef: draft.materialRef,
      plannedMin: draft.plannedMin,
      steps: draft.steps,
      doneCriteria: draft.doneCriteria,
      specificity: 'concrete'
    };
    try {
      await api.confirmTaskDraft({ taskId: task.id, draft: input });
      setDraft(null);
      onChanged();
    } catch (e) {
      setDraftError(`确认草稿失败：${reasonOf(e)}`);
    } finally {
      setDraftBusy(false);
    }
  }

  return (
    <article className={mainline ? 'task-card mainline' : 'task-card'}>
      <div className="task-head">
        <span className={`tag ${mainline ? 'tag-main' : ''}`}>
          {mainline ? '主线' : '配套'}
        </span>
        <h3>{task.title}</h3>
        <span className="muted">{task.plannedMin} 分钟</span>
        {task.specificity === 'coarse' && task.status !== 'done' && (
          <button className="secondary" disabled={draftBusy} onClick={() => void concretize()}>
            {draftBusy && !draft ? '生成中…' : '细化这条'}
          </button>
        )}
      </div>

      {(task.materialRef || materialName) && (
        <p className="task-material">
          {materialName ?? '材料'}
          {task.materialRef ? ` · ${task.materialRef}` : ''}
        </p>
      )}

      {task.doneCriteria && (
        <p className="task-criteria">完成标准：{task.doneCriteria}</p>
      )}

      {draftError && <p className="form-error">{draftError}</p>}

      {draft && (
        <DraftPanel
          draft={draft}
          source={draftSource}
          materialNames={materialNames}
          busy={draftBusy}
          onDraft={setDraft}
          onCancel={() => setDraft(null)}
          onConfirm={() => void confirmDraft()}
        />
      )}

      {task.status === 'done' && !justCompleted ? (
        <p className="done-note">已完成 · 实际 {task.actualMin} 分钟</p>
      ) : (
        <>
          <TaskSteps
            steps={task.steps ?? []}
            onChanged={onChanged}
          />
          <TaskTimer
            taskId={task.id}
            onEnd={(timerMinutes) => setMinutes(timerMinutes)}
          />
          <div className="task-actions">
            <label>
              实际分钟
              <input
                type="number"
                min={0}
                max={600}
                value={minutes}
                onChange={(e) =>
                  setMinutes(clampNumber(e.target.value, 0, 600))
                }
              />
            </label>
            <label>
              完成质量（1–5）
              <input
                type="number"
                min={1}
                max={5}
                value={performance}
                onChange={(e) =>
                  setPerformance(clampNumber(e.target.value, 1, 5))
                }
              />
            </label>
          </div>
          <TaskDebrief
            taskId={task.id}
            actualMin={minutes}
            performance={performance}
            onNoteAppended={onNoteAppended}
            onCompleted={() => {
              setJustCompleted(true);
              onChanged();
            }}
            onFinished={() => {
              setJustCompleted(false);
              onChanged();
            }}
          />
        </>
      )}
    </article>
  );
}

export default function TodayPage() {
  const [view, setView] = useState<TodayView | null>(null);
  const [materialNames, setMaterialNames] = useState<Record<string, string>>(
    {}
  );
  const [error, setError] = useState<string | null>(null);
  const [sleep, setSleep] = useState('');
  const [energy, setEnergy] = useState(3);
  const [mood, setMood] = useState(3);
  const [focus, setFocus] = useState(3);
  const [note, setNote] = useState('');
  const [checkinBusy, setCheckinBusy] = useState(false);
  const [checkinError, setCheckinError] = useState<string | null>(null);

  function load(): void {
    api
      .getToday()
      .then((next) => {
        setView(next);
        if (next.dailyLog) {
          setSleep(next.dailyLog.sleepHours?.toString() ?? '');
          setEnergy(next.dailyLog.energy ?? 3);
          setMood(next.dailyLog.mood ?? 3);
          setFocus(next.dailyLog.focusSelf ?? 3);
          setNote(next.dailyLog.note ?? '');
        }
      })
      .catch((e: unknown) => setError(String(e)));
  }

  useEffect(load, []);

  // 材料名只加载一次；用于把任务上的 materialId 显示成可读名称。
  useEffect(() => {
    api
      .listMaterials({ includeInactive: true })
      .then((materials) => {
        setMaterialNames(
          Object.fromEntries(
            materials.map((material) => [material.id, material.title])
          )
        );
      })
      .catch(() => {
        // 材料名只是展示信息，读取失败不影响任务卡片。
      });
  }, []);

  async function checkIn(): Promise<void> {
    if (!view || checkinBusy) return;
    const sleepHours = parseSleep(sleep);
    if (sleepHours === undefined) {
      setCheckinError('打卡失败：睡眠小时需在 0–24 之间');
      return;
    }
    setCheckinBusy(true);
    setCheckinError(null);
    try {
      await api.checkIn({
        date: view.date,
        sleepHours,
        energy,
        mood,
        focusSelf: focus,
        note: note.trim() === '' ? null : note.trim()
      });
      load();
    } catch (e) {
      setCheckinError(`打卡失败：${reasonOf(e)}`);
    } finally {
      setCheckinBusy(false);
    }
  }

  if (error) return <div className="center-note">读取今日计划失败：{error}</div>;
  if (!view) return <div className="center-note">正在读取今日计划…</div>;

  return (
    <section className="page">
      <div className="page-head">
        <div>
          <h1>今天只做这一条主线</h1>
          <p className="muted">
            距考试 {view.daysLeft} 天 · 已完成 {view.completedCount}/{view.totalCount}
          </p>
        </div>
      </div>

      {view.plan.mainline ? (
        <TaskCard
          task={view.plan.mainline}
          mainline
          materialNames={materialNames}
          onChanged={load}
          onNoteAppended={(log) => setNote(log.note ?? '')}
        />
      ) : view.plan.supporting.length === 0 ? (
        <div className="empty">今天的计划已清空。休息，或做一次自由复习。</div>
      ) : null}

      {view.plan.supporting.length > 0 && (
        <div className="supporting">
          <h2>配套</h2>
          {view.plan.supporting.map((task) => (
            <TaskCard
              key={task.id}
              task={task}
              mainline={false}
              materialNames={materialNames}
              onChanged={load}
              onNoteAppended={(log) => setNote(log.note ?? '')}
            />
          ))}
        </div>
      )}

      <section className="checkin">
        <h2>今日打卡</h2>
        <div className="checkin-grid">
          <label>
            睡眠（小时）
            <input
              type="number"
              min={0}
              max={24}
              step={0.5}
              value={sleep}
              onChange={(e) => setSleep(e.target.value)}
            />
          </label>
          <label>
            精力
            <input
              type="range"
              min={1}
              max={5}
              value={energy}
              onChange={(e) => setEnergy(Number(e.target.value))}
            />
            <span>{energy}</span>
          </label>
          <label>
            心情
            <input
              type="range"
              min={1}
              max={5}
              value={mood}
              onChange={(e) => setMood(Number(e.target.value))}
            />
            <span>{mood}</span>
          </label>
          <label>
            专注
            <input
              type="range"
              min={1}
              max={5}
              value={focus}
              onChange={(e) => setFocus(Number(e.target.value))}
            />
            <span>{focus}</span>
          </label>
        </div>
        <label>
          一句话记录（可选，只给你自己看）
          <textarea value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        {checkinError && <p className="form-error">{checkinError}</p>}
        <button
          className="secondary"
          disabled={checkinBusy}
          onClick={() => void checkIn()}
        >
          {checkinBusy
            ? '保存中…'
            : hasCheckin(view.dailyLog)
              ? '更新打卡'
              : '保存打卡'}
        </button>
      </section>
    </section>
  );
}
