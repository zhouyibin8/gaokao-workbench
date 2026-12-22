import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { afterReflection, applyReview, dayStart, DAY, defaultTrack, dueQueue, interleave, reviewKindFor, trackOf } from '../src/lib/srs';
import { buildReport, causeClusters, reportMarkdown, weakNodes } from '../src/lib/stats';
import { examTotal, rankSeries, seriesStats, subjectSeries, subjectSwings, totalSeries } from '../src/lib/exams';
import { teacherCalibration } from '../src/lib/essay';
import { db } from '../src/lib/db';
import { purgeTrash, restoreMistake, softDeleteMistake } from '../src/lib/mistakes';
import { inDailyReview } from '../src/lib/settings';
import { FUNCTION_WORDS } from '../src/lib/tbvocab';
import { putRepoFile, reportPath } from '../src/lib/reports';
import { setTbSource } from '../src/lib/textbook';
import { coreRule } from '../src/prompts/common';
import * as PV from '../src/prompts/variant';
import * as PG from '../src/prompts/essay-grade';
import { vCoreFull, vDiagnosis, vReviewCheck } from '../src/lib/schema';
import type { Essay, Exam, Mistake } from '../src/lib/types';

const T0 = new Date(2026, 11, 21, 20, 0).getTime();
const SOLVE = [3, 8, 21, 45, 90];
const RECITE = [1, 2, 4, 7, 15, 30, 60];

function mk(p: Partial<Mistake> = {}): Mistake {
  return {
    id: Math.random().toString(36).slice(2),
    subject: '数学',
    createdAt: T0,
    updatedAt: T0,
    source: { kind: '作业', date: '2026-12-21' },
    outcome: '做错',
    images: { photos: [], figures: [] },
    stem: { markdown: '题' },
    answerKey: { status: '已录入' },
    nodeIds: [],
    hintLevelViewed: 0,
    status: '巩固中',
    srs: { step: 0, nextReviewAt: T0, consecutiveCorrect: 0 },
    reviews: [],
    variants: [],
    ...p,
  };
}

