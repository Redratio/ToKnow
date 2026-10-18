import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent
} from 'react';
import { hasCheckin } from '../../../shared/dailyLog';
import type {
  CalibrationSuggestion,
  ConcretizeDraft,
  DailyLog,
  StatsOverview,
  Task,
  TaskDraft,
  TodayView
} from '../../../shared/types';
import { api } from '../api';
import { AiAction } from '../components/AiAction';
import MasteryBar from '../components/MasteryBar';
import TaskDebrief from '../components/TaskDebrief';
import TaskSteps from '../components/TaskSteps';
import TaskTimer from '../components/TaskTimer';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { Field } from '../components/ui/Field';
import { Rule } from '../components/ui/Rule';
import { SectionLabel } from '../components/ui/SectionLabel';
import { Skeleton } from '../components/ui/Skeleton';
import { formatChineseDate } from '../lib/format';

// 必须与 src/main/ai/capabilities/taskConcretize.ts 的 buildUserMessage 白名单同步；
// hint 当前恒为 null，若将来启用需在此显式补充。
const CONCRETIZE_SENDS = [
  '当前任务的标题、计划分钟、材料 ID 与材料引用（自由文本）',
  '所属知识节点的 ID、标题、科目代码与权重',
  '材料库每条的 id、名称、类型、科目代码与版本',
  '当前强度档位与每日容量分钟',
  '最近 7 天完成时长聚合'
];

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

