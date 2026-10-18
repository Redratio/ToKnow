import { z } from 'zod';
import { isCalendarDate } from '../../../shared/date';

const SubjectCode = z.enum(['math', 'english', 'politics', '825']);
const CalendarDate = z
  .string()
  .refine(isCalendarDate, { message: 'invalid_calendar_date' });
const MaterialKind = z.enum([
  'book',
  'question_bank',
  'past_paper',
  'notes',
  'other'
]);

/* -------------------------------------------------------------------------- */
/* Inputs                                                                      */
/* -------------------------------------------------------------------------- */

export const OnboardInterviewIn = z.object({
  /** 设计文档 §5.3 的三问回答，顺序固定。 */
  answers: z.tuple([
    z.string().trim().min(1).max(500),
    z.string().trim().min(1).max(500),
    z.string().trim().min(1).max(500)
  ]),
  /** 引导期尚无档案，档位/容量/材料由渲染层随当前步骤输入传入。 */
  intensity: z.enum(['floor', 'standard', 'sprint', 'custom']),
  capacityMin: z.number().int().min(60).max(900),
  materials: z
    .array(
      z.object({
        title: z.string().trim().min(1).max(60),
        kind: MaterialKind,
        subjectCode: SubjectCode
      })
    )
    .max(40)
});

export const ConcretizeIn = z.object({
  /** 可选的用户补充要求；不能用来覆盖主进程重建的上下文。 */
  hint: z.string().trim().max(200).optional()
});

export const DebriefIn = z.object({
  /** 用户主动写进复盘框的本次输入，可以发送。 */
  reflection: z.string().trim().min(1).max(600)
});

export const NodeAskIn = z.object({
  question: z.string().trim().min(1).max(600)
});

export const QuickCaptureIn = z.object({
  text: z.string().trim().min(1).max(500),
  date: CalendarDate.optional()
});

/* -------------------------------------------------------------------------- */
/* Outputs                                                                     */
/* -------------------------------------------------------------------------- */

export const OnboardInterviewOut = z.object({
  capacityAdjustMin: z.number().int().min(-60).max(60),
  riskSubjects: z.array(SubjectCode).max(4),
  traits: z
    .array(
      z.object({
        key: z.string().min(1).max(40),
        text: z.string().min(1).max(80),
        confidence: z.number().min(0).max(1)
      })
    )
    .min(1)
    .max(4),
  rationale: z.string().min(1).max(200)
});

export const ConcretizeOut = z.object({
  title: z.string().min(1).max(60),
  materialId: z.string().nullable(),
  materialRef: z.string().max(60),
  plannedMin: z.number().int().min(10).max(180),
  steps: z
    .array(
      z.object({
        text: z.string().min(1).max(60),
        plannedMin: z.number().int().min(1).max(120)
      })
    )
    .min(1)
    .max(6),
  doneCriteria: z.string().min(1).max(80),
  rationale: z.string().max(200),
  suggestedMaterial: z
    .object({
      title: z.string().max(60),
      kind: MaterialKind
    })
    .nullable()
});

export const DebriefOut = z.object({
  blockerType: z.enum([
    'concept',
    'calculation',
    'misread',
    'time',
    'state',
    'none'
  ]),
  nextAction: z.string().trim().max(120).nullable()
});

export const NodeAskOut = z.object({
  answer: z.string().trim().min(1).max(2000),
  suggestedNext: z.string().trim().max(120).nullable()
});

export const QuickCaptureOut = z.object({
  kind: z.enum(['task', 'timeblock', 'note']),
  title: z.string().trim().min(1).max(60),
  date: CalendarDate.optional(),
  plannedMin: z.number().int().min(5).max(600).optional(),
  subjectCode: SubjectCode.optional()
});

/* -------------------------------------------------------------------------- */
/* Inferred types                                                              */
/* -------------------------------------------------------------------------- */

export type OnboardInterviewInput = z.infer<typeof OnboardInterviewIn>;
export type OnboardInterviewOutput = z.infer<typeof OnboardInterviewOut>;
export type ConcretizeInput = z.infer<typeof ConcretizeIn>;
export type ConcretizeOutput = z.infer<typeof ConcretizeOut>;
export type DebriefInput = z.infer<typeof DebriefIn>;
export type DebriefOutput = z.infer<typeof DebriefOut>;
export type NodeAskInput = z.infer<typeof NodeAskIn>;
export type NodeAskOutput = z.infer<typeof NodeAskOut>;
export type QuickCaptureInput = z.infer<typeof QuickCaptureIn>;
export type QuickCaptureOutput = z.infer<typeof QuickCaptureOut>;