describe('复习 v2：两种复习方式', () => {
  it('默认方式：语文英语背诵；数理化解题；生物看错因', () => {
    expect(defaultTrack({ subject: '英语' })).toBe('背诵');
    expect(defaultTrack({ subject: '物理' })).toBe('解题');
    expect(defaultTrack({ subject: '生物', reflection: { causeCodes: ['K1'], nextTime: '', at: 0 } })).toBe('背诵');
    expect(defaultTrack({ subject: '生物', reflection: { causeCodes: ['M2'], nextTime: '', at: 0 } })).toBe('解题');
    expect(trackOf({ subject: '物理', track: '背诵' })).toBe('背诵');
  });
  it('解题：两次「对 + 有把握」相隔不满 7 天不出变式，满 7 天才出', () => {
    let s = afterReflection(T0, SOLVE);
    expect(s.srs.nextReviewAt).toBe(dayStart(T0, 3));
    s = applyReview(s, '原题', { correct: true, rating: '会' }, T0 + 3 * DAY, SOLVE, '解题');
    s = applyReview(s, '原题', { correct: true, rating: '会' }, T0 + 6 * DAY, SOLVE, '解题');
    expect(s.status).toBe('巩固中');
    expect(s.srs.consecutiveCorrect).toBe(2);
    s = applyReview(s, '原题', { correct: true, rating: '会' }, T0 + 11 * DAY, SOLVE, '解题');
    expect(s.status).toBe('待变式验证');
  });
  it('对但不太确定：不升档、不计连续；背诵明天再来', () => {
    const s = afterReflection(T0, RECITE);
    const a = applyReview(s, '原题', { correct: true, rating: '半会' }, T0 + DAY, RECITE, '背诵');
    expect(a.srs.step).toBe(0);
    expect(a.srs.consecutiveCorrect).toBe(0);
    expect(a.srs.nextReviewAt).toBe(dayStart(T0 + DAY, 1));
    const b = applyReview(afterReflection(T0, SOLVE), '原题', { correct: true, rating: '半会' }, T0 + 3 * DAY, SOLVE, '解题');
    expect(b.srs.nextReviewAt).toBe(dayStart(T0 + 3 * DAY, 3));
  });
  it('选了「不会」算错，回到第一档', () => {
    const s = { status: '巩固中' as const, srs: { step: 3, nextReviewAt: 0, consecutiveCorrect: 1 } };
    const r = applyReview(s, '原题', { correct: true, rating: '不会' }, T0, SOLVE, '解题');
    expect(r.srs.step).toBe(0);
    expect(r.srs.nextReviewAt).toBe(dayStart(T0, 3));
  });
  it('背诵：按单词间隔升档，间隔 ≥15 天后答对 → 已掌握，不出变式', () => {
    let s = afterReflection(T0, RECITE);
    let t = T0;
    for (let i = 0; i < 4; i++) {
      t += RECITE[i] * DAY;
      s = applyReview(s, '原题', { correct: true, rating: '会' }, t, RECITE, '背诵');
      expect(s.status).toBe('巩固中');
    }
    expect(s.srs.nextReviewAt).toBe(dayStart(t, 15));
    s = applyReview(s, '原题', { correct: true, rating: '会' }, t + 15 * DAY, RECITE, '背诵');
    expect(s.status).toBe('已掌握');
    expect(reviewKindFor({ status: '待变式验证', variants: [] }, '背诵')).toBe('原题');
  });
  it('复习排序：同科分块（每块 ≤ 4 道），科内相邻尽量不同章；背诵按单元归在一起', () => {
    const ph = (n: string) => mk({ subject: '物理', nodeIds: [n] });
    const xs = [ph('ph.mech.newton.a'), ph('ph.mech.newton.b'), ph('ph.mech.energy.a'), ph('ph.mech.momentum.a'), ph('ph.mech.newton.c'), mk({ subject: '数学' }), mk({ subject: '数学' }), mk({ subject: '化学' })];
    const out = interleave(xs);
    expect(out).toHaveLength(8);
    // 第一块：物理 4 道（剩得最多的先来），相邻不同章
    expect(out.slice(0, 4).every((x) => x.subject === '物理')).toBe(true);
    for (let i = 1; i < 4; i++) expect(out[i].nodeIds[0].split('.')[2]).not.toBe(out[i - 1].nodeIds[0].split('.')[2]);
    expect(out[4].subject).not.toBe('物理');
    // 块之间不连着同一科
    const blocks = out.map((x) => x.subject).filter((s, i, a) => s !== a[i - 1]);
    for (let i = 1; i < blocks.length; i++) expect(blocks[i]).not.toBe(blocks[i - 1]);
    // 背诵：同单元挨着
    const en = (n: string) => mk({ subject: '英语', track: '背诵', nodeIds: [n] });
    const r = interleave([en('en.b1.u1.x'), en('en.b1.u2.x'), en('en.b1.u1.y')]);
    expect(r.map((x) => x.nodeIds[0])).toEqual(['en.b1.u1.x', 'en.b1.u1.y', 'en.b1.u2.x']);
  });
  it('轻量科目单题「仍加入每日复习」；回收站里的不进复习', () => {
    const s = { fullLoop: { 语文: false, 英语: false } };
    expect(inDailyReview({ subject: '英语' }, s)).toBe(false);
    expect(inDailyReview({ subject: '英语', inReview: true }, s)).toBe(true);
    expect(inDailyReview({ subject: '数学', deletedAt: 1 }, s)).toBe(false);
  });
});

describe('提示词和输出格式', () => {
  it('理科核心句用结构化句式，带可选 key_step', () => {
    expect(coreRule('物理')).toContain('遇到【题目特征】');
    expect(coreRule('物理')).toContain('key_step');
    expect(coreRule('英语')).not.toContain('key_step');
    expect(vCoreFull({ core: '遇到 A，先 B，别漏 C', key_step: '先列动量守恒' })).toEqual({ core: '遇到 A，先 B，别漏 C', keyStep: '先列动量守恒' });
    expect(vDiagnosis({ hints: ['a', 'b'], solution: 's', core: 'c', key_step: '' }).keyStep).toBeUndefined();
  });
  it('变式校验换一条验证路径', () => {
    expect(PV.solve('物理')).toMatch(/不同于常规解法/);
    expect(PV.solve('物理')).toMatch(/反向代入|极端/);
  });
  it('AI 判卷输出校验', () => {
    expect(vReviewCheck({ correct: true, comment: '全对' })).toEqual({ correct: true, comment: '全对' });
    expect(() => vReviewCheck({ comment: 'x' })).toThrow();
  });
  it('作文批改带上老师偏好', () => {
    const essays: Essay[] = [1, 2, 3].map((i) => ({
      id: `e${i}`,
      promptId: 'p',
      subject: '英语',
      task: '读后续写',
      teacherScore: 18 + i,
      teacherNote: i === 3 ? '老师很看重结尾呼应开头' : undefined,
      createdAt: i,
      updatedAt: i,
      drafts: [{ version: 1, images: [], title: '', transcript: '', confirmed: true, createdAt: i, grade: { scores: {}, deductions: [], total: 16 + i, max: 25, overall: '', upgrades: [], length: 150, at: i } }],
    }));
    const c = teacherCalibration(essays, '应用文', 'e1');
    expect(c).toContain('老师高 2');
    expect(c).toContain('结尾呼应开头');
    expect(c).not.toContain('AI 估 17');
    expect(c).toMatch(/老师比 AI 宽约 2\.0 分/);
    expect(teacherCalibration(essays, '语文作文')).toBe('');
    expect(PG.user('题', '', '[0] x', c)).toContain('打分偏好');
    expect(PG.user('题', '', '[0] x')).not.toContain('打分偏好');
  });
});

