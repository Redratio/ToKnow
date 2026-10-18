import { useEffect, useRef, useState } from 'react';
import { isCalendarDate } from '../../../shared/date';
import {
  INTENSITY_PRESETS,
  isPresetIntensity
} from '../../../shared/intensity';
import type {
  AiSettingsView,
  Intensity,
  MaterialKind,
  OnboardingInput,
  OnboardingMaterialDraft,
  OnboardingPreview,
  Profile,
  SubjectCode
} from '../../../shared/types';
import { api } from '../api';

const SUBJECTS: { code: SubjectCode; label: string }[] = [
  { code: 'math', label: '数学一' },
  { code: 'english', label: '英语一' },
  { code: 'politics', label: '政治' },
  { code: '825', label: '825 电气科学基础' }
];

const KIND_OPTIONS: { value: MaterialKind; label: string }[] = [
  { value: 'book', label: '教材' },
  { value: 'question_bank', label: '习题册' },
  { value: 'past_paper', label: '真题' },
  { value: 'notes', label: '笔记' },
  { value: 'other', label: '其他' }
];

const PRESET_MATERIALS: Record<
  SubjectCode,
  { title: string; kind: MaterialKind }[]
> = {
  math: [
    { title: '1000 题', kind: 'question_bank' },
    { title: '880 题', kind: 'question_bank' },
    { title: '历年真题', kind: 'past_paper' },
    { title: '教材', kind: 'book' }
  ],
  english: [
    { title: '真题', kind: 'past_paper' },
    { title: '单词书', kind: 'book' }
  ],
  politics: [
    { title: '肖 1000 题', kind: 'question_bank' },
    { title: '精讲精练', kind: 'book' }
  ],
  '825': [
    { title: '教材', kind: 'book' },
    { title: '历年真题', kind: 'past_paper' },
    { title: '讲义', kind: 'notes' }
  ]
};

const INTERVIEW_QUESTIONS = [
  '这学期还有课、实习或实验吗？大概占用多少时间？',
  '四科里你最没底的是哪一科？为什么？',
  '数学（或 825）上一次系统学是什么时候？'
];

const STEP_LABELS = ['身份', '强度', '资料', 'AI 追问', '确认'];

const ERROR_TEXT: Record<string, string> = {
  name_required: '请填写称呼',
  exam_date_invalid: '考试日期应为真实存在的 YYYY-MM-DD 日期',
  exam_date_past: '考试日期必须晚于今天',
  capacity_range: '每日可用时间需在 60–900 分钟之间',
  rating_range: '四科自评需在 0–5 之间',
  intensity_invalid: '强度档位无效，请重新选择',
  weekly_days_range: '每周目标天数需为 1–7 的整数',
  material_title_required: '资料名称不能为空',
  material_title_too_long: '资料名称不能超过 60 字',
  material_kind_invalid: '资料类型无效',
  material_subject_invalid: '资料科目无效',
  materials_too_many: '资料最多添加 40 条',
  interview_answers_invalid: '三个回答都需要填写，每条不超过 500 字',
  interview_capacity_range: '追问后的容量需在 60–900 分钟之间'
};

interface DraftMaterial extends OnboardingMaterialDraft {
  id: string;
}

interface InterviewOutput {
  capacityAdjustMin: number;
  riskSubjects: SubjectCode[];
  traits: { key: string; text: string; confidence: number }[];
  rationale: string;
}

function subjectLabel(code: SubjectCode): string {
  return SUBJECTS.find((subject) => subject.code === code)?.label ?? code;
}

