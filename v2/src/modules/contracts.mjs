import { z } from 'zod'
import {course,assessment} from './course.mjs'

export const key = z.string().regex(/^[a-zA-Z0-9:_-]{1,128}$/)
const topic = z.string().trim().min(1).max(120)
const detail = z.string().trim().min(1).max(2000)
const positive=z.number().int().positive().safe()
const citation=z.object({
  uid:z.string().uuid(),version:positive,section:positive,
  offset:z.number().int().nonnegative().safe().optional(),
  quote:z.string().min(1).max(800).refine(s=>s.isWellFormed() && !!s.trim()),
  role:z.enum(['exercise','nextExercise','concept']),
  kind:z.enum(['original','adapted','reference'])
}).strict()
export const query = z.object({topic: topic.optional()}).strict()
export const change = z.object({
  policy: z.literal('record'), requestId: key, sourceId: key,
  topic, expectedVersion: z.number().int().min(0).max(2147483646),
  course:course.optional(),assessment:assessment.optional(),steps:z.array(assessment).min(1).max(3).optional(),
  basis: z.enum(['self_report','inference','correction','observed']),
  attempt: detail, assistance: z.enum(['unknown','none','hint','solution']),inProgress:z.literal(true).optional(),
  returnToDraft:positive.optional(),
  continueWith:z.union([z.string().trim().min(1).max(80),z.literal(false)]).optional(),
  nextExercise:z.string().trim().max(2000).default(''),exercise:detail.optional(),citations:z.array(citation).min(1).max(4).optional()
}).strict()
export const transcript = z.object({
  policy: z.literal('record'), sourceId: key, conversationId: key,
  user: z.string(), assistant: z.string().min(1),
  messages: z.array(z.object({
    id:key, role:z.enum(['user','assistant']), text:z.string(),
    phase:z.string().nullable(),
    parts:z.array(z.discriminatedUnion('type',[
      z.object({type:z.literal('text'),text:z.string()}).strict(),
      z.object({type:z.literal('image'),digest:z.string().regex(/^[a-f0-9]{64}$/)}).strict()
    ])).optional()
  }).strict()).min(2).optional()
}).strict()
