import { useEffect, useState } from 'react';
import { db } from './db';

export type Role = 'vision' | 'reasoning' | 'writing' | 'fast';
export const ROLES: { id: Role; label: string; hint: string }[] = [
  { id: 'vision', label: '识别（vision）', hint: '题目、手写解答、作文的转写，需视觉模型' },
  { id: 'reasoning', label: '推理（reasoning）', hint: '诊断、解题、变式题、答案校验' },
  { id: 'writing', label: '写作（writing）', hint: '作文批改、Notes、周报' },
  { id: 'fast', label: '快速（fast）', hint: '查词、简单分类' },
];

export interface Settings {
  apiKey: string;
  platform: 'ark' | 'bailian' | 'custom';
  baseURL: string;
  transport: 'direct' | 'relay';
  relayURL: string;
  models: Record<Role, string>;
  /** 每个角色附加到请求体的 JSON（如关闭深度思考），默认空 */
  extraBody: Record<Role, string>;
  timeoutMs: number;
  price: Record<string, { inPer1k: number; outPer1k: number }>;
  monthlySoftLimitCNY: number;
  srsIntervals: number[];
  dailyReviewCap: number;
}

/**
 * 关闭深度思考的参数（省 token）。识别、查词、批改大多不需要深度思考，
 * 默认对 vision / fast / writing 关闭；reasoning 保持模型默认。
 */
export interface PlatformPreset { label: string; baseURL: string; console: string; note: string; noThinking: string }

export const PLATFORM_PRESETS: Record<Settings['platform'], PlatformPreset> = {
  ark: {
    label: '火山方舟（豆包）',
    baseURL: 'https://ark.cn-beijing.volces.com/api/v3',
    noThinking: '{"thinking":{"type":"disabled"}}',
    console: 'https://console.volcengine.com/ark',
    note: '模型名填控制台「在线推理」里的 Model ID（如 doubao-seed-…）或推理接入点 ID（ep-…）。',
  },
  bailian: {
    label: '阿里云百炼（通义千问）',
    baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    noThinking: '{"enable_thinking":false}',
    console: 'https://bailian.console.aliyun.com/',
    note: '模型名填百炼模型广场里的模型 Code（如 qwen-vl-max、qwen-plus）。',
  },
  custom: { label: '自定义（OpenAI 兼容）', baseURL: '', console: '', note: '', noThinking: '' },
};

export const NO_THINKING_ROLES: Role[] = ['vision', 'writing', 'fast'];

/** 切换平台时更新附加参数：只替换空值或其他平台的预设值，不覆盖手动改过的 */
export function extraBodyForPlatform(cur: Record<Role, string>, platform: Settings['platform']): Record<Role, string> {
  const presets = new Set(Object.values(PLATFORM_PRESETS).map((p) => p.noThinking).filter(Boolean));
  const next = { ...cur };
  for (const r of NO_THINKING_ROLES) {
    const v = (cur[r] || '').trim();
    if (!v || presets.has(v)) next[r] = PLATFORM_PRESETS[platform].noThinking;
  }
  return next;
}

export const DEFAULT_SETTINGS: Settings = {
  apiKey: '',
  platform: 'ark',
  baseURL: PLATFORM_PRESETS.ark.baseURL,
  transport: 'relay',
  relayURL: '/api/llm',
  models: { vision: '', reasoning: '', writing: '', fast: '' },
  extraBody: { vision: '', reasoning: '', writing: '', fast: '' }, // 首次加载时按平台填入关闭思考的参数
  timeoutMs: 60000,
  price: {},
  monthlySoftLimitCNY: 50,
  srsIntervals: [1, 3, 7, 15, 30],
  dailyReviewCap: 20,
};

const KEY = 'settings';
let cache: Settings | null = null;
const listeners = new Set<(s: Settings) => void>();

export async function loadSettings(): Promise<Settings> {
  if (cache) return cache;
  const row = await db.kv.get(KEY);
  const stored = (row?.value || {}) as Partial<Settings>;
  cache = {
    ...DEFAULT_SETTINGS,
    ...stored,
    models: { ...DEFAULT_SETTINGS.models, ...(stored.models || {}) },
    extraBody: { ...DEFAULT_SETTINGS.extraBody, ...(stored.extraBody || {}) },
  };
  if (!row) cache.extraBody = extraBodyForPlatform(cache.extraBody, cache.platform);
  return cache;
}

export async function saveSettings(patch: Partial<Settings>): Promise<Settings> {
  const cur = await loadSettings();
  cache = { ...cur, ...patch };
  await db.kv.put({ key: KEY, value: cache });
  listeners.forEach((l) => l(cache!));
  return cache;
}

export function useSettings(): Settings | null {
  const [s, setS] = useState<Settings | null>(cache);
  useEffect(() => {
    loadSettings().then(setS);
    listeners.add(setS);
    return () => {
      listeners.delete(setS);
    };
  }, []);
  return s;
}