describe('统计：错因聚集、报告', () => {
  const ms = [
    mk({ subject: '物理', reflection: { causeCodes: ['M1'], nextTime: '', at: T0 }, createdAt: T0 - DAY }),
    mk({ subject: '物理', reflection: { causeCodes: ['M1', 'C1'], nextTime: '', at: T0 }, createdAt: T0 - 2 * DAY }),
    mk({ subject: '物理', diagnosis: { causeCodes: ['C1'] } as never, createdAt: T0 - 3 * DAY }),
    mk({ subject: '物理', reflection: { causeCodes: ['K1'], nextTime: '', at: T0 }, createdAt: T0 - 40 * DAY }),
    mk({ subject: '化学', outcome: '好题', reflection: { causeCodes: ['K1'], nextTime: '', at: T0 }, createdAt: T0 }),
    mk({ subject: '物理', deletedAt: T0, reflection: { causeCodes: ['K2'], nextTime: '', at: T0 }, createdAt: T0 }),
  ];
  it('近 30 天每科前 3 个错因、占比和代表题；排除好题、回收站、30 天前', () => {
    const g = causeClusters(ms, T0);
    expect(g).toHaveLength(1);
    expect(g[0].subject).toBe('物理');
    expect(g[0].total).toBe(3);
    expect(g[0].items.map((i) => [i.code, i.n])).toEqual([
      ['M1', 2],
      ['C1', 2],
    ]);
    expect(g[0].items[0].share).toBeCloseTo(2 / 3);
    expect(g[0].items[0].examples).toHaveLength(2);
  });
  it('日报只用真实数字；没学习时明确写出来', () => {
    const r0 = buildReport('日报', T0, { mistakes: [], vocab: [], essays: [] });
    expect(reportMarkdown(r0)).toContain('今天没有打开工作台学习');
    const m = mk({ subject: '数学', createdAt: T0 - 3600e3, reviews: [{ at: T0 - 1000, kind: '原题', correct: false, selfRating: '会', workImage: 'img1' }] });
    const r = buildReport('日报', T0, { mistakes: [m], vocab: [], essays: [] });
    expect(r.newMistakes.total).toBe(1);
    expect(r.reviews).toMatchObject({ total: 1, correct: 0, withWork: 1, confidentWrong: 1 });
    const md = reportMarkdown(r);
    expect(md).toContain('有把握却做错：1 次');
    expect(md).not.toContain('题'.repeat(0) + m.stem.markdown + '\n');
  });
  it('周报：最薄弱的知识点', () => {
    const xs = [mk({ nodeIds: ['a'] }), mk({ nodeIds: ['a', 'b'] }), mk({ nodeIds: ['b'], status: '已掌握' })];
    expect(weakNodes(xs, (_s, id) => id.toUpperCase())).toEqual([
      { subject: '数学', name: 'A', n: 2 },
      { subject: '数学', name: 'B', n: 1 },
    ]);
  });
});

