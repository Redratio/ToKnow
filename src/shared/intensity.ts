import type { Intensity } from './types';

/**
 * 三档强度是产品里唯一的预设来源。服务端以这里为准覆盖客户端传来的
 * 容量与每周天数，渲染层只负责把同样的文案展示出来。
 */
export const INTENSITY_PRESETS = {
  floor: {
    label: '保底',
    dailyCapacityMin: 180,
    weeklyTargetDays: 5,
    hint: '课多、实习或状态差的时候用。连续三天做不到，系统会把主线缩到 20 分钟。'
  },
  standard: {
    label: '标准',
    dailyCapacityMin: 300,
    weeklyTargetDays: 6,
    hint: '常规备考节奏。每周留一天不排主线，用来补进度。'
  },
  sprint: {
    label: '冲刺',
    dailyCapacityMin: 420,
    weeklyTargetDays: 7,
    hint: '脱产或假期。强度高，系统会盯着你的实际完成率下调。'
  }
} as const;

export type PresetIntensity = keyof typeof INTENSITY_PRESETS;

export function isPresetIntensity(value: string): value is PresetIntensity {
  return value === 'floor' || value === 'standard' || value === 'sprint';
}

export interface ResolvedIntensity {
  dailyCapacityMin: number;
  weeklyTargetDays: number;
  capacitySource: 'intensity' | 'user';
}

/**
 * 解析有效容量与每周天数。预设档位永远覆盖客户端值；只有自定义档位
 * 才使用传入值。调用方负责对自定义值做范围校验（服务端）或夹取（预览）。
 */
export function resolveIntensity(
  intensity: Intensity,
  dailyCapacityMin: number,
  weeklyTargetDays: number
): ResolvedIntensity {
  if (isPresetIntensity(intensity)) {
    const preset = INTENSITY_PRESETS[intensity];
    return {
      dailyCapacityMin: preset.dailyCapacityMin,
      weeklyTargetDays: preset.weeklyTargetDays,
      capacitySource: 'intensity'
    };
  }
  return {
    dailyCapacityMin,
    weeklyTargetDays,
    capacitySource: 'user'
  };
}
