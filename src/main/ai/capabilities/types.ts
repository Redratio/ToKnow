import type { ZodType } from 'zod';
import type { AiContext } from '../aiContext';

/**
 * 一条能力契约。注册表会校验六个必需字段全部存在：
 * id / input / output / systemPrompt / buildUserMessage / fallback。
 *
 * `requiresProfile` 缺省视为 true。需要 `buildStandaloneContext` 的能力
 * （例如引导期尚无档案的 `onboard.interview`）必须声明 false，并提供
 * 仅基于已校验输入构造上下文的函数。
 */
export interface Capability<I, O> {
  id: string;
  input: ZodType<I>;
  output: ZodType<O>;
  systemPrompt: string;
  buildUserMessage(ctx: AiContext, input: I): string;
  fallback(ctx: AiContext, input: I): O;
  requiresProfile?: boolean;
  buildStandaloneContext?(input: I): AiContext;
}