function localToday(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

function intensityName(intensity: Intensity): string {
  return isPresetIntensity(intensity)
    ? INTENSITY_PRESETS[intensity].label
    : '自定义';
}

export default function OnboardingPage({
  onDone
}: {
  onDone: (profile: Profile) => void;
}) {
  const [step, setStep] = useState(1);
  const [name, setName] = useState('');
  const [examDate, setExamDate] = useState('2026-12-19');
  const [ratings, setRatings] = useState<Record<SubjectCode, number>>({
    math: 2,
    english: 3,
    politics: 0,
    '825': 1
  });

  const [intensity, setIntensity] = useState<Intensity>('standard');
  const [customCapacity, setCustomCapacity] = useState(300);
  const [customWeekly, setCustomWeekly] = useState(5);

  const [materials, setMaterials] = useState<DraftMaterial[]>([]);
  const [freeTitles, setFreeTitles] = useState<Record<SubjectCode, string>>({
    math: '',
    english: '',
    politics: '',
    '825': ''
  });
  const [freeKinds, setFreeKinds] = useState<Record<SubjectCode, MaterialKind>>({
    math: 'book',
    english: 'book',
    politics: 'book',
    '825': 'book'
  });
  const materialSeq = useRef(0);

  const [errors, setErrors] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  const [aiSettings, setAiSettings] = useState<AiSettingsView | null>(null);
  const [aiChecked, setAiChecked] = useState(false);
  const [aiLoading, setAiLoading] = useState(false);
  const aiRequested = useRef(false);
  const [answers, setAnswers] = useState<[string, string, string]>([
    '',
    '',
    ''
  ]);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiDraft, setAiDraft] = useState<InterviewOutput | null>(null);
  const [aiSource, setAiSource] = useState<'ai' | 'fallback' | null>(null);
  const [interviewDismissed, setInterviewDismissed] = useState(false);
  const [aiBaseCapacity, setAiBaseCapacity] = useState(300);
  const [capacityAdjust, setCapacityAdjust] = useState(0);
  const [riskSubjects, setRiskSubjects] = useState<SubjectCode[]>([]);
  const [keptTraits, setKeptTraits] = useState<{ key: string; text: string }[]>(
    []
  );

  const [preview, setPreview] = useState<OnboardingPreview | null>(null);
  const [previewError, setPreviewError] = useState(false);
  const [previewLoading, setPreviewLoading] = useState(false);
  const previewRequested = useRef(false);
  const previewToken = useRef(0);

  const preset = isPresetIntensity(intensity)
    ? INTENSITY_PRESETS[intensity]
    : null;
  const effectiveCapacity = preset
    ? preset.dailyCapacityMin
    : Number.isFinite(customCapacity)
      ? Math.round(customCapacity)
      : 0;
  const effectiveWeekly = preset
    ? preset.weeklyTargetDays
    : Number.isFinite(customWeekly)
      ? Math.round(customWeekly)
      : 0;
  const acceptedCapacity = Math.min(
    900,
    Math.max(60, Math.round(aiBaseCapacity + capacityAdjust))
  );
  const aiAccepted =
    aiSource === 'ai' && !interviewDismissed && aiDraft !== null;
  const finalCapacity = aiAccepted ? acceptedCapacity : effectiveCapacity;

  useEffect(() => {
    if (step !== 4 || aiRequested.current) return;
    aiRequested.current = true;
    setAiLoading(true);
    api
      .getAiSettings()
      .then((settings) => setAiSettings(settings))
      .catch(() => setAiSettings(null))
      .finally(() => {
        setAiLoading(false);
        setAiChecked(true);
      });
  }, [step]);

  useEffect(() => {
    if (step !== 5) {
      previewRequested.current = false;
      previewToken.current += 1;
      return;
    }
    if (previewRequested.current) return;
    previewRequested.current = true;
    const token = previewToken.current + 1;
    previewToken.current = token;
    setPreview(null);
    setPreviewError(false);
    setPreviewLoading(true);

    api
      .getOnboardingPreview({
        examDate,
        intensity,
        dailyCapacityMin: effectiveCapacity,
        weeklyTargetDays: effectiveWeekly,
        materials: materials.map(({ subjectCode, title, kind, edition }) => ({
          subjectCode,
          title: title.trim(),
          kind,
          edition: edition?.trim() || undefined
        })),
        selfRatings: ratings
      })
      .then((result) => {
        if (previewToken.current === token) setPreview(result);
      })
      .catch(() => {
        if (previewToken.current === token) setPreviewError(true);
      })
      .finally(() => {
        if (previewToken.current === token) setPreviewLoading(false);
      });
    // 只在进入第 5 步时取一次当时的输入，退回再进入会重新生成。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  function stepOneErrors(): string[] {
    const next: string[] = [];
    if (!name.trim()) next.push(ERROR_TEXT.name_required);
    if (!isCalendarDate(examDate)) {
      next.push(ERROR_TEXT.exam_date_invalid);
    } else if (examDate <= localToday()) {
      next.push(ERROR_TEXT.exam_date_past);
    }
    if (
      Object.values(ratings).some(
        (value) => !Number.isFinite(value) || value < 0 || value > 5
      )
    ) {
      next.push(ERROR_TEXT.rating_range);
    }
    return next;
  }

  function stepTwoErrors(): string[] {
    if (preset) return [];
    const next: string[] = [];
    if (
      !Number.isFinite(customCapacity) ||
      customCapacity < 60 ||
      customCapacity > 900
    ) {
      next.push(ERROR_TEXT.capacity_range);
    }
    if (
      !Number.isInteger(customWeekly) ||
      customWeekly < 1 ||
      customWeekly > 7
    ) {
      next.push(ERROR_TEXT.weekly_days_range);
    }
    return next;
  }

  function stepThreeErrors(): string[] {
    const next: string[] = [];
    materials.forEach((material, index) => {
      const title = material.title.trim();
      if (!title) next.push(`第 ${index + 1} 条资料还没有名称`);
      else if (title.length > 60) next.push(`第 ${index + 1} 条资料名称超过 60 字`);
    });
    return next;
  }

  function nextStep(): void {
    setErrors([]);
    const localErrors =
      step === 1
        ? stepOneErrors()
        : step === 2
          ? stepTwoErrors()
          : step === 3
            ? stepThreeErrors()
            : [];
    if (localErrors.length > 0) {
      setErrors(localErrors);
      return;
    }
    setStep((current) => Math.min(5, current + 1));
  }

  function previousStep(): void {
    setErrors([]);
    setConfirmOpen(false);
    setStep((current) => Math.max(1, current - 1));
  }

  function addPreset(
    subjectCode: SubjectCode,
    entry: { title: string; kind: MaterialKind }
  ): void {
    if (materials.length >= 40) {
      setErrors([ERROR_TEXT.materials_too_many]);
      return;
    }
    materialSeq.current += 1;
    setMaterials((current) => [
      ...current,
      { ...entry, subjectCode, edition: '', id: `draft-${materialSeq.current}` }
    ]);
    setErrors([]);
  }

  function addFree(subjectCode: SubjectCode): void {
    const title = freeTitles[subjectCode].trim();
    if (!title) {
      setErrors(['请先填写资料名称再添加']);
      return;
    }
    if (materials.length >= 40) {
      setErrors([ERROR_TEXT.materials_too_many]);
      return;
    }
    materialSeq.current += 1;
    setMaterials((current) => [
      ...current,
      {
        id: `draft-${materialSeq.current}`,
        subjectCode,
        title,
        kind: freeKinds[subjectCode],
        edition: ''
      }
    ]);
    setFreeTitles((current) => ({ ...current, [subjectCode]: '' }));
    setErrors([]);
  }

  function updateMaterial(id: string, patch: Partial<DraftMaterial>): void {
    setMaterials((current) =>
      current.map((material) =>
        material.id === id ? { ...material, ...patch } : material
      )
    );
  }

  function removeMaterial(id: string): void {
    setMaterials((current) => current.filter((material) => material.id !== id));
  }

  function updateAnswer(index: number, value: string): void {
    setAnswers((current) => {
      const next = [...current] as [string, string, string];
      next[index] = value;
      return next;
    });
  }

  async function sendInterview(): Promise<void> {
    if (answers.some((answer) => answer.trim().length === 0)) {
      setAiError('三个回答都需要填写后再发送。');
      return;
    }
    setAiBusy(true);
    setAiError(null);
    const baseCapacity = effectiveCapacity;
    try {
      const result = await api.runAi({
        capability: 'onboard.interview',
        input: {
          answers: [
            answers[0].trim(),
            answers[1].trim(),
            answers[2].trim()
          ] as [string, string, string],
          intensity,
          capacityMin: baseCapacity,
          materials: materials.map(({ title, kind, subjectCode }) => ({
            title,
            kind,
            subjectCode
          }))
        }
      });
      const output = result.output as InterviewOutput;
      setAiBaseCapacity(baseCapacity);
      setCapacityAdjust(output.capacityAdjustMin);
      setRiskSubjects([...new Set(output.riskSubjects)]);
      setKeptTraits(
        output.traits.map((trait) => ({ key: trait.key, text: trait.text }))
      );
      setAiDraft(output);
      setAiSource(result.source);
      setInterviewDismissed(false);
      setConfirmOpen(false);
    } catch {
      // runAi 对网络/超时永不 reject；走到这里说明输入或能力调用异常。
      setAiError('生成草案失败。已填写的三问都还在，可以重试。');
    } finally {
      setAiBusy(false);
    }
  }

  async function submit(): Promise<void> {
    setSaving(true);
    setErrors([]);
    const useInterview = aiAccepted;
    const input: OnboardingInput = {
      name: name.trim(),
      examDate,
      intensity,
      weeklyTargetDays: effectiveWeekly,
      dailyCapacityMin: effectiveCapacity,
      materials: materials.map(({ subjectCode, title, kind, edition }) => ({
        subjectCode,
        title: title.trim(),
        kind,
        edition: edition?.trim() || undefined
      })),
      selfRatings: ratings,
      interview: useInterview
        ? {
            answers: [
              answers[0].trim(),
              answers[1].trim(),
              answers[2].trim()
            ] as [string, string, string],
            acceptedCapacityMin: acceptedCapacity,
            acceptedTraits: keptTraits
          }
        : undefined
    };

    try {
      const result = await api.submitOnboarding(input);
      onDone(result.profile);
    } catch (error) {
      const raw = String(error);
      if (raw.includes('PROFILE_EXISTS')) {
        setErrors(['本机已存在档案，不能重复完成引导。']);
        setSaving(false);
        return;
      }
      const codes = raw.includes('INVALID_ONBOARDING:')
        ? raw.split('INVALID_ONBOARDING:')[1].split(',')
        : [];
      setErrors(
        codes.length > 0
          ? codes.map((code) => ERROR_TEXT[code] ?? code)
          : ['保存失败，请检查输入后重试']
      );
      setSaving(false);
    }
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLDivElement>): void {
    if (event.key !== 'Enter' || event.shiftKey) return;
    if (event.nativeEvent.isComposing) return;
    const tag = (event.target as HTMLElement).tagName;
    if (tag === 'TEXTAREA' || tag === 'BUTTON' || tag === 'A') return;
    event.preventDefault();
    if (step === 5) {
      if (!saving) void submit();
    } else if (!confirmOpen) {
      nextStep();
    }
  }

  const aiReady = aiSettings?.enabled === true && aiSettings?.hasKey === true;

  return (
    <div className="onboarding" onKeyDown={handleKeyDown}>
      <div className="onboarding-card onboarding-card-wide">
        <div className="brand">ToKnow</div>
        <h1>先把目标定清楚</h1>
        <p className="muted">
          这些信息只保存在本机。分五步完成，之后可以随时重看首日预览。
        </p>

        <nav className="onboarding-steps" aria-label="引导步骤">
          {STEP_LABELS.map((label, index) => {
            const number = index + 1;
            return (
              <span
                key={label}
                className={`onboarding-step${step === number ? ' active' : ''}${
                  step > number ? ' done' : ''
                }`}
                aria-current={step === number ? 'step' : undefined}
              >
                {`0${number} ${label}`}
              </span>
            );
          })}
        </nav>

        {step === 1 && (
          <section className="onboarding-section">
            <h2>01 身份与现状</h2>
            <label>
              怎么称呼你
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                placeholder="例如：小明"
              />
            </label>
            <label>
              考试日期
              <input
                type="date"
                value={examDate}
                onChange={(event) => setExamDate(event.target.value)}
              />
            </label>
            <fieldset>
              <legend>四科当前自评（0 = 没开始，5 = 很有把握）</legend>
              {SUBJECTS.map((subject) => (
                <label key={subject.code} className="rating-row">
                  <span>{subject.label}</span>
                  <input
                    type="range"
                    min={0}
                    max={5}
                    step={1}
                    value={ratings[subject.code]}
                    onChange={(event) =>
                      setRatings({
                        ...ratings,
                        [subject.code]: Number(event.target.value)
                      })
                    }
                  />
                  <span className="rating-value">{ratings[subject.code]}</span>
                </label>
              ))}
            </fieldset>
          </section>
        )}

        {step === 2 && (
          <section className="onboarding-section">
            <h2>02 强度</h2>
            <p className="muted">
              预设档位会覆盖每日容量与每周天数；自定义才使用下方输入。
            </p>
            <div className="intensity-grid">
              {(
                ['floor', 'standard', 'sprint'] as const
              ).map((key) => {
                const option = INTENSITY_PRESETS[key];
                return (
                  <button
                    key={key}
                    type="button"
                    className={`intensity-card${
                      intensity === key ? ' active' : ''
                    }`}
                    aria-pressed={intensity === key}
                    onClick={() => setIntensity(key)}
                  >
                    <strong>{option.label}</strong>
                    <span>每天约 {option.dailyCapacityMin / 60} 小时</span>
                    <span>每周 {option.weeklyTargetDays} 天</span>
                    <small>{option.hint}</small>
                  </button>
                );
              })}
              <button
                type="button"
                className={`intensity-card${
                  intensity === 'custom' ? ' active' : ''
                }`}
                aria-pressed={intensity === 'custom'}
                onClick={() => setIntensity('custom')}
              >
                <strong>自定义</strong>
                <span>容量与每周天数自己决定</span>
                <span>适合节奏不固定的阶段</span>
                <small>容量 60–900 分钟，每周 1–7 天。</small>
              </button>
            </div>

            {intensity === 'custom' && (
              <div className="onboarding-inline">
                <label>
                  每天可用时间（分钟）
                  <input
                    type="number"
                    min={60}
                    max={900}
                    value={customCapacity}
                    onChange={(event) =>
                      setCustomCapacity(Number(event.target.value))
                    }
                  />
                </label>
                <label>
                  每周目标天数
                  <input
                    type="number"
                    min={1}
                    max={7}
                    value={customWeekly}
                    onChange={(event) =>
                      setCustomWeekly(Number(event.target.value))
                    }
                  />
                </label>
              </div>
            )}
          </section>
        )}

        {step === 3 && (
          <section className="onboarding-section">
            <h2>03 资料</h2>
            <p className="muted">
              按科目添加正在用的书和题。没有也可以先跳过，任务会以粗粒度生成。
            </p>
            {SUBJECTS.map((subject) => {
              const rows = materials.filter(
                (material) => material.subjectCode === subject.code
              );
              return (
                <section className="material-group" key={subject.code}>
                  <h3>{subject.label}</h3>
                  <div className="chip-row">
                    {PRESET_MATERIALS[subject.code].map((entry) => (
                      <button
                        key={entry.title}
                        type="button"
                        className="chip"
                        onClick={() => addPreset(subject.code, entry)}
                      >
                        + {entry.title}
                      </button>
                    ))}
                  </div>
                  {rows.length > 0 && (
                    <ul className="material-list">
                      {rows.map((material) => (
                        <li className="material-row" key={material.id}>
                          <input
                            aria-label={`${subject.label}资料名称`}
                            value={material.title}
                            onChange={(event) =>
                              updateMaterial(material.id, {
                                title: event.target.value
                              })
                            }
                          />
                          <select
                            aria-label="资料类型"
                            value={material.kind}
                            onChange={(event) =>
                              updateMaterial(material.id, {
                                kind: event.target.value as MaterialKind
                              })
                            }
                          >
                            {KIND_OPTIONS.map((option) => (
                              <option key={option.value} value={option.value}>
                                {option.label}
                              </option>
                            ))}
                          </select>
                          <input
                            aria-label="版本"
                            placeholder="版本（可选）"
                            value={material.edition ?? ''}
                            onChange={(event) =>
                              updateMaterial(material.id, {
                                edition: event.target.value
                              })
                            }
                          />
                          <button
                            type="button"
                            onClick={() => removeMaterial(material.id)}
                          >
                            删除
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                  <div className="material-add">
                    <input
                      aria-label={`${subject.label}新资料名称`}
                      placeholder="自由输入资料名称"
                      value={freeTitles[subject.code]}
                      onChange={(event) =>
                        setFreeTitles((current) => ({
                          ...current,
                          [subject.code]: event.target.value
                        }))
                      }
                    />
                    <select
                      aria-label="新资料类型"
                      value={freeKinds[subject.code]}
                      onChange={(event) =>
                        setFreeKinds((current) => ({
                          ...current,
                          [subject.code]: event.target.value as MaterialKind
                        }))
                      }
                    >
                      {KIND_OPTIONS.map((option) => (
                        <option key={option.value} value={option.value}>
                          {option.label}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => addFree(subject.code)}
                    >
                      添加
                    </button>
                  </div>
                </section>
              );
            })}
            {materials.length > 0 && (
              <p className="muted">
                共 {materials.length} 条资料：{materials.map((m) => m.title.trim()).filter(Boolean).join('、')}
              </p>
            )}
          </section>
        )}

        {step === 4 && (
          <section className="onboarding-section">
            <h2>04 AI 追问</h2>
            {aiLoading && <p className="muted">正在读取 AI 设置…</p>}
            {!aiLoading && aiChecked && !aiReady && (
              <div className="onboarding-note">
                未启用 AI 或尚未配置 Key。可以跳过，稍后可在设置里开启。
              </div>
            )}

            {aiReady && (
              <>
                <p className="muted">
                  三个回答只用于生成可编辑草案。发送前会再次确认，不会发送资料备注或日记。
                </p>
                {INTERVIEW_QUESTIONS.map((question, index) => (
                  <label key={question}>
                    {index + 1}. {question}
                    <textarea
                      value={answers[index]}
                      maxLength={500}
                      onChange={(event) =>
                        updateAnswer(index, event.target.value)
                      }
                    />
                  </label>
                ))}

                {!aiDraft && !interviewDismissed && (
                  <button
                    type="button"
                    className="primary"
                    onClick={() => setConfirmOpen(true)}
                  >
                    生成追问草案
                  </button>
                )}

                {interviewDismissed && (
                  <div className="onboarding-note">
                    已跳过 AI 追问，将按档位与资料生成。
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => setInterviewDismissed(false)}
                    >
                      恢复 AI 追问
                    </button>
                  </div>
                )}

                {aiDraft && !interviewDismissed && (
                  <div className="ai-draft">
                    {aiSource === 'fallback' && (
                      <div className="onboarding-note">
                        AI 暂时不可用，以下为规则草案（不会作为 AI 结果提交）。
                      </div>
                    )}
                    <h3>可编辑草案</h3>
                    <label>
                      容量修正（{capacityAdjust >= 0 ? '+' : ''}
                      {capacityAdjust} 分钟，最终 {acceptedCapacity} 分钟）
                      <input
                        type="range"
                        min={-60}
                        max={60}
                        step={5}
                        value={capacityAdjust}
                        onChange={(event) =>
                          setCapacityAdjust(Number(event.target.value))
                        }
                      />
                    </label>
                    <div className="draft-block">
                      <span className="draft-label">风险科目</span>
                      {riskSubjects.length === 0 ? (
                        <span className="muted">未提出风险科目</span>
                      ) : (
                        <div className="chip-row">
                          {riskSubjects.map((code) => (
                            <button
                              key={code}
                              type="button"
                              className="chip"
                              title="点击取消这一项"
                              onClick={() =>
                                setRiskSubjects((current) =>
                                  current.filter((item) => item !== code)
                                )
                              }
                            >
                              {subjectLabel(code)} ×
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <div className="draft-block">
                      <span className="draft-label">画像条目</span>
                      {keptTraits.length === 0 ? (
                        <span className="muted">没有保留的条目</span>
                      ) : (
                        <ul className="draft-list">
                          {keptTraits.map((trait) => (
                            <li key={trait.key}>
                              <span>{trait.text}</span>
                              <button
                                type="button"
                                className="link-button"
                                onClick={() =>
                                  setKeptTraits((current) =>
                                    current.filter(
                                      (item) => item.key !== trait.key
                                    )
                                  )
                                }
                              >
                                取消
                              </button>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                    {aiDraft.rationale && (
                      <p className="muted">{aiDraft.rationale}</p>
                    )}
                    <div className="onboarding-actions">
                      <button
                        type="button"
                        onClick={() => void sendInterview()}
                        disabled={aiBusy}
                      >
                        {aiBusy ? '正在重试…' : '重试 AI'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setInterviewDismissed(true)}
                      >
                        跳过这一步
                      </button>
                    </div>
                  </div>
                )}

                {aiError && (
                  <div className="form-error">
                    {aiError}
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => void sendInterview()}
                      disabled={aiBusy}
                    >
                      重试
                    </button>
                  </div>
                )}

                {confirmOpen && (
                  <div className="confirm-panel">
                    <h3>发送前确认</h3>
                    <p className="muted">
                      只会发送以下字段。资料只发送名称，不含备注。
                    </p>
                    <dl className="kv">
                      <dt>强度档位</dt>
                      <dd>{intensityName(intensity)}</dd>
                      <dt>每日容量</dt>
                      <dd>{effectiveCapacity} 分钟</dd>
                      <dt>资料名称</dt>
                      <dd>
                        {materials.length > 0
                          ? materials.map((m) => m.title.trim()).filter(Boolean).join('、')
                          : '（未添加）'}
                      </dd>
                      <dt>三问回答</dt>
                      <dd>
                        <ol className="confirm-answers">
                          {answers.map((answer, index) => (
                            <li key={index}>{answer.trim() || '（空）'}</li>
                          ))}
                        </ol>
                      </dd>
                    </dl>
                    <div className="onboarding-actions">
                      <button
                        type="button"
                        onClick={() => setConfirmOpen(false)}
                        disabled={aiBusy}
                      >
                        取消
                      </button>
                      <button
                        type="button"
                        className="primary"
                        onClick={() => void sendInterview()}
                        disabled={aiBusy}
                      >
                        {aiBusy ? '正在请求…' : '发送'}
                      </button>
                    </div>
                  </div>
                )}
              </>
            )}
          </section>
        )}

        {step === 5 && (
          <section className="onboarding-section">
            <h2>05 确认</h2>
            <dl className="kv onboarding-summary">
              <dt>称呼</dt>
              <dd>{name.trim() || '（未填写）'}</dd>
              <dt>考试日期</dt>
              <dd>{examDate}</dd>
              <dt>强度档位</dt>
              <dd>
                {intensityName(intensity)} · 每天 {finalCapacity} 分钟 · 每周{' '}
                {effectiveWeekly} 天
              </dd>
              <dt>资料</dt>
              <dd>
                {materials.length === 0
                  ? '未添加资料'
                  : `${materials.length} 条：${materials
                      .map((m) => m.title.trim())
                      .filter(Boolean)
                      .join('、')}`}
              </dd>
              <dt>四科自评</dt>
              <dd>
                {SUBJECTS.map(
                  (subject) => `${subject.label} ${ratings[subject.code]}`
                ).join(' · ')}
              </dd>
              <dt>接受的画像</dt>
              <dd>
                {aiAccepted
                  ? keptTraits.length > 0
                    ? keptTraits.map((trait) => trait.text).join('；')
                    : '（保留容量修正，未保留画像条目）'
                  : '未采用 AI 追问结果'}
              </dd>
            </dl>
            {materials.length === 0 && (
              <p className="onboarding-note">
                未添加资料，任务会以粗粒度生成。
              </p>
            )}

            <div className="preview-head">
              <h3>首日预览</h3>
              <span className="tag">规则生成 · 不联网</span>
            </div>
            {previewLoading && <p className="muted">正在生成首日预览…</p>}
            {preview && (
              <div className="preview-card">
                <div className="preview-title">
                  <strong>{preview.title}</strong>
                  <span>约 {preview.plannedMin} 分钟</span>
                </div>
                <ol className="preview-steps">
                  {preview.steps.map((previewStep, index) => (
                    <li key={index}>
                      <span>{previewStep.text}</span>
                      <span className="preview-min">
                        {previewStep.plannedMin} 分钟
                      </span>
                    </li>
                  ))}
                </ol>
                <p>
                  <strong>完成标准：</strong>
                  {preview.doneCriteria}
                </p>
                <p className="muted">{preview.rationale}</p>
              </div>
            )}
            {!preview && !previewLoading && previewError && (
              <p className="onboarding-note">
                首日预览暂时不可用，仍可直接完成引导。
              </p>
            )}
          </section>
        )}

        {errors.length > 0 && (
          <ul className="errors">
            {errors.map((error) => (
              <li key={error}>{error}</li>
            ))}
          </ul>
        )}

        <div className="onboarding-actions">
          {step > 1 && (
            <button type="button" onClick={previousStep} disabled={saving}>
              上一步
            </button>
          )}
          {step < 5 && (
            <button
              type="button"
              className="primary"
              onClick={nextStep}
              disabled={saving}
            >
              下一步
            </button>
          )}
          {step === 5 && (
            <button
              type="button"
              className="primary"
              onClick={() => void submit()}
              disabled={saving}
            >
              {saving ? '正在建立目标树…' : '完成引导'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
