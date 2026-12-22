/**
 * 统计（看板、日报、周报、错因聚集共用）。纯函数，数字全部在前端算出，AI 只写建议（SPEC 9.2）。
 */
import { causeName } from './causes';
import { DAY, dayStart, trackOf } from './srs';
import type { Essay, Mistake, MistakeSubject, VocabEntry } from './types';
import { MISTAKE_SUBJECTS } from './types';

export interface CauseCluster {
  code: string;
  name: string;
  n: number;
  /** 占这一科近 N 天错题的比例 */
  share: number;
  /** 代表题（最近的 3 道） */
  examples: string[];
}

/** 一道题的错因：学生自己选的优先，没选用 AI 诊断的 */
export function causesOf(m: Pick<Mistake, 'reflection' | 'diagnosis'>): string[] {
  const mine = m.reflection?.causeCodes || [];
  return mine.length ? mine : m.diagnosis?.causeCodes || [];
}

/** 高频错因聚集：近 days 天每科占比最高的 top 个错因 + 代表题 */
export function causeClusters(ms: Mistake[], now: number, days = 30, top = 3): { subject: MistakeSubject; total: number; items: CauseCluster[] }[] {
  const since = now - days * DAY;
  return MISTAKE_SUBJECTS.map((subject) => {
    const xs = ms.filter((m) => !m.deletedAt && m.subject === subject && m.createdAt >= since && m.outcome !== '好题').sort((a, b) => b.createdAt - a.createdAt);
    const by = new Map<string, string[]>();
    for (const m of xs) for (const c of new Set(causesOf(m))) by.set(c, [...(by.get(c) || []), m.id]);
    const items = [...by.entries()]
      .map(([code, ids]) => ({ code, name: causeName(code), n: ids.length, share: xs.length ? ids.length / xs.length : 0, examples: ids.slice(0, 3) }))
      .sort((a, b) => b.n - a.n)
      .slice(0, top);
    return { subject, total: xs.length, items };
  }).filter((g) => g.total > 0);
}

// ---------------- 看板 ----------------
export const FUNNEL = ['待复盘', '巩固中', '待变式验证', '已掌握'] as const;
export function funnel(ms: Mistake[]): { subject: MistakeSubject; counts: Record<(typeof FUNNEL)[number], number> }[] {
  return MISTAKE_SUBJECTS.map((subject) => {
    const xs = ms.filter((m) => !m.deletedAt && m.subject === subject && m.outcome !== '好题');
    const counts = Object.fromEntries(FUNNEL.map((s) => [s, xs.filter((m) => m.status === s).length])) as Record<(typeof FUNNEL)[number], number>;
    return { subject, counts };
  }).filter((g) => FUNNEL.some((s) => g.counts[s]));
}

/** 某天到期过的题有多少完成了：用复习记录近似（到期日 ≤ 那天且那天有复习 / 那天到期的） */
export function reviewCompletion(ms: Mistake[], now: number, days: number): { done: number; due: number; rate: number | null } {
  const since = dayStart(now, -days + 1);
  let done = 0;
  for (const m of ms) for (const r of m.reviews) if (r.at >= since && r.kind !== '知识检验') done++;
  // 还欠着的（到期没做）
  const overdue = ms.filter((m) => !m.deletedAt && m.status !== '待复盘' && m.srs.nextReviewAt < dayStart(now)).length;
  const due = done + overdue;
  return { done, due, rate: due ? done / due : null };
}

/** 独立程度：每道题提示看到第几级的分布（0 = 没看提示） */
export function independence(ms: Mistake[], since: number): number[] {
  const out = [0, 0, 0, 0];
  for (const m of ms) if (!m.deletedAt && m.createdAt >= since && m.diagnosis) out[m.hintLevelViewed]++;
  return out;
}

/** 自评校准：把握度 × 实际对错 */
export function calibration(ms: Mistake[], since: number) {
  const c = { 会: { ok: 0, bad: 0 }, 半会: { ok: 0, bad: 0 }, 不会: { ok: 0, bad: 0 } };
  for (const m of ms) for (const r of m.reviews) if (r.at >= since && r.selfRating && r.kind !== '知识检验') c[r.selfRating][r.correct ? 'ok' : 'bad']++;
  return c;
}

/** 知识点热力：节点 id → 错题数（近 days 天） */
export function nodeHeat(ms: Mistake[], subject: string, since: number): Map<string, number> {
  const h = new Map<string, number>();
  for (const m of ms) if (!m.deletedAt && m.subject === subject && m.createdAt >= since) for (const n of m.nodeIds) h.set(n, (h.get(n) || 0) + 1);
  return h;
}

