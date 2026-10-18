import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { getStudyDate } from '../../../shared/date';
import type {
  AiRunResult,
  AiSettingsView,
  NodeAnswer,
  NodeDetailView,
  TaskStatus
} from '../../../shared/types';
import { api } from '../api';
import { AiAction } from '../components/AiAction';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { SectionLabel } from '../components/ui/SectionLabel';
import { Skeleton } from '../components/ui/Skeleton';
import { formatChineseDate } from '../lib/format';

/**
 * 必须与 src/main/ai/capabilities/nodeAsk.ts 的 buildUserMessage 白名单同步：
 * node.id/title/subjectName/moduleName/examWeight/mastery/targetMastery/
 * lastStudiedAt 与 question。不要漏报。
 */
const NODE_ASK_SENDS = [
  '节点 ID',
  '节点标题',
  '科目名',
  '模块名',
  '节点权重',
  '当前掌握度',
  '目标掌握度',
  '上次学习时间',
  '你的问题'
];

const STATUS_LABEL: Record<TaskStatus, string> = {
  todo: '待开始',
  doing: '进行中',
  done: '已完成',
  skipped: '已跳过',
  blocked: '受阻'
};

function reasonOf(error: unknown): string {
  const raw = String(error);
  const marker = raw.lastIndexOf('Error: ');
  return marker >= 0 ? raw.slice(marker + 7) : raw;
}

function studyDateOf(timestamp: number): string {
  return getStudyDate(new Date(timestamp));
}

function NodeDetailSkeleton() {
  return (
    <section
      className="page node-page"
      aria-busy="true"
      aria-label="正在读取节点详情"
    >
      <Skeleton width={180} height={14} />
      <Skeleton width="58%" height={38} />
      <Skeleton width={200} height={46} />
      <Skeleton lines={4} height={18} />
      <Skeleton width="72%" height={18} />
    </section>
  );
}

export default function NodeDetailPage() {
  const { nodeId = '' } = useParams();
  const [detail, setDetail] = useState<NodeDetailView | null>(null);
  const [notFound, setNotFound] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [aiSettings, setAiSettings] = useState<AiSettingsView | null>(null);
  const [aiSettingsFailed, setAiSettingsFailed] = useState(false);
  const [question, setQuestion] = useState('');

  const load = useCallback(() => {
    setError(null);
    setNotFound(false);
    api
      .getNodeDetail(nodeId)
      .then(setDetail)
      .catch((e: unknown) => {
        if (reasonOf(e).includes('NODE_NOT_FOUND')) {
          setNotFound(true);
          return;
        }
        setError(reasonOf(e));
      });
  }, [nodeId]);

  useEffect(load, [load]);

  useEffect(() => {
    api
      .getAiSettings()
      .then(setAiSettings)
      .catch(() => setAiSettingsFailed(true));
  }, []);

  if (notFound) {
    return (
      <section className="page node-page">
        <EmptyState
          title="找不到这个节点。"
          hint="它可能已被删除，或不属于当前档案。"
          action={
            <Link className="btn btn-primary" to="/tree">
              返回知识树
            </Link>
          }
        />
      </section>
    );
  }

  if (error) {
    return (
      <section className="page node-page">
        <div className="page-error" role="alert">
          <span>读取节点失败：{error}</span>
          <Button onClick={load}>重试</Button>
        </div>
      </section>
    );
  }

  if (!detail) return <NodeDetailSkeleton />;

  const state = detail.state;
  const mastery = state?.mastery ?? 0;
  const reviewCount = state?.reviewCount ?? 0;
  const lastStudied = state?.lastStudiedAt
    ? formatChineseDate(studyDateOf(state.lastStudiedAt))
    : null;
  const masteryPct = (Math.max(0, Math.min(5, mastery)) / 5) * 100;
  const aiReady =
    aiSettings !== null && aiSettings.enabled && aiSettings.hasKey;
  const aiSettingsPending = aiSettings === null && !aiSettingsFailed;

  return (
    <section className="page node-page">
      <p className="node-breadcrumb">
        <Link to="/tree">{detail.subjectName}</Link>
        <span aria-hidden="true"> / </span>
        <span>{detail.moduleName}</span>
      </p>
      <h1 className="node-title">{detail.node.title}</h1>

      <section className="node-section">
        <SectionLabel index="01">掌握度</SectionLabel>
        <div className="node-mastery-row">
          <span className="node-mastery-value">{mastery.toFixed(1)}</span>
          <span className="node-mastery-total">/ 5</span>
          <span className="node-target">
            目标掌握度 {detail.node.targetMastery.toFixed(1)}
          </span>
        </div>
        <span className="node-mastery-bar" aria-hidden="true">
          <span
            className="node-mastery-fill"
            style={{ width: `${masteryPct}%` }}
          />
        </span>
        <p className="node-last-studied">
          {lastStudied ? `上次学习：${lastStudied}` : '还没有学习记录'}
        </p>
        <p className="node-review-count">复习 {reviewCount} 次</p>
      </section>

      <section className="node-section">
        <SectionLabel index="02">证据</SectionLabel>
        <p className="node-evidence-count">{detail.evidenceCount} 条</p>
        <p className="muted">
          完成关联任务或复盘时会写入一条证据，掌握度随证据逐步更新。
        </p>
      </section>

      <section className="node-section">
        <SectionLabel index="03">关联任务</SectionLabel>
        {detail.tasks.length === 0 ? (
          <p className="muted">还没有关联任务</p>
        ) : (
          <ul className="node-task-list">
            {detail.tasks.map((task) => (
              <li className="node-task-row" key={task.id}>
                <span className="node-task-title">{task.title}</span>
                <span className="node-task-date">
                  {formatChineseDate(task.scheduledDate)}
                </span>
                <span className="node-task-status">
                  {STATUS_LABEL[task.status]}
                </span>
                <span className="node-task-min">{task.plannedMin}′</span>
              </li>
            ))}
          </ul>
        )}
        <p className="node-task-count">
          共 {detail.taskCount} 条
          {detail.taskCount > detail.tasks.length
            ? `，这里显示最近 ${detail.tasks.length} 条`
            : ''}
        </p>
      </section>

      <section className="node-section">
        <SectionLabel index="04">AI 追问</SectionLabel>
        {aiSettingsFailed ? (
          <p className="muted">暂时无法读取 AI 设置，追问已隐藏。</p>
        ) : aiSettingsPending ? (
          <p className="muted">正在读取 AI 设置…</p>
        ) : !aiReady ? (
          <p className="muted">在设置里开启 AI 后可追问。</p>
        ) : (
          <>
            <label className="node-question">
              你的问题
              <textarea
                value={question}
                maxLength={600}
                placeholder="例如：这条定理的适用条件是什么？"
                onChange={(event) => setQuestion(event.target.value)}
              />
            </label>
            <AiAction<NodeAnswer>
              label="追问这个节点"
              sends={NODE_ASK_SENDS}
              disabled={question.trim().length === 0}
              run={async () =>
                (await api.runAi({
                  capability: 'node.ask',
                  input: { question: question.trim() },
                  locator: { nodeId }
                })) as AiRunResult<NodeAnswer>
              }
            >
              {(draft) => (
                <div className="node-answer">
                  <p className="node-answer-text">{draft.answer}</p>
                  {draft.suggestedNext && (
                    <p className="node-answer-next">
                      下一步：{draft.suggestedNext}
                    </p>
                  )}
                </div>
              )}
            </AiAction>
          </>
        )}
      </section>
    </section>
  );
}
