import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type FormEvent
} from 'react';
import { Link } from 'react-router-dom';
import { hasCheckin } from '../../../shared/dailyLog';
import { getStudyDate } from '../../../shared/date';
import type {
  CalendarDayView,
  CalendarMonthView,
  SubjectCode,
  Task
} from '../../../shared/types';
import { api } from '../api';
import { Button } from '../components/ui/Button';
import { Skeleton } from '../components/ui/Skeleton';
import { formatChineseDate } from '../lib/format';

const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

function reasonOf(error: unknown): string {
  const raw = String(error);
  const marker = raw.lastIndexOf('Error: ');
  return marker >= 0 ? raw.slice(marker + 7) : raw;
}

function moveErrorOf(error: unknown): string {
  const reason = reasonOf(error);
  return reason.includes('MAINLINE_LOCKED')
    ? '主线任务不能改期，请留在原日期'
    : reason;
}

function CalendarSkeleton() {
  return (
    <section
      className="page calendar-page"
      aria-busy="true"
      aria-label="正在读取日历"
    >
      <div className="page-head calendar-head">
        <div>
          <Skeleton width={104} height={36} />
          <Skeleton width={330} height={14} />
        </div>
        <Skeleton width={236} height={34} />
      </div>
      <div className="calendar-layout">
        <section className="cal-month">
          <div className="cal-weekdays" aria-hidden="true">
            {WEEKDAYS.map((weekday) => (
              <span key={weekday} className="cal-weekday">
                {weekday}
              </span>
            ))}
          </div>
          <div className="cal-grid" aria-hidden="true">
            {Array.from({ length: 35 }, (_, index) => (
              <div
                key={index}
                className="cal-cell blank skeleton-cell"
              />
            ))}
          </div>
        </section>
        <aside className="calendar-day">
          <Skeleton width={168} height={24} />
          <Skeleton lines={4} height={18} />
          <Skeleton width="100%" height={36} />
        </aside>
      </div>
    </section>
  );
}

