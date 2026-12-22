import type { CurriculumNode, Subject } from './outline';
import math from '../../../data/curriculum/math.json';
import chemistry from '../../../data/curriculum/chemistry.json';
import biology from '../../../data/curriculum/biology.json';
import physics from '../../../data/curriculum/physics.json';
import chinese from '../../../data/curriculum/chinese.json';
import english from '../../../data/curriculum/english.json';

export type { CurriculumNode, Subject };

export const CURRICULA: { subject: Subject; nodes: CurriculumNode[] }[] = [
  { subject: '数学', nodes: math.nodes as unknown as CurriculumNode[] },
  { subject: '物理', nodes: physics.nodes as unknown as CurriculumNode[] },
  { subject: '化学', nodes: chemistry.nodes as unknown as CurriculumNode[] },
  { subject: '生物', nodes: biology.nodes as unknown as CurriculumNode[] },
  { subject: '语文', nodes: chinese.nodes as unknown as CurriculumNode[] },
  { subject: '英语', nodes: english.nodes as unknown as CurriculumNode[] },
];

export function childrenOf(nodes: CurriculumNode[], parentId: string | null): CurriculumNode[] {
  return nodes.filter((n) => n.parentId === parentId).sort((a, b) => a.order - b.order);
}

/** 节点的完整路径名，如「重点必考册 › 函数 › 题型一：…」 */
export function pathOf(nodes: CurriculumNode[], id: string): string[] {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const out: string[] = [];
  for (let n = byId.get(id); n; n = n.parentId ? byId.get(n.parentId) : undefined) out.unshift(n.name);
  return out;
}

/** 课程已经上过（化学按更新日期；没有日期的视为已上） */
export function isReleased(n: CurriculumNode, today = new Date().toISOString().slice(0, 10)): boolean {
  const d = n.meta?.date;
  return typeof d !== 'string' || d <= today;
}
