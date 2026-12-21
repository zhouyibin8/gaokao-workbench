import data from '../../data/error-causes.json';
import type { Subject } from './types';

export interface CauseItem {
  code: string;
  name: string;
  subjects?: string[];
}
export interface CauseGroup {
  code: string;
  name: string;
  items: CauseItem[];
}
export const CAUSE_GROUPS = (data as { groups: CauseGroup[] }).groups;

export function causesFor(subject: Subject): CauseGroup[] {
  return CAUSE_GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => !i.subjects || i.subjects.includes(subject)) }));
}
const ALL = new Map(CAUSE_GROUPS.flatMap((g) => g.items.map((i) => [i.code, i.name] as const)));
export function causeName(code: string): string {
  const custom = parseCustomCause(code);
  return ALL.get(code) || (custom ? custom.text : code);
}
export function isCauseCode(code: string): boolean {
  return ALL.has(code);
}

/**
 * 自定义错因：学生在某一类后面自己写的，存成「组代码:文字」，例如 "K:没注意单位换算"。
 * 不参与 AI 的错因列表，但会作为学生的判断发给诊断。
 */
const GROUP_CODES = new Set(CAUSE_GROUPS.map((g) => g.code));
export function customCause(group: string, text: string): string {
  return `${group}:${text.trim().replace(/[:\n]/g, ' ').slice(0, 30)}`;
}
export function parseCustomCause(code: string): { group: string; text: string } | null {
  const i = code.indexOf(':');
  if (i < 1) return null;
  const group = code.slice(0, i);
  return GROUP_CODES.has(group) ? { group, text: code.slice(i + 1) } : null;
}
export function causeGroupName(group: string): string {
  return CAUSE_GROUPS.find((g) => g.code === group)?.name || group;
}
/** 给模型看的写法：标准错因用代码，自定义的写成「K类（学生自述：…）」 */
export function causeForPrompt(code: string): string {
  const c = parseCustomCause(code);
  return c ? `${c.group}类（学生自述：${c.text}）` : code;
}

const RECENT_KEY = 'customCauses';
/** 用过的自定义错因（本机记住，下次直接点） */
export function recentCustomCauses(): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(RECENT_KEY) || '[]');
    return Array.isArray(v) ? v.filter((x) => typeof x === 'string' && parseCustomCause(x)) : [];
  } catch {
    return [];
  }
}
export function rememberCustomCauses(codes: string[]) {
  const custom = codes.filter((c) => parseCustomCause(c));
  if (!custom.length) return;
  const all = [...custom, ...recentCustomCauses().filter((c) => !custom.includes(c))].slice(0, 30);
  localStorage.setItem(RECENT_KEY, JSON.stringify(all));
}

/** 只要和学生选的错因有交集就算一致（不完全依赖模型自己报的 agrees）；自定义错因按大类比较 */
export function causesAgree(ai: string[], mine: string[], fallback: boolean): boolean {
  if (!ai.length || !mine.length) return fallback;
  const groupOf = (c: string) => parseCustomCause(c)?.group || CAUSE_GROUPS.find((g) => g.items.some((i) => i.code === c))?.code;
  return ai.some((c) => mine.includes(c)) || ai.some((c) => mine.some((x) => !!parseCustomCause(x) && groupOf(x) === groupOf(c)));
}
