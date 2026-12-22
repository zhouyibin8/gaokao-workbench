/**
 * 掌握度状态机 + 间隔复习调度（SPEC 4.4，第二版：docs/REVIEW_SCIENCE.md）。纯函数，有单元测试。
 *
 * 两种复习方式（每道题一种）：
 *  - 解题：3 → 8 → 21 → 45 → 90 天；连续 2 次「对 + 有把握」且两次相隔 ≥ 7 天 → 待变式验证 → 变式做对 → 已掌握
 *  - 背诵：1 → 2 → 4 → 7 → 15 → 30 → 60 天（和单词一样），不出变式；在 ≥15 天的间隔后还答对 → 已掌握
 * 「对但不太确定」不升档；做错或「不会」回到第一档（连续重学）。已掌握的题 60 天后抽查，抽查做错回到巩固中。
 */
import type { Mistake, MistakeStatus, ReviewKind, SelfRating } from './types';

export const DAY = 24 * 3600 * 1000;
export const SPOT_CHECK_DAYS = 60;
export const NEED_CONSECUTIVE = 2;
/** 触发变式前，两次做对之间至少隔几天（防止靠短时记忆「选 C」过关） */
export const VARIANT_MIN_GAP_DAYS = 7;
export type Track = '解题' | '背诵';
export const TRACKS: Track[] = ['解题', '背诵'];
export const DEFAULT_TRACK_INTERVALS: Record<Track, number[]> = { 解题: [3, 8, 21, 45, 90], 背诵: [1, 2, 4, 7, 15, 30, 60] };
/** 背诵：升到这一档（间隔 ≥ 15 天后又答对）算已掌握 */
export const RECITE_MASTER_STEP = 5;

export interface SrsState {
  status: MistakeStatus;
  srs: { step: number; nextReviewAt: number; consecutiveCorrect: number; streakStartAt?: number };
}

/** 生物里这些错因说明是「记不住」→ 默认背诵；其他（审题、计算、方法）→ 解题 */
const RECITE_CAUSE = /^K/;
export function defaultTrack(m: Pick<Mistake, 'subject' | 'reflection'>): Track {
  if (m.subject === '语文' || m.subject === '英语') return '背诵';
  if (m.subject === '生物') return (m.reflection?.causeCodes || []).some((c) => RECITE_CAUSE.test(c)) ? '背诵' : '解题';
  return '解题';
}
export function trackOf(m: Pick<Mistake, 'subject' | 'reflection' | 'track'>): Track {
  return m.track || defaultTrack(m);
}

