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
  return ALL.get(code) || code;
}
export function isCauseCode(code: string): boolean {
  return ALL.has(code);
}
