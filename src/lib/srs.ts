/**
 * 掌握度状态机 + 间隔复习调度（SPEC 4.4，第二版：docs/REVIEW_SCIENCE.md）。纯函数，有单元测试。
 *
 * 两种复习方式（每道题一种）：
 *  - 解题：3 → 8 → 21 → 45 → 90 天；连续 2 次「对 + 有把握」且两次相隔 ≥ 7 天 → 待变式验证 → 变式做对 → 已掌握
 *  - 背诵：1 → 2 → 4 → 7 → 15 → 30 → 60 天（和单词一样），不出变式；在 ≥15 天的间隔后还答对 → 已掌握
 * 「对但不太确定」不升档；做错或「不会」回到第一档（连续重学）。已掌握的题 60 天后抽查，抽查做错回到巩固中。
 */
import { topicKey } from './curriculum/knowledge';
import type { Mistake, MistakeStatus, ReviewKind, SelfRating, VariantPlan } from './types';
import { CURRICULA, pathOf } from './curriculum';

export const DAY = 24 * 3600 * 1000;
export const SPOT_CHECK_DAYS = 60;
export const NEED_CONSECUTIVE = 2;
/** 触发变式前，两次做对之间至少隔几天（防止靠短时记忆「选 C」过关） */
export const VARIANT_MIN_GAP_DAYS = 7;
/** 不出 AI 变式的题（强依赖配图）：最后一关是隔至少 14 天独立重做原题（或同知识点的另一道题） */
export const DELAY_VERIFY_DAYS = 14;

/**
 * 强依赖配图的题：AI 改文字条件出变式，容易和原图的几何关系、物理过程矛盾，默认不出。
 * 判据：题干里引用了 [图N]，或者录题时框了插图。
 */
export function figureDependent(m: Pick<Mistake, 'stem' | 'images'>): boolean {
  return /\[图\s*\d+\]/.test(m.stem.markdown) || (m.images?.figures?.length || 0) > 0;
}
export function variantPlanOf(m: Pick<Mistake, 'variantPlan' | 'stem' | 'images'>): VariantPlan {
  return m.variantPlan ?? (figureDependent(m) ? 'peer' : 'ai');
}
/**
 * 「只写破题思路」快刷：压轴大题完整做一遍要 15 分钟，卡住的往往是前两分钟（几何条件怎么翻译、辅助函数怎么构造）。
 * 打开后复习时「思路抽测」和「完整重做」交替：高频练思路，低频练完整计算。
 * 默认：数学、物理的非选择题，难度 ≥ 4 时打开。
 */
export function ideaDrillOn(m: Partial<Pick<Mistake, 'ideaDrill' | 'subject' | 'stem' | 'difficulty'>>): boolean {
  if (m.ideaDrill !== undefined) return m.ideaDrill;
  return (m.subject === '数学' || m.subject === '物理') && !m.stem?.options?.length && (m.difficulty || 0) >= 4;
}