// ---------------- 日报 / 周报 ----------------
export interface PeriodReport {
  kind: '日报' | '周报';
  from: number;
  to: number;
  /** 'YYYY-MM-DD'（日报是那一天；周报是周一） */
  key: string;
  newMistakes: { total: number; bySubject: Record<string, number>; byOutcome: Record<string, number> };
  reflected: number;
  reviews: { total: number; correct: number; bySubject: Record<string, { total: number; correct: number }>; withWork: number; confidentWrong: number; byTrack: Record<string, number> };
  mastered: number;
  overdue: number;
  vocab: { reviewed: number; correct: number; added: number; total: number };
  essays: { graded: number; scores: { title: string; score: number; max: number; teacher?: number }[] };
  exams: { name: string; total?: number; rank?: string }[];
  topCauses: { subject: string; name: string; n: number }[];
  /** 最薄弱的知识点：现在还没掌握的错题最多的节点（周报） */
  weakNodes: { subject: string; name: string; n: number }[];
  /** 自评校准：这段时间「有把握」的复习里做错的 */
  calib: { sure: number; sureWrong: number };
  activeDays: number;
}

export function ymd(t: number): string {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}
export function weekStartOf(t: number): number {
  return dayStart(t, -((new Date(t).getDay() + 6) % 7));
}

export function buildReport(
  kind: '日报' | '周报',
  at: number,
  data: { mistakes: Mistake[]; vocab: VocabEntry[]; essays: Essay[]; exams?: { name: string; date: string; total?: number; classRank?: number; gradeRank?: number }[]; essayTitles?: Map<string, string>; nodeLabel?: (subject: string, id: string) => string },
): PeriodReport {
  const from = kind === '日报' ? dayStart(at) : weekStartOf(at);
  const to = kind === '日报' ? dayStart(at, 1) : from + 7 * DAY;
  const inP = (t: number) => t >= from && t < to;
  const ms = data.mistakes.filter((m) => !m.deletedAt);
  const fresh = ms.filter((m) => inP(m.createdAt));
  const count = <T,>(xs: T[], k: (x: T) => string) => xs.reduce<Record<string, number>>((o, x) => ((o[k(x)] = (o[k(x)] || 0) + 1), o), {});
  const reviews = ms.flatMap((m) => m.reviews.filter((r) => inP(r.at) && r.kind !== '知识检验').map((r) => ({ ...r, subject: m.subject, track: r.track || trackOf(m) })));
  const bySubject: Record<string, { total: number; correct: number }> = {};
  for (const r of reviews) {
    const o = (bySubject[r.subject] ||= { total: 0, correct: 0 });
    o.total++;
    if (r.correct) o.correct++;
  }
  const vrev = data.vocab.flatMap((v) => v.reviews.filter((r) => inP(r.at)));
  const days = new Set<string>();
  for (const m of ms) {
    if (inP(m.createdAt)) days.add(ymd(m.createdAt));
    for (const r of m.reviews) if (inP(r.at)) days.add(ymd(r.at));
  }
  for (const r of vrev) days.add(ymd(r.at));
  const graded = data.essays.flatMap((e) => e.drafts.filter((d) => d.grade && inP(d.grade.at)).map((d) => ({ title: data.essayTitles?.get(e.promptId) || e.task, score: d.grade!.total, max: d.grade!.max, teacher: e.teacherScore })));
  const clusters = causeClusters(fresh, to, Math.ceil((to - from) / DAY), 1);
  return {
    kind,
    from,
    to,
    key: ymd(from),
    newMistakes: { total: fresh.length, bySubject: count(fresh, (m) => m.subject), byOutcome: count(fresh, (m) => m.outcome) },
    reflected: ms.filter((m) => m.reflection && inP(m.reflection.at)).length,
    reviews: {
      total: reviews.length,
      correct: reviews.filter((r) => r.correct).length,
      bySubject,
      withWork: reviews.filter((r) => r.workImage).length,
      confidentWrong: reviews.filter((r) => r.selfRating === '会' && !r.correct).length,
      byTrack: count(reviews, (r) => r.track),
    },
    // 新掌握：现在是已掌握，且这段时间里有一次非抽查的做对（变式做对或背诵升到掌握档）
    mastered: ms.filter((m) => m.status === '已掌握' && m.reviews.some((r) => inP(r.at) && r.correct && r.kind !== '抽查')).length,
    overdue: ms.filter((m) => m.status !== '待复盘' && m.srs.nextReviewAt < Math.min(to, Date.now()) && m.srs.nextReviewAt !== Number.MAX_SAFE_INTEGER).length,
    vocab: { reviewed: vrev.length, correct: vrev.filter((r) => r.correct).length, added: data.vocab.filter((v) => inP(v.addedAt)).length, total: data.vocab.length },
    essays: { graded: graded.length, scores: graded },
    exams: (data.exams || []).filter((e) => inP(new Date(e.date + 'T12:00:00').getTime())).map((e) => ({ name: e.name, total: e.total, rank: [e.classRank && `班 ${e.classRank}`, e.gradeRank && `级 ${e.gradeRank}`].filter(Boolean).join(' / ') || undefined })),
    topCauses: clusters.flatMap((g) => g.items.map((i) => ({ subject: g.subject, name: i.name, n: i.n }))),
    weakNodes: weakNodes(ms, data.nodeLabel),
    calib: { sure: reviews.filter((r) => r.selfRating === '会').length, sureWrong: reviews.filter((r) => r.selfRating === '会' && !r.correct).length },
    activeDays: days.size,
  };
}

