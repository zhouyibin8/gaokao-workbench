import { useEffect, useState } from 'react';
import { db } from './db';

export type Role = 'tutor' | 'tutorVision' | 'vision' | 'sheet' | 'reasoning' | 'writing' | 'fast';
export const ROLES: { id: Role; label: string; hint: string }[] = [
  { id: 'vision', label: '识别（vision）', hint: '题目、手写解答、作文的转写，需视觉模型' },
  { id: 'sheet', label: '整页批改', hint: '默认沿用 vision 平台和模型；需使用支持图片的模型，DeepSeek Pro 不支持图片，可单独设置' },
  { id:'tutor',label:'讲解 / 追问',hint:'文字与公式' },
  { id:'tutorVision',label:'看图讲解',hint:'请使用支持图片的模型' },
  { id: 'reasoning', label: '推理（reasoning）', hint: '诊断、解题、变式题、答案校验' },
  { id: 'writing', label: '写作（writing）', hint: '作文批改、Notes、周报' },
  { id: 'fast', label: '快速（fast）', hint: '查词、简单分类' },
];

export type Platform = 'deepseek' | 'ark' | 'bailian' | 'custom';

/** 某个角色改用另一个平台（例如 vision 用百炼/方舟的视觉模型） */
export interface RoleProvider {
  enabled: boolean;
  platform: Platform;
  baseURL: string;
  apiKey: string;
}

export interface Settings {
  apiKey: string;
  platform: Platform;
  baseURL: string;
  transport: 'direct' | 'relay';
  relayURL: string;
  models: Record<Role, string>;
  /** 每个角色可单独指定平台；不启用时用上面的主平台 */
  roleProviders: Partial<Record<Role, RoleProvider>>;
  /** 每个角色附加到请求体的 JSON（如关闭深度思考），默认空 */
  extraBody: Record<Role, string>;
  timeoutMs: number;
  price: Record<string, { inPer1k: number; outPer1k: number }>;
  monthlySoftLimitCNY: number;
  /** 旧版单一间隔表（已不用，留着兼容旧设置） */
  srsIntervals: number[];
  /** 两种复习方式各自的间隔（天） */
  trackIntervals: { 解题: number[]; 背诵: number[] };
  customTrackIntervals?: Partial<Record<'解题' | '背诵', boolean>>;
  dailyReviewCap: number;
  /** 复习时先回忆「核心一句话」（知识检验） */
  knowledgeCheck: boolean;
  /** 语文、英语错题是否走完整复习闭环（默认否，SPEC 4.8） */
  fullLoop: { 语文: boolean; 英语: boolean };
  /** 单词每天最多复习 */
  dailyVocabCap: number;
  /** 高考开考时间（北京时间，YYYY-MM-DDTHH:mm），侧栏倒计时用 */
  gaokaoAt: string;
}

/** 2028 年高考：6 月 7 日上午 9:00 第一科（语文）开考 */
export const DEFAULT_GAOKAO_AT = '2028-06-07T09:00';
/** 北京时间的开考时刻（毫秒） */
export function gaokaoTime(s: Pick<Settings, 'gaokaoAt'> | null): number {
  const v = s?.gaokaoAt && /^\d{4}-\d\d-\d\dT\d\d:\d\d$/.test(s.gaokaoAt) ? s.gaokaoAt : DEFAULT_GAOKAO_AT;
  return Date.parse(`${v}:00+08:00`);
}

/** 这道错题走轻量流程（语文、英语默认） */
export function isLight(subject: string, s: Pick<Settings, 'fullLoop'>): boolean {
  return (subject === '语文' || subject === '英语') && !s.fullLoop?.[subject];
}
/** 这道题进不进每日复习：轻量科目的题默认不进，除非单独选了「仍加入每日复习」 */
export function inDailyReview(m: { subject: string; inReview?: boolean; deletedAt?: number }, s: Pick<Settings, 'fullLoop'>): boolean {
  return !m.deletedAt && (!isLight(m.subject, s) || !!m.inReview);
}
const PREVIOUS_TRACK_INTERVALS = { 解题: [3, 8, 21, 45, 90], 背诵: [1, 2, 4, 7, 15, 30, 60] };
export const DEFAULT_TRACK_INTERVALS = { 解题: [5, 12, 30, 60, 90], 背诵: [3, 5, 10, 20, 30, 45, 60] };
export function resolveTrackIntervals(stored?: Partial<Settings['trackIntervals']>, custom?: Settings['customTrackIntervals']): Settings['trackIntervals'] {
  const resolve = (track: '解题' | '背诵') => {
    const value = stored?.[track];
    return value?.length && (custom?.[track] || value.join() !== PREVIOUS_TRACK_INTERVALS[track].join())
      ? value : DEFAULT_TRACK_INTERVALS[track];
  };
  return { 解题: resolve('解题'), 背诵: resolve('背诵') };
}

