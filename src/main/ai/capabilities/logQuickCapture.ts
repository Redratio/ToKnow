import type { AiContext } from '../aiContext';
import { buildSystemPrompt, truncate } from './prompts';
import {
  QuickCaptureIn,
  QuickCaptureOut,
  type QuickCaptureInput,
  type QuickCaptureOutput
} from './schemas';
import type { Capability } from './types';

const OUTPUT_SHAPE = `{
  "kind": "task" | "timeblock" | "note",
  "title": "不超过 60 字",
  "date": "可选，YYYY-MM-DD",
  "plannedMin": "可选，1 到 600 的整数",
  "subjectCode": "可选，math | english | politics | 825"
}`;

export const logQuickCapture: Capability<
  QuickCaptureInput,
  QuickCaptureOutput
> = {
  id: 'log.quickCapture',
  input: QuickCaptureIn,
  output: QuickCaptureOut,
  systemPrompt: buildSystemPrompt(
    '把用户的一句随手记录解析成可编辑的任务、时间块或纯文本记录。只使用本次输入与当周任务标题，不得读取日记原文。',
    OUTPUT_SHAPE
  ),
  buildUserMessage(ctx: AiContext, input: QuickCaptureInput): string {
    // 白名单：用户当次输入、当周任务标题。
    const whitelisted = {
      text: input.text,
      date: input.date ?? null,
      weekTaskTitles: (ctx.weekTaskTitles ?? []).slice(0, 24)
    };
    return [
      '请把下面这句话解析为 JSON；无法确定时 kind 用 "note"，不要编造时间或科目。',
      `上下文 JSON：${JSON.stringify(whitelisted)}`
    ].join('\n');
  },
  fallback(_ctx: AiContext, input: QuickCaptureInput): QuickCaptureOutput {
    // 无 AI 时只存为纯文本记录，不做任何解析。
    const output: QuickCaptureOutput = {
      kind: 'note',
      title: truncate(input.text, 60) || '随手记录'
    };
    if (input.date) output.date = input.date;
    return output;
  }
};
