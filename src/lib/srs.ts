/**
 * 掌握度状态机 + 间隔复习调度（SPEC 4.4）。纯函数，有单元测试。
 *
 * 待复盘 ─完成复盘→ 巩固中 ─原题间隔重做连续对 2 次→ 待变式验证 ─变式做对→ 已掌握 ─抽查做错→ 巩固中
 * 任何一次做错都回到 巩固中，间隔从第 1 档重新开始。
 */
import type { Mistake, MistakeStatus, ReviewKind } from './types';

export const DAY = 24 * 3600 * 1000;
export const SPOT_CHECK_DAYS = 60;
export const NEED_CONSECUTIVE = 2;

export interface SrsState {
  status: MistakeStatus;
  srs: { step: number; nextReviewAt: number; consecutiveCorrect: number };
}

/** 某天 0 点（本地时间）之后 n 天的 0 点，复习按「天」到期 */
export function dayStart(t: number, plusDays = 0): number {
  const d = new Date(t);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() + plusDays);
  return d.getTime();
}

function interval(intervals: number[], step: number): number {
  const xs = intervals.length ? intervals : [1, 3, 7, 15, 30];
  return xs[Math.min(Math.max(step, 0), xs.length - 1)];
}

/** 完成复盘：进入巩固中，第 1 档间隔后第一次复习 */
export function afterReflection(at: number, intervals: number[]): SrsState {
  return { status: '巩固中', srs: { step: 0, nextReviewAt: dayStart(at, interval(intervals, 0)), consecutiveCorrect: 0 } };
}

/** 这次复习应该做什么 */
export function reviewKindFor(m: Pick<Mistake, 'status' | 'variants' | 'variantSkipped'>): ReviewKind {
  if (m.status === '待变式验证') return m.variantSkipped ? '原题' : '变式';
  if (m.status === '已掌握') return '抽查';
  return '原题';
}

/** 记录一次复习结果后的新状态。「知识检验」不改变状态。 */
export function applyReview(cur: SrsState, kind: ReviewKind, correct: boolean, at: number, intervals: number[]): SrsState {
  if (kind === '知识检验' || cur.status === '待复盘') return cur;
  if (!correct) {
    return { status: '巩固中', srs: { step: 0, nextReviewAt: dayStart(at, interval(intervals, 0)), consecutiveCorrect: 0 } };
  }
  if (cur.status === '巩固中') {
    const step = cur.srs.step + 1;
    const cc = cur.srs.consecutiveCorrect + 1;
    return {
      status: cc >= NEED_CONSECUTIVE ? '待变式验证' : '巩固中',
      srs: { step, nextReviewAt: dayStart(at, interval(intervals, step)), consecutiveCorrect: cc },
    };
  }
  // 待变式验证：变式做对（或变式无法生成时原题再做对）→ 已掌握；已掌握的抽查做对 → 继续保持
  return {
    status: '已掌握',
    srs: { step: cur.srs.step + 1, nextReviewAt: dayStart(at, SPOT_CHECK_DAYS), consecutiveCorrect: cur.srs.consecutiveCorrect + 1 },
  };
}

/** 今天要复习的题：已到期，按到期时间排序，每天上限 cap */
export function dueQueue<T extends Pick<Mistake, 'status' | 'srs'>>(items: T[], now: number, cap: number): { queue: T[]; overflow: number } {
  const end = dayStart(now, 1);
  const due = items.filter((m) => m.status !== '待复盘' && m.srs.nextReviewAt < end).sort((a, b) => a.srs.nextReviewAt - b.srs.nextReviewAt);
  return { queue: due.slice(0, cap), overflow: Math.max(0, due.length - cap) };
}

/** 考前模式：把所有题（含已掌握）拉回今天 */
export function pullAllForward<T extends SrsState>(m: T, now: number): T {
  return m.status === '待复盘' ? m : { ...m, srs: { ...m.srs, nextReviewAt: dayStart(now) } };
}