export function intervalsFor(s: Pick<Settings, 'trackIntervals'>, track: '解题' | '背诵'): number[] {
  return s.trackIntervals?.[track]?.length ? s.trackIntervals[track] : DEFAULT_TRACK_INTERVALS[track];
}

/**
 * 关闭深度思考的参数（省 token）。识别、查词、批改大多不需要深度思考，
 * 默认对 vision / fast / writing 关闭；reasoning 保持模型默认。
 */
export interface PlatformPreset {
  label: string;
  baseURL: string;
  console: string;
  note: string;
  /** 关闭深度思考的附加参数（vision / writing / fast 用） */
  noThinking: string;
  /** reasoning 角色的附加参数（例如降低思考强度省 token） */
  reasoningExtra?: string;
  tutorVisionExtra?: string;
  sheetExtra?: string;
  /** 选择该平台时预填的模型名 */
  defaultModels?: Partial<Record<Role, string>>;
}

export const PLATFORM_PRESETS: Record<Platform, PlatformPreset> = {
  deepseek: {
    label: 'DeepSeek',
    baseURL: 'https://api.deepseek.com',
    console: 'https://platform.deepseek.com/',
    note: 'DeepSeek 默认用 Flash 处理图片；看图讲解和整页批改采用低强度思考，普通识别关闭思考。Pro 仅支持文字输入。',
    noThinking: '{"thinking":{"type":"disabled"}}',
    reasoningExtra: '{"thinking":{"type":"enabled"},"reasoning_effort":"low"}',
    tutorVisionExtra: '{"thinking":{"type":"enabled"},"reasoning_effort":"low"}',
    sheetExtra: '{"thinking":{"type":"enabled"},"reasoning_effort":"low"}',
    defaultModels: { tutor:'deepseek-flash', tutorVision:'deepseek-flash', vision: 'deepseek-flash', sheet: 'deepseek-flash', reasoning: 'deepseek-flash', writing: 'deepseek-flash', fast: 'deepseek-flash' },
  },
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

const LEGACY_TUTOR_THINKING = '{"thinking":{"type":"enabled"},"reasoning_effort":"high"}';

export const NO_THINKING_ROLES: Role[] = ['vision', 'sheet', 'writing', 'fast'];

/** 切换平台时更新附加参数：只替换空值或其他平台的预设值，不覆盖手动改过的 */
export function extraBodyForPlatform(cur: Record<Role, string>, platform: Platform): Record<Role, string> {
  const presets = new Set(Object.values(PLATFORM_PRESETS).flatMap((p) => [p.noThinking, p.reasoningExtra || '']).filter(Boolean));
  const next = { ...cur };
  for (const r of NO_THINKING_ROLES) {
    const v = (cur[r] || '').trim();
    if (!v || presets.has(v)) next[r] = PLATFORM_PRESETS[platform].noThinking;
  }
  for (const role of ['tutor', 'tutorVision'] as const) {
    const value = (cur[role] || '').trim();
    if (!value || presets.has(value)) next[role] = PLATFORM_PRESETS[platform].noThinking;
  }
  const tv = (cur.tutorVision || '').trim();
  if (!tv || presets.has(tv)) next.tutorVision = platform === 'deepseek' ? PLATFORM_PRESETS.deepseek.tutorVisionExtra! : PLATFORM_PRESETS[platform].noThinking;
  const sh = (cur.sheet || '').trim();
  if (!sh || presets.has(sh)) next.sheet = platform === 'deepseek' ? PLATFORM_PRESETS.deepseek.sheetExtra! : PLATFORM_PRESETS[platform].noThinking;
  const rv = (cur.reasoning || '').trim();
  if (!rv || presets.has(rv)) next.reasoning = PLATFORM_PRESETS[platform].reasoningExtra || '';
  return next;
}

/** 切换平台时预填模型名：只替换空值或其他平台的预设模型名 */
export function modelsForPlatform(cur: Record<Role, string>, platform: Platform): Record<Role, string> {

  const next = { ...cur };
  for (const r of Object.keys(next) as Role[]) {
    const v = (cur[r] || '').trim();
    const presets = new Set(Object.values(PLATFORM_PRESETS).map(p=>p.defaultModels?.[r]));
    const d = PLATFORM_PRESETS[platform].defaultModels?.[r];
    if (!v || presets.has(v)) next[r] = d || (presets.has(v) ? '' : v);
  }
  return next;
}

export const DEFAULT_SETTINGS: Settings = {
  apiKey: '',
  platform: 'deepseek',
  baseURL: PLATFORM_PRESETS.deepseek.baseURL,
  transport: 'direct', // DeepSeek 允许浏览器直连；改用不允许跨域的平台时再切到中转
  relayURL: '/api/llm',
  models: { tutor:'', tutorVision:'', vision: '', sheet: '', reasoning: '', writing: '', fast: '' },
  roleProviders: {},
  extraBody: { tutor:'', tutorVision:'', vision: '', sheet: '', reasoning: '', writing: '', fast: '' }, // 首次加载时按平台填入关闭思考的参数
  timeoutMs: 60000,
  price: {},
  monthlySoftLimitCNY: 50,
  srsIntervals: [1, 3, 7, 15, 30],
  trackIntervals: DEFAULT_TRACK_INTERVALS,
  dailyReviewCap: 20,
  knowledgeCheck: true,
  fullLoop: { 语文: false, 英语: false },
  dailyVocabCap: 30,
  gaokaoAt: DEFAULT_GAOKAO_AT,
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
    roleProviders: { ...(stored.roleProviders || {}) },
    trackIntervals: resolveTrackIntervals(stored.trackIntervals, stored.customTrackIntervals),
  };
  for(const role of ['tutor','tutorVision'] as const){
    if(stored.models?.[role]===undefined) cache.models[role]=modelsForPlatform(cache.models,cache.platform)[role];
    if(stored.extraBody?.[role]===undefined) cache.extraBody[role]=extraBodyForPlatform(cache.extraBody,cache.platform)[role];
  }
  // Upgrade only the previous bundled defaults, keeping custom model/provider settings.
  for (const role of ['tutor', 'tutorVision'] as const) {
    const legacyModel = role === 'tutor' ? 'deepseek-v4-pro' : 'deepseek-flash';
    if (cache.platform === 'deepseek' && !cache.roleProviders[role]?.enabled &&
        stored.models?.[role] === legacyModel && stored.extraBody?.[role] === LEGACY_TUTOR_THINKING) {
      cache.models[role] = 'deepseek-flash';
      cache.extraBody[role] = PLATFORM_PRESETS.deepseek.noThinking;
    }
  }
  if (!row) {
    cache.extraBody = extraBodyForPlatform(cache.extraBody, cache.platform);
    cache.models = modelsForPlatform(cache.models, cache.platform);
  }
  if (!stored.models?.sheet) cache.models.sheet = cache.models.vision;
  if (stored.extraBody?.sheet === undefined) cache.extraBody.sheet = extraBodyForPlatform(cache.extraBody, cache.platform).sheet;
  // Migrate only the known DeepSeek Flash default from thinking-disabled to low thinking.
  if (cache.platform === 'deepseek' && !cache.roleProviders.tutorVision?.enabled &&
      stored.models?.tutorVision === 'deepseek-flash' && stored.extraBody?.tutorVision === PLATFORM_PRESETS.deepseek.noThinking) {
    cache.extraBody.tutorVision = PLATFORM_PRESETS.deepseek.tutorVisionExtra!;
  }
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

/** 某个角色实际使用的平台、地址和 Key */
export function providerFor(s: Settings, role: Role): { platform: Platform; baseURL: string; apiKey: string; override: boolean } {
  const o = s.roleProviders[role];
  if (o?.enabled) return { platform: o.platform, baseURL: o.baseURL, apiKey: o.apiKey, override: true };
  if (role === 'sheet') return providerFor(s, 'vision');
  return { platform: s.platform, baseURL: s.baseURL, apiKey: s.apiKey, override: false };
}

/** 数据被整体替换后（导入备份）重新读取设置 */
export async function reloadSettings(): Promise<Settings> {
  cache = null;
  const s = await loadSettings();
  listeners.forEach((l) => l(s));
  return s;
}
