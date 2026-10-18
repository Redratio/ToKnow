import { logQuickCapture } from './logQuickCapture';
import { nodeAsk } from './nodeAsk';
import { onboardInterview } from './onboardInterview';
import { taskConcretize } from './taskConcretize';
import { taskDebrief } from './taskDebrief';
import type { Capability } from './types';
import type { AiCapabilityInfo } from '../../../shared/types';

/**
 * 设计文档 §3.2 的完整能力地图。本轮实现前 5 个；其余条目留位，
 * 证明“新增能力只注册契约，不改调用链”。
 */
const CAPABILITY_MAP: readonly string[] = [
  'onboard.interview',
  'task.concretize',
  'task.debrief',
  'node.ask',
  'log.quickCapture',
  'day.rebalance',
  'week.review',
  'material.suggest',
  'task.breakdown',
  'material.generateItems',
  'error.rootCause',
  'node.teachBack'
];

const CAPABILITIES = new Map<string, Capability<unknown, unknown>>();

function isZodSchema(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { safeParse?: unknown }).safeParse === 'function'
  );
}

/**
 * 注册一条能力契约。六个必需字段缺一不可；重复 id 也不允许静默覆盖。
 * 任何缺失都会在注册时立刻抛错，而不是等到第一次调用。
 */
export function register<I, O>(capability: Capability<I, O>): void {
  if (typeof capability !== 'object' || capability === null) {
    throw new Error('INVALID_CAPABILITY');
  }
  const fields = capability as unknown as Record<string, unknown>;
  const required = [
    'id',
    'input',
    'output',
    'systemPrompt',
    'buildUserMessage',
    'fallback'
  ];
  for (const field of required) {
    if (fields[field] === undefined || fields[field] === null) {
      throw new Error(`INVALID_CAPABILITY:${field}`);
    }
  }

  if (typeof fields.id !== 'string' || fields.id.trim().length === 0) {
    throw new Error('INVALID_CAPABILITY:id');
  }
  if (!isZodSchema(fields.input)) {
    throw new Error('INVALID_CAPABILITY:input');
  }
  if (!isZodSchema(fields.output)) {
    throw new Error('INVALID_CAPABILITY:output');
  }
  if (
    typeof fields.systemPrompt !== 'string' ||
    fields.systemPrompt.trim().length === 0
  ) {
    throw new Error('INVALID_CAPABILITY:systemPrompt');
  }
  if (typeof fields.buildUserMessage !== 'function') {
    throw new Error('INVALID_CAPABILITY:buildUserMessage');
  }
  if (typeof fields.fallback !== 'function') {
    throw new Error('INVALID_CAPABILITY:fallback');
  }
  // requiresProfile 缺省为 true；只有明确声明 false 时才允许无档案调用，
  // 此时必须提供独立的上下文构造函数。
  if (
    fields.requiresProfile === false &&
    typeof fields.buildStandaloneContext !== 'function'
  ) {
    throw new Error('INVALID_CAPABILITY:buildStandaloneContext');
  }

  const id = fields.id;
  if (CAPABILITIES.has(id)) {
    throw new Error(`DUPLICATE_CAPABILITY:${id}`);
  }
  CAPABILITIES.set(id, capability as unknown as Capability<unknown, unknown>);
}

export function getCapability(id: string): Capability<unknown, unknown> {
  const capability = typeof id === 'string' ? CAPABILITIES.get(id) : undefined;
  if (!capability) throw new Error('UNKNOWN_CAPABILITY');
  return capability;
}

export function listCapabilities(): AiCapabilityInfo[] {
  return CAPABILITY_MAP.map((id) => ({
    id,
    implemented: CAPABILITIES.has(id)
  }));
}

// 本轮实现的五个能力在模块加载时注册。其余 7 项保持未实现。
register(onboardInterview);
register(taskConcretize);
register(taskDebrief);
register(nodeAsk);
register(logQuickCapture);