/** 解析拆成步骤（一行一步，去掉空行）。逆向消退用 */
export function solutionSteps(text: string | undefined): string[] {
  return (text || '')
    .split(/\n+/)
    .map((x) => x.trim())
    .filter((x) => x && !/^#+\s*$/.test(x));
}
/** 至少 3 步的解析才做逆向消退（太短的直接整题重做） */
export const FADE_MIN_STEPS = 3;

/** 复习之后更新逆向消退：原题连续错两次 → 开始（只写最后 1 步）；补全对了多写一步，写满就结束；补全错了少写一步 */
export function nextFade(m: Pick<Mistake, 'fade' | 'reviews' | 'diagnosis'>, kind: ReviewKind, correct: boolean): number | undefined {
  const n = solutionSteps(m.diagnosis?.fullSolution).length;
  if (n < FADE_MIN_STEPS) return undefined;
  if (kind === '补全') {
    const f = m.fade || 1;
    if (!correct) return Math.max(1, f - 1);
    return f + 1 >= n ? undefined : f + 1;
  }
  if (kind === '原题' && !correct) {
    const last = m.reviews[m.reviews.length - 1];
    // m.reviews 已经包含这一次
    const prev = m.reviews[m.reviews.length - 2];
    if (last && !last.correct && prev && !prev.correct && (prev.kind === '原题' || prev.kind === '补全')) return 1;
  }
  return m.fade;
}

export const VARIANT_PLAN_LABEL: Record<VariantPlan, string> = { ai: '家长下发变式题', peer: '同知识点的另一道题', delay: '隔 14 天独立重做原题' };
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
/** 生物按章节分流：遗传的计算和推理题练解题；代谢、调节、免疫、生态主要是表述，练背诵 */
const BIO_SOLVE = /遗传因子|基因和染色体|分离定律|自由组合|伴性遗传|遗传病|减数分裂/;
const BIO_RECITE = /能量供应|细胞呼吸|光合|酶|ATP|代谢|调节|稳态|内环境|免疫|生态|种群|群落/;
export function bioChapterTrack(nodeIds: string[] = []): Track | undefined {
  const outlines = CURRICULA.filter((c) => c.subject === '生物');
  const paths = nodeIds.map((id) => outlines.map((c) => pathOf(c.nodes, id).join(' ')).join(' '));
  if (paths.some((p) => BIO_SOLVE.test(p))) return '解题';
  if (paths.some((p) => BIO_RECITE.test(p))) return '背诵';
  return undefined;
}

export function defaultTrack(m: Pick<Mistake, 'subject' | 'reflection'> & Partial<Pick<Mistake, 'nodeIds'>>): Track {
  if (m.subject === '语文' || m.subject === '英语') return '背诵';
  if (m.subject === '生物') return bioChapterTrack(m.nodeIds) || ((m.reflection?.causeCodes || []).some((c) => RECITE_CAUSE.test(c)) ? '背诵' : '解题');
  return '解题';
}
export function trackOf(m: Pick<Mistake, 'subject' | 'reflection' | 'track'> & Partial<Pick<Mistake, 'nodeIds'>>): Track {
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
export function reviewKindFor(m: Pick<Mistake, 'status' | 'variants' | 'variantSkipped'> & Partial<Pick<Mistake, 'variantPlan' | 'stem' | 'images' | 'ideaDrill' | 'subject' | 'difficulty' | 'reviews' | 'srs' | 'fade'>>, track: Track = '解题'): ReviewKind {
  if (m.status === '待变式验证') {
    if (track === '背诵') return '原题';
    // 家长后台发来的题（DeepSeek / Claude / 家长写的，家长看过）：不管有没有配图都用它
    if (m.variants?.some((v) => v.source && v.source !== 'AI')) return '变式';
    const plan = m.stem ? variantPlanOf(m as Pick<Mistake, 'variantPlan' | 'stem' | 'images'>) : (m.variantPlan ?? 'ai');
    if (plan === 'peer') return '同类题';
    return plan === 'ai' && !m.variantSkipped ? '变式' : '原题';
  }
  if (m.status === '已掌握') return '抽查';
  // 逆向消退：连续错两次以后，先补全最后几步
  if (track === '解题' && m.status === '巩固中' && m.fade) return '补全';
  // 思路快刷：巩固中、做对过至少一次后，和完整重做交替（上一次是完整重做 → 这次只写思路）
  if (track === '解题' && m.status === '巩固中' && (m.srs?.step || 0) > 0 && ideaDrillOn(m)) {
    const last = m.reviews?.[m.reviews.length - 1];
    if (last && last.kind !== '思路' && last.correct) return '思路';
  }
  return '原题';
}

/**
 * 记录一次复习结果后的新状态。「知识检验」不改变状态。
 * outcome 也可以只传 boolean（旧接口：当作「对 + 有把握」/「错」）。
 */
export function applyReview(cur: SrsState, kind: ReviewKind, outcome: boolean | ReviewOutcome, at: number, intervals: number[], track: Track = '解题', opts: { delayVerify?: boolean } = {}): SrsState {
  if (kind === '知识检验' || cur.status === '待复盘') return cur;
  const o: ReviewOutcome = typeof outcome === 'boolean' ? { correct: outcome, rating: outcome ? '会' : undefined } : outcome;
  const correct = o.correct && o.rating !== '不会';
  if (!correct) {
    // 连续重学：回到第一档
    return { status: '巩固中', srs: { step: 0, nextReviewAt: dayStart(at, interval(intervals, 0)), consecutiveCorrect: 0 } };
  }
  const unsure = o.rating === '半会';
  if (kind === '思路' || kind === '补全') {
    // 思路对了 / 补全对了：升一档（间隔照常拉长），但不算「连续做对」——进最后一关还得靠完整重做
    if (unsure) return { status: cur.status, srs: { ...cur.srs, nextReviewAt: dayStart(at, interval(intervals, cur.srs.step)) } };
    const step = cur.srs.step + 1;
    return { status: cur.status, srs: { ...cur.srs, step, nextReviewAt: dayStart(at, interval(intervals, step)) } };
  }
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
    const toVerify = cc >= NEED_CONSECUTIVE && gapOk;
    // 不出 AI 变式的题：最后一关至少隔 14 天
    const days = toVerify && opts.delayVerify ? Math.max(DELAY_VERIFY_DAYS, interval(intervals, step)) : interval(intervals, step);
    return {
      status: toVerify ? '待变式验证' : '巩固中',
      srs: { step, nextReviewAt: dayStart(at, days), consecutiveCorrect: cc, streakStartAt },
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

/** 同一科连着做几道再换科 */
export const SUBJECT_BLOCK = 4;

/** 知识点所在的专题（知识结构里的，如数学「数列」同时包括重点册和创新册的数列），用来判断两道题是不是同一块易混内容 */
const chapterOf = (x: Pick<Mistake, 'nodeIds'>) => (x.nodeIds[0] ? topicKey(x.nodeIds[0]) : '');

/**
 * 复习排序：同科分块 + 科内交错（Rohrer et al., 2020；Brunmair & Richter, 2019 元分析）。
 * 交错的好处来自「相似、容易混的题型挨着做」，逼自己先判断用哪种方法；跨科轮换没有这个效果，反而来回切换耗神。
 * - 每科连着做 SUBJECT_BLOCK 道再换科，科目块之间尽量不连着同一科；
 * - 解题：科内相邻两题尽量不同章（如牛顿定律 / 动能定理 / 动量守恒交错）；
 * - 背诵（单词、语文默写、生物课本表述）：科内按单元 / 章节归在一起（主题分块更好记）。
 */
export function interleave<T extends Pick<Mistake, 'subject' | 'nodeIds'> & Partial<Pick<Mistake, 'reflection' | 'track'>>>(items: T[]): T[] {
  const bySubject = new Map<string, T[]>();
  for (const x of items) bySubject.set(x.subject, [...(bySubject.get(x.subject) || []), x]);
  for (const [subj, xs] of bySubject) {
    const recite = xs.filter((x) => trackOf(x as Pick<Mistake, 'subject' | 'reflection' | 'track'>) === '背诵');
    const solve = xs.filter((x) => !recite.includes(x));
    // 解题：贪心，相邻尽量不同章
    const rest = [...solve];
    const mixed: T[] = [];
    while (rest.length) {
      const prev = mixed[mixed.length - 1];
      const k = prev ? Math.max(0, rest.findIndex((x) => chapterOf(x) !== chapterOf(prev) || !x.nodeIds.length)) : 0;
      mixed.push(rest.splice(k, 1)[0]);
    }
    // 背诵：同一单元挨着（稳定排序，保留到期先后）
    const firstSeen = new Map<string, number>();
    recite.forEach((x, i) => firstSeen.has(chapterOf(x)) || firstSeen.set(chapterOf(x), i));
    const grouped = [...recite].sort((p, q) => firstSeen.get(chapterOf(p))! - firstSeen.get(chapterOf(q))!);
    bySubject.set(subj, [...mixed, ...grouped]);
  }
  // 科目块轮换：每次取 SUBJECT_BLOCK 道，下一块换一科（剩得最多的优先）
  const out: T[] = [];
  let last = '';
  while ([...bySubject.values()].some((v) => v.length)) {
    const left = [...bySubject.entries()].filter(([, v]) => v.length).sort((p, q) => q[1].length - p[1].length);
    const [subj, v] = left.find(([k]) => k !== last) || left[0];
    out.push(...v.splice(0, SUBJECT_BLOCK));
    last = subj;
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
