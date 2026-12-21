import data from '../../data/curriculum/question-types.json';
import type { Subject } from './types';

export interface QType {
  id: string;
  subject: string;
  name: string;
  parentId?: string;
  order: number;
  desc?: string;
}
export const QTYPES = (data as { types: QType[] }).types;
const BY_ID = new Map(QTYPES.map((t) => [t.id, t]));

/** 某科的题型：大类和各自的具体题型 */
export function typeGroups(subject: Subject): { group: QType; leaves: QType[] }[] {
  const xs = QTYPES.filter((t) => t.subject === subject);
  return xs
    .filter((t) => !t.parentId)
    .sort((a, b) => a.order - b.order)
    .map((g) => ({ group: g, leaves: xs.filter((t) => t.parentId === g.id).sort((a, b) => a.order - b.order) }));
}

/** 供 AI 选择的具体题型（叶子） */
export function leafTypes(subject: Subject): QType[] {
  return typeGroups(subject).flatMap(({ group, leaves }) => (leaves.length ? leaves : [group]));
}

/** 「解答题 › 数列」；大类和小类同名时只写一次 */
export function typeLabel(id?: string): string {
  const t = id ? BY_ID.get(id) : undefined;
  if (!t) return '';
  const p = t.parentId ? BY_ID.get(t.parentId) : undefined;
  return p && p.name !== t.name ? `${p.name} › ${t.name}` : t.name;
}
