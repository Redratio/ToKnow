import type { AiContext, MaterialView } from '../aiContext';
import { clampInt, truncate } from './prompts';
import type { ConcretizeInput, ConcretizeOutput } from './schemas';

/**
 * 规则草稿的唯一来源：`task.concretize` 的回退、引导预览与任务卡片的
 * 「规则草稿」都走这里，避免出现第二套标题/时长规则。
 *
 * 附加的 `specificity: 'coarse'` 只用于渲染层标注草稿性质；
 * `ConcretizeOut` 会忽略这个额外字段。
 */
export type RuleDraft = ConcretizeOutput & { specificity: 'coarse' };

function pickMaterial(ctx: AiContext): MaterialView | undefined {
  // 1. 任务已绑定的材料（且必须仍在本次上下文的材料列表中）。
  const taskMaterialId = ctx.task?.materialId;
  if (taskMaterialId) {
    const bound = ctx.materials.find(
      (material) => material.id === taskMaterialId
    );
    if (bound) return bound;
  }

  // 2. 与节点同科目的第一条材料。
  const subjectCode = ctx.node?.subjectCode;
  if (subjectCode) {
    const sameSubject = ctx.materials.find(
      (material) => material.subjectCode === subjectCode
    );
    if (sameSubject) return sameSubject;
  }

  // 3. 兜底：材料库第一条。
  return ctx.materials[0];
}

export function buildRuleDraft(
  ctx: AiContext,
  input: ConcretizeInput
): RuleDraft {
  const material = pickMaterial(ctx);
  const nodeOrTaskTitle =
    ctx.node?.title ?? ctx.task?.title ?? input.hint ?? '复习';
  const title =
    truncate(
      material ? `${material.title} · ${nodeOrTaskTitle}` : nodeOrTaskTitle,
      60
    ) || '复习';

  const plannedMin = clampInt(
    ctx.task?.plannedMin ?? ctx.profile.capacityMin / 4,
    10,
    120
  );
  const firstMin = clampInt(plannedMin * 0.7, 1, 120);
  const secondMin = clampInt(plannedMin - firstMin, 1, 120);

  return {
    title,
    materialId: material?.id ?? null,
    materialRef: truncate(
      ctx.task?.materialRef ?? (material ? '自选范围' : ''),
      60
    ),
    plannedMin,
    steps: [
      {
        text: truncate(`完成「${title}」的主练习，不翻书`, 60),
        plannedMin: firstMin
      },
      {
        text: truncate('对答案，记录错题号与错因', 60),
        plannedMin: secondMin
      }
    ],
    doneCriteria: truncate('能不看资料复述要点，并说出错题原因', 80),
    rationale: truncate('未使用 AI：按节点、材料与可用时长生成粗任务。', 200),
    suggestedMaterial: null,
    specificity: 'coarse'
  };
}