describe('考试成绩', () => {
  const ex = (id: string, date: string, s: Partial<Record<string, [number, number, number?]>>, extra: Partial<Exam> = {}): Exam => ({
    id,
    name: id,
    date,
    kind: '月考',
    scores: Object.fromEntries(Object.entries(s).map(([k, v]) => [k, { score: v![0], full: v![1], assigned: v![2] }])),
    createdAt: 0,
    updatedAt: 0,
    ...extra,
  });
  const exams = [
    ex('b', '2026-11-10', { 数学: [120, 150], 化学: [70, 100, 85] }, { gradeRank: 80 }),
    ex('a', '2026-10-10', { 数学: [90, 150], 化学: [60, 100, 76] }, { gradeRank: 120 }),
    ex('c', '2026-12-10', { 数学: [105, 150] }, { total: 500, totalFull: 750, gradeRank: 60 }),
  ];
  it('总分按赋分加；填了总分用填的', () => {
    expect(examTotal(exams[0])).toEqual({ total: 205, full: 250 });
    expect(examTotal(exams[2])).toEqual({ total: 500, full: 750 });
  });
  it('序列按日期排；名次越小越好', () => {
    expect(totalSeries(exams).map((p) => p.id)).toEqual(['a', 'b', 'c']);
    expect(subjectSeries(exams, '化学').map((p) => p.y)).toEqual([0.76, 0.85]);
    const st = seriesStats(rankSeries(exams, 'gradeRank'), true);
    expect(st).toMatchObject({ n: 3, latest: 60, delta: 20, best: 60 });
    expect(st.sd).toBeCloseTo(30.55, 1);
  });
  it('各科最近一次 vs 平均', () => {
    const sw = subjectSwings(exams);
    const math = sw.find((s) => s.subject === '数学')!;
    expect(math.latest).toBeCloseTo(0.7);
    expect(math.diff).toBeCloseTo(0.7 - (0.6 + 0.8 + 0.7) / 3);
  });
});

describe('回收站', () => {
  it('软删除 → 恢复；超过 30 天彻底删除（连图片）', async () => {
    const a = mk({ id: 'trash-a' });
    const b = mk({ id: 'trash-b' });
    await db.mistakes.bulkPut([a, b]);
    await db.images.put({ id: 'img-b', mistakeId: 'trash-b', blob: new Blob(['x']), createdAt: 0 });
    await softDeleteMistake('trash-a');
    expect((await db.mistakes.get('trash-a'))!.deletedAt).toBeGreaterThan(0);
    await restoreMistake('trash-a');
    expect((await db.mistakes.get('trash-a'))!.deletedAt).toBeUndefined();
    await db.mistakes.update('trash-b', { deletedAt: Date.now() - 31 * DAY });
    expect(await purgeTrash()).toBe(1);
    expect(await db.mistakes.get('trash-b')).toBeUndefined();
    expect(await db.images.get('img-b')).toBeUndefined();
    expect(await db.mistakes.get('trash-a')).toBeDefined();
  });
});

describe('课本高频词、报告上传', () => {
  it('默认隐藏的虚词', () => {
    for (const w of ['the', 'a', 'of', 'is', 's']) expect(FUNCTION_WORDS.has(w)).toBe(true);
    expect(FUNCTION_WORDS.has('environment')).toBe(false);
  });
  it('报告路径；上传带 sha 覆盖、中文 base64 正确、没权限时说清楚', async () => {
    expect(reportPath('日报:2026-12-22')).toBe('reports/daily/2026-12-22.md');
    expect(reportPath('周报:2026-12-21')).toBe('reports/weekly/2026-12-21.md');
    await setTbSource({ repo: 'me/repo', token: 'tok' });
    const calls: { url: string; init?: RequestInit }[] = [];
    const ok: typeof fetch = async (url, init) => {
      calls.push({ url: String(url), init });
      if (!init?.method) return new Response(JSON.stringify({ sha: 'abc' }), { status: 200 });
      return new Response('{}', { status: 200 });
    };
    await putRepoFile('reports/daily/2026-12-22.md', '# 日报 ✓', 'msg', ok);
    expect(calls[1].url).toBe('https://api.github.com/repos/me/repo/contents/reports/daily/2026-12-22.md');
    const body = JSON.parse(String(calls[1].init!.body));
    expect(body.sha).toBe('abc');
    expect(new TextDecoder().decode(Uint8Array.from(atob(body.content), (c) => c.charCodeAt(0)))).toBe('# 日报 ✓');
    expect((calls[1].init!.headers as Record<string, string>).Authorization).toBe('Bearer tok');
    const denied: typeof fetch = async (_u, init) => new Response('{}', { status: init?.method ? 403 : 404 });
    await expect(putRepoFile('reports/x.md', 'x', 'm', denied)).rejects.toThrow(/Read and write/);
  });
});