/** 还没掌握的错题最多的 3 个知识点 */
export function weakNodes(ms: Mistake[], label?: (subject: string, id: string) => string, k = 3) {
  const c = new Map<string, { subject: string; id: string; n: number }>();
  for (const m of ms) {
    if (m.deletedAt || m.status === '已掌握' || m.outcome === '好题') continue;
    for (const id of m.nodeIds) {
      const key = `${m.subject}|${id}`;
      const o = c.get(key) || { subject: m.subject, id, n: 0 };
      o.n++;
      c.set(key, o);
    }
  }
  return [...c.values()]
    .sort((a, b) => b.n - a.n)
    .slice(0, k)
    .map((x) => ({ subject: x.subject, name: label ? label(x.subject, x.id) : x.id, n: x.n }));
}

const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '—');

/** 报告的 Markdown（应用里显示、邮件正文用同一份；不含题目原文） */
export function reportMarkdown(r: PeriodReport, advice?: string): string {
  const range = r.kind === '日报' ? r.key : `${ymd(r.from)} ～ ${ymd(r.to - DAY)}`;
  const L: string[] = [`# 学习${r.kind} · ${range}`, ''];
  const idle = !r.newMistakes.total && !r.reviews.total && !r.vocab.reviewed && !r.essays.graded;
  if (idle) L.push(r.kind === '日报' ? '**今天没有打开工作台学习。**' : '**这周没有在工作台里学习。**', '');
  if (r.kind === '周报') L.push(`- 学习天数：**${r.activeDays}** / 7`);
  L.push(
    `- 新录错题：**${r.newMistakes.total}**${r.newMistakes.total ? '（' + Object.entries(r.newMistakes.bySubject).map(([k, v]) => `${k} ${v}`).join('、') + '）' : ''}`,
    `- 完成复盘：**${r.reflected}**`,
    `- 错题复习：**${r.reviews.total}** 次，做对 ${r.reviews.correct}（${pct(r.reviews.correct, r.reviews.total)}）${r.reviews.withWork ? `，上传重做过程 ${r.reviews.withWork} 次` : ''}`,
  );
  const subj = Object.entries(r.reviews.bySubject);
  if (subj.length) L.push(`  - 分科：${subj.map(([k, v]) => `${k} ${v.correct}/${v.total}`).join('、')}`);
  if (r.reviews.confidentWrong) L.push(`  - 有把握却做错：${r.reviews.confidentWrong} 次（最值得再看）`);
  L.push(`- 新掌握的错题：**${r.mastered}**`, `- 到期未复习：**${r.overdue}**`);
  L.push(`- 单词：复习 ${r.vocab.reviewed} 次，对 ${r.vocab.correct}（${pct(r.vocab.correct, r.vocab.reviewed)}）；新加 ${r.vocab.added}；单词本共 ${r.vocab.total}`);
  if (r.essays.graded) L.push(`- 作文批改：${r.essays.scores.map((e) => `${e.title} ${e.score}/${e.max}${e.teacher != null ? `（老师 ${e.teacher}）` : ''}`).join('；')}`);
  if (r.exams.length) L.push(`- 考试：${r.exams.map((e) => `${e.name}${e.total != null ? ` 总分 ${e.total}` : ''}${e.rank ? ` ${e.rank}` : ''}`).join('；')}`);
  if (r.topCauses.length) L.push(`- 主要错因：${r.topCauses.map((c) => `${c.subject}·${c.name}（${c.n}）`).join('、')}`);
  if (r.kind === '周报' && r.weakNodes.length) L.push(`- 最薄弱的知识点（未掌握错题最多）：${r.weakNodes.map((w) => `${w.subject}·${w.name}（${w.n}）`).join('、')}`);
  if (r.calib.sure) L.push(`- 自评校准：选「有把握」${r.calib.sure} 次，其中做错 ${r.calib.sureWrong} 次（${pct(r.calib.sureWrong, r.calib.sure)}）${r.calib.sure >= 5 && r.calib.sureWrong / r.calib.sure > 0.2 ? '，可能高估了自己' : ''}`);
  if (advice?.trim()) L.push('', '## 建议', '', advice.trim());
  return L.join('\n');
}
