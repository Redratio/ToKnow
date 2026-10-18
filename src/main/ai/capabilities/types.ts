import type { ZodType } from 'zod';
import type { AiContext } from '../aiContext';

/**
 * 一条能力契约。注册表会校验六个必需字段全部存在：
 * id / input / output / systemPrompt / buildUserMessage / fallback。
 */
export interface Capability<I, O> {
  id: string;
  input: ZodType<I>;
  output: ZodType<O>;
  systemPrompt: string;
  buildUserMessage(ctx: AiContext, input: I): string;
  fallback(ctx: AiContext, input: I): O;
}