export default function CalendarPage() {
  const today = getStudyDate(new Date());
  const [cursor, setCursor] = useState(() => {
    const [year, month] = today.split('-').map(Number);
    return { year, month };
  });
  const [selectedDate, setSelectedDate] = useState(today);
  const [month, setMonth] = useState<CalendarMonthView | null>(null);
  const [day, setDay] = useState<CalendarDayView | null>(null);
  const [title, setTitle] = useState('');
  const [minutes, setMinutes] = useState(45);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [completingId, setCompletingId] = useState<string | null>(null);
  const [moving, setMoving] = useState(false);
  const titleRef = useRef<HTMLInputElement>(null);
  const selectionRef = useRef({ cursor, selectedDate });
  const requestId = useRef(0);
  selectionRef.current = { cursor, selectedDate };

  const refresh = useCallback(async () => {
    const { cursor: at, selectedDate: on } = selectionRef.current;
    const id = ++requestId.current;
    try {
      const [monthView, dayView] = await Promise.all([
        api.getCalendarMonth(at.year, at.month),
        api.getCalendarDay(on)
      ]);
      if (id !== requestId.current) return;
      setMonth(monthView);
      setDay(dayView);
      setLoadError(null);
    } catch (e) {
      if (id !== requestId.current) return;
      setLoadError(`读取日历失败：${reasonOf(e)}`);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [cursor.year, cursor.month, selectedDate, refresh]);

  /** 选中一天时同时把月份光标移到该天，清掉上一轮的行内提示。 */
  function selectDate(date: string): void {
    const [year, month] = date.split('-').map(Number);
    setCursor({ year, month });
    setSelectedDate(date);
    setMessage(null);
    setError(null);
  }

  function goMonth(delta: number) {
    const next = new Date(cursor.year, cursor.month - 1 + delta, 1);
    const year = next.getFullYear();
    const monthIndex = next.getMonth() + 1;
    selectDate(`${year}-${pad(monthIndex)}-01`);
  }

  function goToday() {
    selectDate(today);
  }

  async function handleCreate(event: FormEvent) {
    event.preventDefault();
    if (creating) return;
    setMessage(null);
    setError(null);
    setCreating(true);
    try {
      await api.createTask({ title, date: selectedDate, plannedMin: minutes });
      setTitle('');
      await refresh();
      setMessage('已添加到这一天');
    } catch (err) {
      setError(`添加失败：${reasonOf(err)}`);
    } finally {
      setCreating(false);
    }
  }

  async function handleComplete(task: Task) {
    if (task.status === 'done' || completingId !== null) return;
    // 渲染层可能短暂持有上一天的 payload，绝不能把它写到今天。
    if (task.scheduledDate !== selectedDate) return;
    setMessage(null);
    setError(null);
    setCompletingId(task.id);
    try {
      await api.completeTask({
        taskId: task.id,
        actualMin: task.plannedMin,
        performance: 3
      });
      await refresh();
    } catch (err) {
      setError(`完成失败：${reasonOf(err)}`);
    } finally {
      setCompletingId(null);
    }
  }

  async function handleMove(taskId: string, date: string) {
    if (moving) return;
    setMessage(null);
    setError(null);
    setMoving(true);
    try {
      await api.moveTask({ taskId, date });
      await refresh();
      setMessage('已改期');
    } catch (err) {
      setError(`改期失败：${moveErrorOf(err)}`);
    } finally {
      setMoving(false);
    }
  }

  if (!month) {
    if (loadError) {
      return (
        <section className="page calendar-page">
          <div className="page-error" role="alert">
            <span>{loadError}</span>
            <Button onClick={() => void refresh()}>重试</Button>
          </div>
        </section>
      );
    }
    return <CalendarSkeleton />;
  }

  // 月份或当天 payload 与当前选择不一致时，宁可先显示骨架也不展示错日数据。
  const monthReady =
    month.year === cursor.year && month.month === cursor.month;
  const dayReady = day?.date === selectedDate;
  const offset = (new Date(month.year, month.month - 1, 1).getDay() + 6) % 7;
  const maxPlanned = month.days.reduce(
    (max, entry) => Math.max(max, entry.plannedMin),
    0
  );
  // 最后一行补空格，避免 1px 网格底色在行尾露出。
  const trailingBlanks = monthReady
    ? (7 - ((offset + month.days.length) % 7)) % 7
    : 0;
  const subjectColors = new Map(
    month.subjects.map((subject) => [subject.code, subject.color])
  );

  return (
    <section className="page calendar-page">
      <div className="page-head calendar-head">
        <div>
          <h1>日历</h1>
          <p className="muted">
            点选一天查看安排；双击日期把光标放到新任务；把任务拖到另一天即可改期。
          </p>
        </div>
        <div className="calendar-nav">
          <button type="button" onClick={() => goMonth(-1)} aria-label="上个月">
            ‹
          </button>
          <strong>
            {cursor.year} 年 {cursor.month} 月
          </strong>
          <button type="button" onClick={() => goMonth(1)} aria-label="下个月">
            ›
          </button>
          <button type="button" onClick={goToday}>
            今天
          </button>
        </div>
      </div>

      {loadError && (
        <div className="page-error" role="alert">
          <span>{loadError}</span>
          <Button onClick={() => void refresh()}>重试</Button>
        </div>
      )}
      {error && (
        <p className="form-error" role="alert">
          {error}
        </p>
      )}

      <div className="calendar-layout">
        <section className="cal-month" aria-label="月历">
          <div className="cal-weekdays" aria-hidden="true">
            {WEEKDAYS.map((weekday) => (
              <span key={weekday} className="cal-weekday">
                {weekday}
              </span>
            ))}
          </div>
          <div className="cal-grid">
            {!monthReady ? (
              Array.from({ length: 35 }, (_, index) => (
                <div
                  key={`month-skeleton-${index}`}
                  className="cal-cell blank skeleton-cell"
                  aria-hidden="true"
                />
              ))
            ) : (
              <>
                {Array.from({ length: offset }, (_, index) => (
                  <div
                    key={`blank-${index}`}
                    className="cal-cell blank"
                    aria-hidden="true"
                  />
                ))}
                {month.days.map((entry) => {
                  const selected = entry.date === selectedDate;
                  const isToday = entry.date === today;
                  const loadWidth =
                    entry.plannedMin > 0 && maxPlanned > 0
                      ? Math.min(
                          100,
                          Math.max(6, (entry.plannedMin / maxPlanned) * 100)
                        )
                      : 0;
                  return (
                    <button
                      key={entry.date}
                      type="button"
                      className={`cal-cell${selected ? ' selected' : ''}${isToday ? ' today' : ''}`}
                      aria-pressed={selected}
                      aria-label={`${entry.date}，${entry.doneCount}/${entry.taskCount} 项已完成`}
                      onClick={() => selectDate(entry.date)}
                      onDoubleClick={() => {
                        selectDate(entry.date);
                        titleRef.current?.focus();
                      }}
                      onDragOver={(event) => event.preventDefault()}
                      onDrop={(event) => {
                        event.preventDefault();
                        const taskId =
                          event.dataTransfer.getData('text/task-id');
                        if (taskId) void handleMove(taskId, entry.date);
                      }}
                    >
                      <span className="cal-cell-top">
                        <span className="cal-date">
                          {Number(entry.date.slice(8))}
                        </span>
                        <span className="cal-count">
                          {entry.taskCount > 0
                            ? `${entry.doneCount}/${entry.taskCount}`
                            : ''}
                        </span>
                      </span>
                      <span className="cal-dots" aria-hidden="true">
                        {entry.subjectCodes.map((code: SubjectCode) => (
                          <span
                            key={code}
                            className="cal-subject-dot"
                            style={{
                              background:
                                subjectColors.get(code) ??
                                'var(--line-strong)'
                            }}
                          />
                        ))}
                      </span>
                      {loadWidth > 0 && (
                        <span
                          className="cal-load"
                          style={{ width: `${loadWidth}%` }}
                          aria-hidden="true"
                        />
                      )}
                    </button>
                  );
                })}
                {Array.from({ length: trailingBlanks }, (_, index) => (
                  <div
                    key={`trailing-${index}`}
                    className="cal-cell blank"
                    aria-hidden="true"
                  />
                ))}
              </>
            )}
          </div>
        </section>

        <aside className="calendar-day" aria-label="当天安排">
          <div className="calendar-day-head">
            <h2>{formatChineseDate(selectedDate)}</h2>
            <span
              className={
                dayReady && hasCheckin(day?.dailyLog)
                  ? 'day-checkin checked'
                  : 'day-checkin'
              }
            >
              {dayReady && hasCheckin(day?.dailyLog) ? '已打卡' : '未打卡'}
            </span>
          </div>

          {!dayReady && <Skeleton lines={3} height={18} />}

          {day && dayReady && day.tasks.length === 0 && (
            <p className="empty">这一天还没有安排。先加一件具体的事。</p>
          )}

          <ul className="cal-task-list">
            {day &&
              dayReady &&
              day.tasks.map((task) => (
                <li
                  key={task.id}
                  className={`cal-task${task.status === 'done' ? ' done' : ''}${task.isMainline ? ' mainline' : ''}`}
                  draggable={!moving && !task.isMainline}
                  onDragStart={(event) => {
                    if (task.isMainline) {
                      event.preventDefault();
                      return;
                    }
                    event.dataTransfer.setData('text/task-id', task.id);
                  }}
                >
                  <input
                    type="checkbox"
                    checked={task.status === 'done'}
                    disabled={
                      task.status === 'done' ||
                      completingId !== null ||
                      !dayReady
                    }
                    onChange={() => void handleComplete(task)}
                    aria-label={`完成 ${task.title}`}
                  />
                  <span className="cal-task-title">{task.title}</span>
                  {task.isMainline ? (
                    <span className="cal-task-lock">主线不可改期</span>
                  ) : (
                    <input
                      type="date"
                      className="cal-task-date"
                      aria-label={`改期 ${task.title}`}
                      title={`改期 ${task.title}`}
                      value={task.scheduledDate}
                      disabled={moving}
                      onChange={(event) => {
                        if (event.target.value) {
                          void handleMove(task.id, event.target.value);
                        }
                      }}
                    />
                  )}
                  <span className="cal-task-min">
                    {completingId === task.id
                      ? '记录中…'
                      : `${task.plannedMin}′`}
                  </span>
                </li>
              ))}
          </ul>

          <form className="cal-form" onSubmit={handleCreate}>
            <div className="cal-form-fields">
              <label>
                新任务
                <input
                  ref={titleRef}
                  value={title}
                  onChange={(event) => setTitle(event.target.value)}
                  placeholder="例如：电路第三章错题 1–10"
                  maxLength={120}
                  required
                />
              </label>
              <label>
                计划分钟
                <input
                  type="number"
                  min={5}
                  max={600}
                  value={minutes}
                  onChange={(event) => setMinutes(Number(event.target.value))}
                />
              </label>
            </div>
            <button className="primary" type="submit" disabled={creating}>
              {creating ? '添加中…' : '加到这一天'}
            </button>
          </form>

          {message && <p className="message">{message}</p>}
          <p className="cal-day-foot">
            打卡在<Link to="/">今日</Link>完成；只有关联知识节点的任务才会写入学习证据。
          </p>
        </aside>
      </div>
    </section>
  );
}