function clampInt(raw: number | string, min: number, max: number): number {
  const value = Number(raw);
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function materialLabel(
  task: Task,
  materialNames: Record<string, string>
): string | null {
  const name = task.materialId ? materialNames[task.materialId] : null;
  if (name && task.materialRef) return `${name} · ${task.materialRef}`;
  return name ?? task.materialRef;
}

/** 前端只提交整数分钟，避免服务端 `INVALID_TASK_DRAFT` 直接暴露给用户。 */
function draftToTaskDraft(draft: ConcretizeDraft): TaskDraft {
  const title = draft.title.trim().slice(0, 60);
  if (title.length === 0) throw new Error('DRAFT_EMPTY_TITLE');

  const doneCriteria = draft.doneCriteria.trim().slice(0, 80);
  if (doneCriteria.length === 0) throw new Error('DRAFT_EMPTY_CRITERIA');

  const steps = draft.steps
    .map((step) => ({
      text: step.text.trim().slice(0, 60),
      plannedMin: clampInt(step.plannedMin, 1, 120)
    }))
    .filter((step) => step.text.length > 0)
    .slice(0, 6);
  if (steps.length === 0) throw new Error('DRAFT_EMPTY_STEPS');

  return {
    title,
    materialId: draft.materialId,
    materialRef: draft.materialRef.trim().slice(0, 60),
    plannedMin: clampInt(draft.plannedMin, 10, 180),
    steps,
    doneCriteria,
    specificity: 'concrete'
  };
}

function numberOrZero(raw: string): number {
  return raw === '' ? 0 : Number(raw);
}

function ConcretizeFields({
  draft,
  setDraft
}: {
  draft: ConcretizeDraft;
  setDraft: (next: ConcretizeDraft) => void;
}) {
  const invalid =
    draft.title.trim().length === 0 ||
    draft.doneCriteria.trim().length === 0 ||
    draft.steps.every((step) => step.text.trim().length === 0);

  function updateStep(
    index: number,
    patch: Partial<{ text: string; plannedMin: number }>
  ): void {
    setDraft({
      ...draft,
      steps: draft.steps.map((step, current) =>
        current === index ? { ...step, ...patch } : step
      )
    });
  }

  return (
    <>
      <Field label="标题">
        <input
          value={draft.title}
          maxLength={60}
          onChange={(event) =>
            setDraft({ ...draft, title: event.target.value })
          }
        />
      </Field>

      <div className="ai-draft-grid">
        <Field label="材料引用">
          <input
            value={draft.materialRef}
            maxLength={60}
            placeholder="如第 3 章 12–20 题"
            onChange={(event) =>
              setDraft({ ...draft, materialRef: event.target.value })
            }
          />
        </Field>
        <Field label="计划分钟（10–180）">
          <input
            type="number"
            inputMode="numeric"
            min={10}
            max={180}
            step={1}
            value={draft.plannedMin}
            onChange={(event) =>
              setDraft({
                ...draft,
                plannedMin: numberOrZero(event.target.value)
              })
            }
          />
        </Field>
      </div>

      <div className="ai-draft-steps">
        <span className="field-label">步骤（1–6 步）</span>
        {draft.steps.map((step, index) => (
          <div className="ai-draft-step" key={index}>
            <span className="ai-draft-step-index">{index + 1}</span>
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
              inputMode="numeric"
              min={1}
              max={120}
              step={1}
              className="ai-draft-step-min"
              aria-label={`步骤 ${index + 1} 分钟`}
              value={step.plannedMin}
              onChange={(event) =>
                updateStep(index, {
                  plannedMin: numberOrZero(event.target.value)
                })
              }
            />
            {draft.steps.length > 1 && (
              <button
                className="link-button"
                type="button"
                aria-label={`删除步骤 ${index + 1}`}
                onClick={() =>
                  setDraft({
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
          <Button
            onClick={() =>
              setDraft({
                ...draft,
                steps: [...draft.steps, { text: '', plannedMin: 10 }]
              })
            }
          >
            添加步骤
          </Button>
        )}
      </div>

      <Field label="完成标准">
        <input
          value={draft.doneCriteria}
          maxLength={80}
          onChange={(event) =>
            setDraft({ ...draft, doneCriteria: event.target.value })
          }
        />
      </Field>

      <p
        className={invalid ? 'ai-action-error' : 'ai-action-note'}
        role={invalid ? 'alert' : undefined}
      >
        {invalid
          ? '标题、至少一个步骤与完成标准都不能为空。'
          : '分钟按整数保存。'}
      </p>
    </>
  );
}

function ConcretizeControl({
  task,
  onChanged
}: {
  task: Task;
  onChanged: () => void;
}) {
  return (
    <div className="entry-action">
      <AiAction<ConcretizeDraft>
        label="细化这条"
        sends={CONCRETIZE_SENDS}
        run={() => api.concretizeTask(task.id)}
        onConfirm={async (draft) => {
          await api.confirmTaskDraft({
            taskId: task.id,
            draft: draftToTaskDraft(draft)
          });
        }}
        onDone={onChanged}
      >
        {(draft, setDraft) => (
          <ConcretizeFields draft={draft} setDraft={setDraft} />
        )}
      </AiAction>
    </div>
  );
}

function TaskMeta({
  task,
  materialNames
}: {
  task: Task;
  materialNames: Record<string, string>;
}) {
  const material = materialLabel(task, materialNames);
  return (
    <>
      {material && <p className="task-material">{material}</p>}
      {task.doneCriteria && (
        <p className="task-criteria">完成标准：{task.doneCriteria}</p>
      )}
    </>
  );
}

function TaskWork({
  task,
  onChanged,
  onNoteAppended
}: {
  task: Task;
  onChanged: () => void;
  onNoteAppended: (log: DailyLog) => void;
}) {
  const [minutes, setMinutes] = useState(task.plannedMin);
  const [performance, setPerformance] = useState(3);
  const [justCompleted, setJustCompleted] = useState(false);

  // 任务切换时清空上一条任务的完成状态与质量评分；计时器另行按 key 重挂载。
  useEffect(() => {
    setMinutes(task.plannedMin);
    setPerformance(3);
    setJustCompleted(false);
  }, [task.id]);

  // 草稿确认后 plannedMin 会变化，实际分钟不能停在旧值。
  useEffect(() => {
    setMinutes(task.plannedMin);
  }, [task.plannedMin]);

  if (task.status === 'done' && !justCompleted) {
    return (
      <p className="done-note">
        已完成 · 实际 {task.actualMin ?? 0} 分钟
      </p>
    );
  }

  return (
    <>
      <TaskSteps steps={task.steps ?? []} onChanged={onChanged} />

      <div className="task-timer-row">
        <TaskTimer
          key={task.id}
          taskId={task.id}
          onEnd={(value) => setMinutes(value)}
        />
        <label className="inline-number">
          实际分钟
          <input
            type="number"
            inputMode="numeric"
            min={0}
            max={600}
            step={1}
            value={minutes}
            onChange={(event) =>
              setMinutes(clampInt(event.target.value, 0, 600))
            }
          />
        </label>
        <label className="inline-number">
          完成质量（1–5）
          <input
            type="number"
            inputMode="numeric"
            min={1}
            max={5}
            step={1}
            value={performance}
            onChange={(event) =>
              setPerformance(clampInt(event.target.value, 1, 5))
            }
          />
        </label>
      </div>

      <TaskDebrief
        key={task.id}
        taskId={task.id}
        taskTitle={task.title}
        stepTexts={(task.steps ?? []).map((step) => step.text)}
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
  );
}

function MainlineEntry({
  task,
  materialNames,
  onChanged,
  onNoteAppended
}: {
  task: Task;
  materialNames: Record<string, string>;
  onChanged: () => void;
  onNoteAppended: (log: DailyLog) => void;
}) {
  return (
    <article className="today-entry mainline-entry">
      <h2 className="entry-title">{task.title}</h2>
      <TaskMeta task={task} materialNames={materialNames} />
      {task.specificity === 'coarse' && task.status !== 'done' && (
        <ConcretizeControl task={task} onChanged={onChanged} />
      )}
      <TaskWork
        task={task}
        onChanged={onChanged}
        onNoteAppended={onNoteAppended}
      />
    </article>
  );
}

function SupportingEntry({
  task,
  materialNames,
  onChanged,
  onNoteAppended
}: {
  task: Task;
  materialNames: Record<string, string>;
  onChanged: () => void;
  onNoteAppended: (log: DailyLog) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const done = task.status === 'done';

  return (
    <article className="supporting-item">
      <button
        type="button"
        className="supporting-row"
        aria-expanded={expanded}
        onClick={() => setExpanded((value) => !value)}
      >
        <span className="supporting-title">{task.title}</span>
        <span className="supporting-meta">
          {done
            ? `已完成 · 实际 ${task.actualMin ?? 0} 分钟`
            : `${task.plannedMin} 分钟`}
        </span>
        <span className="supporting-toggle">
          {expanded ? '收起' : '展开'}
        </span>
      </button>

      {expanded && (
        <div className="supporting-body">
          <TaskMeta task={task} materialNames={materialNames} />
          {task.specificity === 'coarse' && !done && (
            <ConcretizeControl task={task} onChanged={onChanged} />
          )}
          <TaskWork
            task={task}
            onChanged={onChanged}
            onNoteAppended={onNoteAppended}
          />
        </div>
      )}
    </article>
  );
}

function SectionRow({
  index,
  children,
  meta
}: {
  index: string;
  children: string;
  meta?: string;
}) {
  return (
    <div className="section-row">
      <SectionLabel index={index}>{children}</SectionLabel>
      {meta && <span className="section-meta">{meta}</span>}
    </div>
  );
}

function recentDayLabels(today: string): string[] {
  const [year, month, day] = today.split('-').map(Number);
  const base = Date.UTC(year, month - 1, day);
  return Array.from({ length: 7 }, (_, index) => {
    if (index === 6) return '今天';
    const date = new Date(base - (6 - index) * 86_400_000);
    return `${date.getUTCMonth() + 1}/${date.getUTCDate()}`;
  });
}

function StatsBar({
  stats,
  error,
  date,
  onRetry
}: {
  stats: StatsOverview | null;
  error: string | null;
  date: string;
  onRetry: () => void;
}) {
  if (error) {
    return (
      <section className="today-stats" aria-label="本周进度">
        <div className="stats-error" role="alert">
          <span>统计暂时读不到。</span>
          <Button onClick={onRetry}>重试</Button>
        </div>
      </section>
    );
  }

  if (!stats) {
    return (
      <section
        className="today-stats"
        aria-busy="true"
        aria-label="正在读取进度"
      >
        <Skeleton width={120} height={18} />
        <Skeleton width="36%" height={46} />
        <Skeleton width={90} height={18} />
        <Skeleton width="42%" height={18} />
      </section>
    );
  }

  const values = Array.from(
    { length: 7 },
    (_, index) => stats.weekByDay[index] ?? 0
  );
  const labels = recentDayLabels(date);
  const max = Math.max(1, ...values);

  return (
    <section className="today-stats" aria-label="本周进度">
      <div className="stat-cell">
        <span className="stat-kicker">本周</span>
        <span className="stat-value">
          {(stats.weekMinutes / 60).toFixed(1)}h
        </span>
      </div>

      <div className="stat-cell stat-week">
        <span className="stat-kicker">最近 7 天</span>
        <div
          className="week-bars"
          role="group"
          aria-label="最近 7 天完成时长"
        >
          {values.map((minutes, index) => {
            const height =
              minutes === 0
                ? 2
                : Math.max(4, Math.round((minutes / max) * 36));
            const label = `${labels[index]} ${minutes} 分钟`;
            return (
              <span className="week-bar-col" key={index}>
                <span className="week-bar-space">
                  <span
                    className={
                      index === 6 ? 'week-bar week-bar-today' : 'week-bar'
                    }
                    style={{ height: `${height}px` }}
                    role="img"
                    aria-label={label}
                    title={label}
                  />
                </span>
                <span className="week-day" aria-hidden="true">
                  {labels[index]}
                </span>
              </span>
            );
          })}
        </div>
      </div>

      <div className="stat-cell">
        <span className="stat-kicker">连续</span>
        <span className="stat-value">{stats.streakDays} 天</span>
      </div>

      <div className="stat-cell stat-subjects">
        <span className="stat-kicker">四科掌握度</span>
        {stats.subjects.length === 0 ? (
          <span className="muted">暂无科目</span>
        ) : (
          <ul className="stat-subject-list">
            {stats.subjects.map((subject) => (
              <li className="stat-subject" key={subject.code}>
                <span className="stat-subject-name">{subject.name}</span>
                <MasteryBar mastery={subject.mastery} />
                <span className="stat-subject-value">
                  {subject.mastery.toFixed(1)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  );
}

function TodaySkeleton() {
  return (
    <section
      className="page today-page"
      aria-busy="true"
      aria-label="正在读取今日计划"
    >
      <div className="today-masthead">
        <Skeleton width={230} height={28} />
        <Skeleton width={52} height={18} />
      </div>
      <Rule />
      <div className="skeleton-section-head">
        <Skeleton width={110} height={18} />
      </div>
      <div className="skeleton-block">
        <Skeleton width="58%" height={26} />
        <Skeleton width="38%" height={14} />
        <Skeleton lines={3} height={14} />
        <Skeleton width={180} height={36} />
      </div>
      <Rule />
      <div className="skeleton-section-head">
        <Skeleton width={110} height={18} />
      </div>
      <Skeleton lines={3} height={18} />
      <Rule />
      <div className="skeleton-block">
        <Skeleton width={120} height={18} />
        <Skeleton width="36%" height={46} />
      </div>
    </section>
  );
}

export default function TodayPage() {
  const [view, setView] = useState<TodayView | null>(null);
  const [stats, setStats] = useState<StatsOverview | null>(null);
  const [statsError, setStatsError] = useState<string | null>(null);
  const [calibration, setCalibration] = useState<CalibrationSuggestion | null>(
    null
  );
  const [calibrationBusy, setCalibrationBusy] = useState(false);
  const [calibrationError, setCalibrationError] = useState<string | null>(null);
  const [calibrationNote, setCalibrationNote] = useState<string | null>(null);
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

  const [adding, setAdding] = useState(false);
  const [addTitle, setAddTitle] = useState('');
  const [addMinutes, setAddMinutes] = useState('45');
  const [addBusy, setAddBusy] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);

  const requestRef = useRef(0);
  const statsRequestRef = useRef(0);
  const formInitializedForRef = useRef<string | null>(null);
  const addTitleRef = useRef<HTMLInputElement>(null);
  const addTriggerRef = useRef<HTMLButtonElement>(null);
  const restoreAddFocusRef = useRef(false);

  function applyLog(log: DailyLog | null): void {
    setSleep(log?.sleepHours?.toString() ?? '');
    setEnergy(log?.energy ?? 3);
    setMood(log?.mood ?? 3);
    setFocus(log?.focusSelf ?? 3);
    setNote(log?.note ?? '');
  }

  function loadStats(): void {
    const requestId = ++statsRequestRef.current;
    api
      .getStatsOverview()
      .then((next) => {
        if (requestId !== statsRequestRef.current) return;
        setStats(next);
        setStatsError(null);
      })
      .catch((e: unknown) => {
        if (requestId !== statsRequestRef.current) return;
        setStatsError(reasonOf(e));
      });
  }

  function load(): void {
    const requestId = ++requestRef.current;
    setError(null);
    api
      .getToday()
      .then((next) => {
        if (requestId !== requestRef.current) return;
        setView(next);
        // 跨过 04:00（或从别的学习日返回）时，表单必须切到新一天；
        // 同一天的刷新保持用户正在编辑的内容。
        if (formInitializedForRef.current !== next.date) {
          formInitializedForRef.current = next.date;
          applyLog(next.dailyLog);
        }
      })
      .catch((e: unknown) => {
        if (requestId !== requestRef.current) return;
        setError(reasonOf(e));
      });
    loadStats();
  }

  useEffect(load, []);

  // 校准是本地可选功能：读取失败就静默跳过，绝不阻塞今日页。
  useEffect(() => {
    api
      .getCalibration()
      .then((next) => setCalibration(next))
      .catch(() => {
        // 保持无提示；用户仍可正常使用今日页。
      });
  }, []);

  async function resolveCalibration(accept: boolean): Promise<void> {
    if (!calibration || calibrationBusy) return;
    setCalibrationBusy(true);
    setCalibrationError(null);
    try {
      const profile = await api.applyCalibration(accept);
      setCalibration(null);
      if (accept) {
        setCalibrationNote(`已采用新的日容量：${profile.dailyCapacityMin} 分钟。`);
        load();
      }
    } catch (e) {
      if (accept && String(e).includes('NO_CALIBRATION')) {
        // 建议在页面停留期间已失效：不报错，只说明安排变了。
        setCalibration(null);
        setCalibrationNote('安排已变化，本次校准已跳过。');
      } else {
        setCalibrationError(`校准失败：${reasonOf(e)}`);
      }
    } finally {
      setCalibrationBusy(false);
    }
  }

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
      const log = await api.checkIn({
        date: view.date,
        sleepHours,
        energy,
        mood,
        focusSelf: focus,
        note: note.trim() === '' ? null : note.trim()
      });
      setView((current) =>
        current ? { ...current, dailyLog: log } : current
      );
      setNote(log.note ?? '');
    } catch (e) {
      setCheckinError(`打卡失败：${reasonOf(e)}`);
    } finally {
      setCheckinBusy(false);
    }
  }

  function handleNoteAppended(log: DailyLog): void {
    const previous = view?.dailyLog?.note ?? '';
    // 只把本次追加的行接进草稿；用户尚未保存的打卡文本不能被覆盖。
    const added =
      log.note && log.note !== previous
        ? log.note.startsWith(previous)
          ? log.note.slice(previous.length).replace(/^\n/, '')
          : log.note
        : '';
    setNote((draft) => {
      if (draft === previous) return log.note ?? '';
      if (added.length === 0) return draft;
      return draft.length > 0 ? `${draft}\n${added}` : added;
    });
    setView((current) =>
      current ? { ...current, dailyLog: log } : current
    );
  }

  useEffect(() => {
    if (adding) addTitleRef.current?.focus();
  }, [adding]);

  // 取消 / Escape 关闭新增表单后，把焦点还给触发按钮。
  useEffect(() => {
    if (!adding && restoreAddFocusRef.current) {
      restoreAddFocusRef.current = false;
      addTriggerRef.current?.focus();
    }
  }, [adding]);

  async function addTask(event: FormEvent<HTMLFormElement>): Promise<void> {
    event.preventDefault();
    if (!view || addBusy) return;
    const title = addTitle.trim();
    if (title.length === 0) {
      setAddError('标题不能为空。');
      return;
    }
    setAddBusy(true);
    setAddError(null);
    try {
      await api.createTask({
        title,
        date: view.date,
        plannedMin: clampInt(addMinutes, 5, 600)
      });
      setAdding(false);
      setAddTitle('');
      setAddMinutes('45');
      load();
    } catch (e) {
      setAddError(`添加失败：${reasonOf(e)}`);
    } finally {
      setAddBusy(false);
    }
  }

  function cancelAdd(): void {
    if (addBusy) return;
    restoreAddFocusRef.current = true;
    setAdding(false);
    setAddError(null);
  }

  function addKeyDown(event: KeyboardEvent<HTMLFormElement>): void {
    if (event.key === 'Escape') {
      event.preventDefault();
      cancelAdd();
    }
  }

  if (!view) {
    if (error) {
      return (
        <section className="page today-page">
          <div className="page-error" role="alert">
            <span>读取今日计划失败：{error}</span>
            <Button onClick={load}>重试</Button>
          </div>
        </section>
      );
    }
    return <TodaySkeleton />;
  }

  const mainline = view.plan.mainline;
  const supporting = view.plan.supporting;
  const empty = !mainline && supporting.length === 0;

  return (
    <section className="page today-page">
      {error && (
        <div className="page-error" role="alert">
          <span>刷新今日计划失败：{error}</span>
          <Button onClick={load}>重试</Button>
        </div>
      )}

      <header className="today-masthead">
        <h1 className="today-date">{formatChineseDate(view.date)}</h1>
        <span className="today-days">D-{view.daysLeft}</span>
      </header>

      <Rule />

      {calibration && (
        <section className="calibration-tip" aria-label="容量校准建议">
          <p className="calibration-reason">{calibration.reason}</p>
          <span className="calibration-actions">
            <button
              type="button"
              className="link-button"
              disabled={calibrationBusy}
              onClick={() => void resolveCalibration(true)}
            >
              采用
            </button>
            <button
              type="button"
              className="link-button"
              disabled={calibrationBusy}
              onClick={() => void resolveCalibration(false)}
            >
              先不用
            </button>
          </span>
          {calibrationError && (
            <p className="calibration-error" role="alert">
              {calibrationError}
            </p>
          )}
        </section>
      )}

      {calibration && <Rule />}

      {!calibration && calibrationNote && (
        <p className="calibration-note" role="status">
          {calibrationNote}
        </p>
      )}

      {empty ? (
        <>
          <div className="today-empty">
            <EmptyState
              title="今天没有排任务。"
              action={
                adding ? (
                  <form
                    className="add-form"
                    onSubmit={(event) => void addTask(event)}
                    onKeyDown={addKeyDown}
                  >
                    <Field label="任务标题" error={addError ?? undefined}>
                      <input
                        ref={addTitleRef}
                        value={addTitle}
                        maxLength={120}
                        placeholder="如：电路第三章错题 1–10"
                        onChange={(event) => setAddTitle(event.target.value)}
                      />
                    </Field>
                    <Field label="计划分钟（5–600）">
                      <input
                        type="number"
                        inputMode="numeric"
                        min={5}
                        max={600}
                        step={1}
                        value={addMinutes}
                        onChange={(event) =>
                          setAddMinutes(event.target.value)
                        }
                      />
                    </Field>
                    <div className="add-form-actions">
                      <Button
                        variant="primary"
                        type="submit"
                        busy={addBusy}
                        busyLabel="添加中…"
                      >
                        保存
                      </Button>
                      <Button onClick={cancelAdd} disabled={addBusy}>
                        取消
                      </Button>
                    </div>
                  </form>
                ) : (
                  <Button
                    ref={addTriggerRef}
                    variant="primary"
                    onClick={() => {
                      setAddError(null);
                      setAdding(true);
                    }}
                  >
                    加一条
                  </Button>
                )
              }
            />
          </div>
          <Rule />
          <StatsBar
            stats={stats}
            error={statsError}
            date={view.date}
            onRetry={loadStats}
          />
        </>
      ) : (
        <>
          {mainline && (
            <section className="today-section">
              <SectionRow
                index="01"
                meta={`${mainline.plannedMin} 分钟`}
              >
                主线
              </SectionRow>
              <MainlineEntry
                task={mainline}
                materialNames={materialNames}
                onChanged={load}
                onNoteAppended={handleNoteAppended}
              />
            </section>
          )}

          <Rule />

          <section className="today-section">
            <SectionRow index="02">配套</SectionRow>
            {supporting.length === 0 ? (
              <p className="muted">今天没有配套任务。</p>
            ) : (
              <div className="supporting-list">
                {supporting.map((task) => (
                  <SupportingEntry
                    key={task.id}
                    task={task}
                    materialNames={materialNames}
                    onChanged={load}
                    onNoteAppended={handleNoteAppended}
                  />
                ))}
              </div>
            )}
          </section>

          <Rule />

          <StatsBar
            stats={stats}
            error={statsError}
            date={view.date}
            onRetry={loadStats}
          />
        </>
      )}

      <Rule />

      <section className="checkin today-checkin">
        <SectionLabel index="03">打卡</SectionLabel>
        <div className="checkin-grid">
          <label>
            睡眠（小时）
            <input
              type="number"
              min={0}
              max={24}
              step={0.5}
              value={sleep}
              onChange={(event) => setSleep(event.target.value)}
            />
          </label>
          <label>
            精力
            <input
              type="range"
              min={1}
              max={5}
              value={energy}
              onChange={(event) => setEnergy(Number(event.target.value))}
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
              onChange={(event) => setMood(Number(event.target.value))}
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
              onChange={(event) => setFocus(Number(event.target.value))}
            />
            <span>{focus}</span>
          </label>
        </div>
        <label className="checkin-note">
          一句话记录（可选，只给你自己看）
          <textarea
            value={note}
            onChange={(event) => setNote(event.target.value)}
          />
        </label>
        {checkinError && (
          <p className="form-error" role="alert">
            {checkinError}
          </p>
        )}
        <Button
          busy={checkinBusy}
          busyLabel="保存中…"
          onClick={() => void checkIn()}
        >
          {hasCheckin(view.dailyLog) ? '更新打卡' : '保存打卡'}
        </Button>
      </section>
    </section>
  );
}