/** 一次复习的结果：对不对 + 看答案前的把握度 */
export interface ReviewOutcome {
  correct: boolean;
  /** 会 = 有把握；半会 = 不太确定；不会 = 不会做（算错） */
  rating?: SelfRating;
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
export function reviewKindFor(m: Pick<Mistake, 'status' | 'variants' | 'variantSkipped'>, track: Track = '解题'): ReviewKind {
  if (m.status === '待变式验证') return m.variantSkipped || track === '背诵' ? '原题' : '变式';
  if (m.status === '已掌握') return '抽查';
  return '原题';
}

/**
 * 记录一次复习结果后的新状态。「知识检验」不改变状态。
 * outcome 也可以只传 boolean（旧接口：当作「对 + 有把握」/「错」）。
 */
export function applyReview(cur: SrsState, kind: ReviewKind, outcome: boolean | ReviewOutcome, at: number, intervals: number[], track: Track = '解题'): SrsState {
  if (kind === '知识检验' || cur.status === '待复盘') return cur;
  const o: ReviewOutcome = typeof outcome === 'boolean' ? { correct: outcome, rating: outcome ? '会' : undefined } : outcome;
  const correct = o.correct && o.rating !== '不会';
  if (!correct) {
    // 连续重学：回到第一档
    return { status: '巩固中', srs: { step: 0, nextReviewAt: dayStart(at, interval(intervals, 0)), consecutiveCorrect: 0 } };
  }
  const unsure = o.rating === '半会';
  if (cur.status === '巩固中') {
    if (unsure) {
      // 对了但不太确定：不升档、不计连续次数；背诵明天再来，解题按当前档再来一次
      const days = track === '背诵' ? 1 : interval(intervals, cur.srs.step);
      return { status: '巩固中', srs: { ...cur.srs, nextReviewAt: dayStart(at, days) } };
    }
    const step = cur.srs.step + 1;
    const cc = cur.srs.consecutiveCorrect + 1;
    const streakStartAt = cc === 1 ? at : cur.srs.streakStartAt ?? at;
    if (track === '背诵') {
      if (step >= RECITE_MASTER_STEP) return { status: '已掌握', srs: { step, nextReviewAt: dayStart(at, SPOT_CHECK_DAYS), consecutiveCorrect: cc, streakStartAt } };
      return { status: '巩固中', srs: { step, nextReviewAt: dayStart(at, interval(intervals, step)), consecutiveCorrect: cc, streakStartAt } };
    }
    const gapOk = at - streakStartAt >= VARIANT_MIN_GAP_DAYS * DAY - DAY / 2;
    return {
      status: cc >= NEED_CONSECUTIVE && gapOk ? '待变式验证' : '巩固中',
      srs: { step, nextReviewAt: dayStart(at, interval(intervals, step)), consecutiveCorrect: cc, streakStartAt },
    };
  }
  if (unsure && cur.status === '待变式验证') {
    // 变式做对但不确定：再来一道
    return { status: '待变式验证', srs: { ...cur.srs, nextReviewAt: dayStart(at, interval(intervals, 0)) } };
  }
  // 待变式验证：变式做对（或变式无法生成时原题再做对）→ 已掌握；已掌握的抽查做对 → 继续保持
  return {
    status: '已掌握',
    srs: { step: cur.srs.step + 1, nextReviewAt: dayStart(at, SPOT_CHECK_DAYS), consecutiveCorrect: cur.srs.consecutiveCorrect + 1, streakStartAt: cur.srs.streakStartAt },
  };
}

/**
 * 交错排序（Rohrer et al., 2020）：相邻两题尽量不同科目、不同知识点。
 * 贪心：每次从剩下的题里挑第一道和上一题科目不同（其次知识点不同）的。
 */
export function interleave<T extends Pick<Mistake, 'subject' | 'nodeIds'>>(items: T[]): T[] {
  const rest = [...items];
  const out: T[] = [];
  while (rest.length) {
    const prev = out[out.length - 1];
    let k = 0;
    if (prev) {
      const diffSubject = rest.findIndex((x) => x.subject !== prev.subject);
      const diffNode = rest.findIndex((x) => (x.nodeIds[0] || '') !== (prev.nodeIds[0] || '') || !x.nodeIds.length);
      k = diffSubject >= 0 ? diffSubject : diffNode >= 0 ? diffNode : 0;
    }
    out.push(rest.splice(k, 1)[0]);
  }
  return out;
}

/** 今天要复习的题：已到期，按到期时间排序，每天上限 cap */
export function dueQueue<T extends Pick<Mistake, 'status' | 'srs'>>(items: T[], now: number, cap: number): { queue: T[]; overflow: number } {
  const end = dayStart(now, 1);
  const due = items.filter((m) => m.status !== '待复盘' && m.srs.nextReviewAt < end).sort((a, b) => a.srs.nextReviewAt - b.srs.nextReviewAt);
  const picked = due.slice(0, cap);
  const queue = 'subject' in (picked[0] || {}) ? (interleave(picked as never) as unknown as T[]) : picked;
  return { queue, overflow: Math.max(0, due.length - cap) };
}

/** 考前模式：把所有题（含已掌握）拉回今天 */
export function pullAllForward<T extends SrsState>(m: T, now: number): T {
  return m.status === '待复盘' ? m : { ...m, srs: { ...m.srs, nextReviewAt: dayStart(now) } };
}
