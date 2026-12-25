import { describe, expect, it } from 'vitest';
import { countdownParts } from '../src/ui/Countdown';
import { markHighlights, noteImageIds } from '../src/ui/MistakeNote';
import { matches } from '../src/pages/ListPage';
import { DEFAULT_GAOKAO_AT, gaokaoTime } from '../src/lib/settings';
import type { Mistake } from '../src/lib/types';

describe('高考倒计时', () => {
  it('默认 2028-06-07 9:00 北京时间', () => {
    expect(DEFAULT_GAOKAO_AT).toBe('2028-06-07T09:00');
    expect(new Date(gaokaoTime(null)).toISOString()).toBe('2028-06-07T01:00:00.000Z');
    expect(new Date(gaokaoTime({ gaokaoAt: '2028-06-08T09:00' })).toISOString()).toBe('2028-06-08T01:00:00.000Z');
    expect(gaokaoTime({ gaokaoAt: 'bad' })).toBe(gaokaoTime(null));
  });
  it('拆成天、时、分、秒；考完返回 null', () => {
    const target = gaokaoTime(null);
    const now = target - (3 * 86400 + 4 * 3600 + 5 * 60 + 6) * 1000 - 300;
    expect(countdownParts(target, now)).toEqual({ d: 3, h: 4, m: 5, s: 6 });
    expect(countdownParts(target, target)).toBeNull();
    // 2026-12-22 0:00 北京时间 → 533 天 9 小时
    expect(countdownParts(target, Date.parse('2026-12-22T00:00:00+08:00'))).toEqual({ d: 533, h: 9, m: 0, s: 0 });
  });
});

describe('错题笔记', () => {
  it('==高亮== 变成可渲染的标记，不跨行', () => {
    expect(markHighlights('先 ==分解重力== 再列 ==牛二==')).toBe('先 [分解重力](#hl) 再列 [牛二](#hl)');
    expect(markHighlights('==先代入 x=2== 再算')).toBe('[先代入 x=2](#hl) 再算');
    expect(markHighlights('a == b\nc == d')).toBe('a == b\nc == d');
  });
  it('找出笔记里引用的图片', () => {
    expect(noteImageIds('看图 ![图](img:ab12)\n\n![图](img:cd-34) 和 ![图](img:ab12)')).toEqual(['ab12', 'cd-34']);
    expect(noteImageIds('没有图')).toEqual([]);
  });
});

describe('错题库按知识点筛选', () => {
  const m = (nodeIds: string[]) => ({ subject: '数学', status: '巩固中', outcome: '做错', source: { kind: '作业', date: '2026-12-01' }, stem: { markdown: '' }, nodeIds }) as unknown as Mistake;
  const f = { subject: '', status: '', outcome: '', source: '', cause: '', q: '', from: '', to: '' };
  it('包含子节点，不误中前缀相同的兄弟节点', () => {
    expect(matches(m(['ma.core.func.t02.m03']), { ...f, node: 'ma.core.func' })).toBe(true);
    expect(matches(m(['ma.core.func']), { ...f, node: 'ma.core.func' })).toBe(true);
    expect(matches(m(['ma.core.func2.t01']), { ...f, node: 'ma.core.func' })).toBe(false);
    expect(matches(m([]), { ...f, node: 'ma.core.func' })).toBe(false);
  });
});

import { applyReview, DAY, dayStart, figureDependent, reviewKindFor, variantPlanOf } from '../src/lib/srs';

describe('变式边界：强依赖配图的题', () => {
  const plain = { stem: { markdown: '解方程 $x^2=4$' }, images: { photos: [], figures: [] } } as unknown as Mistake;
  const fig = { stem: { markdown: '如图[图1]所示，求磁场中的半径' }, images: { photos: [], figures: ['f1'] } } as unknown as Mistake;
  it('配图题默认不出 AI 变式，改用同类题；可以手动改', () => {
    expect(figureDependent(plain)).toBe(false);
    expect(figureDependent(fig)).toBe(true);
    expect(variantPlanOf(plain)).toBe('ai');
    expect(variantPlanOf(fig)).toBe('peer');
    expect(variantPlanOf({ ...fig, variantPlan: 'ai' })).toBe('ai');
    const v = { status: '待变式验证' as const, variants: [] };
    expect(reviewKindFor({ ...v, ...plain })).toBe('变式');
    expect(reviewKindFor({ ...v, ...fig })).toBe('同类题');
    expect(reviewKindFor({ ...v, ...fig, variantPlan: 'delay' })).toBe('原题');
    expect(reviewKindFor({ ...v, ...fig }, '背诵')).toBe('原题');
  });
  it('不出 AI 变式的题：进入最后一关至少隔 14 天；同类题做对 → 已掌握', () => {
    const T0 = new Date(2026, 11, 1, 20).getTime();
    const IV = [3, 8, 21, 45, 90];
    const s = { status: '巩固中' as const, srs: { step: 1, nextReviewAt: 0, consecutiveCorrect: 1, streakStartAt: T0 } };
    const shortIv = [3, 5, 5, 5];
    const a = applyReview(s, '原题', { correct: true, rating: '会' }, T0 + 8 * DAY, shortIv, '解题', { delayVerify: true });
    expect(a.status).toBe('待变式验证');
    expect(a.srs.nextReviewAt).toBe(dayStart(T0 + 8 * DAY, 14));
    const b = applyReview(s, '原题', { correct: true, rating: '会' }, T0 + 8 * DAY, shortIv, '解题');
    expect(b.srs.nextReviewAt).toBe(dayStart(T0 + 8 * DAY, 5));
    const c = applyReview(a, '同类题', { correct: true, rating: '会' }, T0 + 22 * DAY, IV, '解题');
    expect(c.status).toBe('已掌握');
  });
});

import { splitOpeners } from '../src/lib/essay';
import * as PG from '../src/prompts/essay-grade';

describe('读后续写', () => {
  it('从转写文字里认出两句段首句，剩下的是原文', () => {
    const t = 'Tom had never seen the sea.\nHe was nervous.\n\nParagraph 1: The next morning, Tom woke up early.\nParagraph 2: When the boat came back, everyone cheered.';
    const r = splitOpeners(t);
    expect(r.openers).toEqual(['The next morning, Tom woke up early.', 'When the boat came back, everyone cheered.']);
    expect(r.passage).toBe('Tom had never seen the sea.\nHe was nervous.');
    expect(splitOpeners('第一段：A\n第二段：B').openers).toEqual(['A', 'B']);
    expect(splitOpeners('just a passage').openers).toEqual([]);
  });
  it('提示词：读后续写带原文、段首句和专项维度；应用文不带', () => {
    const sys = PG.system('读后续写');
    for (const d of PG.CONT_DIMS) expect(sys).toContain(d.key);
    expect(PG.system('应用文')).not.toContain('伏笔');
    const u = PG.user('续写', '', '[0] x', '', { passage: 'P', openers: ['A', 'B'] });
    expect(u).toContain('【阅读原文】\nP');
    expect(u).toContain('Paragraph 2: B');
    expect(PG.user('x', '', '[0] x')).not.toContain('阅读原文');
  });
});

import { mcqKindOf, isMultiChoice } from '../src/lib/answer';
import { applyReview as ar, ideaDrillOn } from '../src/lib/srs';

describe('数学：错选 / 漏选、思路快刷', () => {
  const base = { questionTypeId: 'qt.ma.xz.dux', answerKey: { choice: ['A', 'C'] } } as never;
  it('多选按选项判断错选 / 漏选，自己标的优先', () => {
    expect(isMultiChoice(base)).toBe(true);
    expect(mcqKindOf({ ...(base as object), myChoice: ['A', 'B'] } as never)).toBe('错选');
    expect(mcqKindOf({ ...(base as object), myChoice: ['A'] } as never)).toBe('漏选');
    expect(mcqKindOf({ ...(base as object), myChoice: ['A', 'C'] } as never)).toBeUndefined();
    expect(mcqKindOf({ ...(base as object), myChoice: ['A'], mcqKind: '错选' } as never)).toBe('错选');
    expect(mcqKindOf({ questionTypeId: 'qt.ma.xz.dx', answerKey: { choice: ['B'] }, myChoice: ['A'] } as never)).toBeUndefined();
  });
  it('思路快刷：做对一次后和完整重做交替；思路对了升档但不算连续做对', () => {
    const m = {
      subject: '数学', difficulty: 4, stem: { markdown: 'x', options: [] }, status: '巩固中', variants: [], variantSkipped: false,
      srs: { step: 1, nextReviewAt: 0, consecutiveCorrect: 1 }, reviews: [{ kind: '原题', correct: true }],
    } as never;
    expect(ideaDrillOn(m)).toBe(true);
    expect(reviewKindFor(m, '解题')).toBe('思路');
    expect(reviewKindFor({ ...(m as object), reviews: [{ kind: '思路', correct: true }] } as never, '解题')).toBe('原题');
    expect(reviewKindFor({ ...(m as object), ideaDrill: false } as never, '解题')).toBe('原题');
    expect(ideaDrillOn({ subject: '数学', difficulty: 2, stem: { markdown: '', options: [] } })).toBe(false);
    const after = ar({ status: '巩固中', srs: { step: 1, nextReviewAt: 0, consecutiveCorrect: 1 } }, '思路', true, Date.now(), [3, 8, 21, 45, 90]);
    expect(after.srs.step).toBe(2);
    expect(after.srs.consecutiveCorrect).toBe(1);
    expect(after.status).toBe('巩固中');
  });
});

import { bioChapterTrack, defaultTrack } from '../src/lib/srs';
describe('生物按章节分流', () => {
  it('遗传 → 解题；免疫 → 背诵；没选节点按错因', () => {
    expect(bioChapterTrack(['bi.course.c06.s02.l1-6-2-1'])).toBe('解题');
    expect(bioChapterTrack(['bi.course.c10.s05.l1-10-5-1'])).toBe('背诵');
    expect(bioChapterTrack([])).toBeUndefined();
    expect(defaultTrack({ subject: '生物', nodeIds: ['bi.course.c10.s05.l1-10-5-1'] } as never)).toBe('背诵');
    expect(defaultTrack({ subject: '生物', nodeIds: ['bi.course.c06.s02.l1-6-2-1'], reflection: { causeCodes: ['K1'] } } as never)).toBe('解题');
    expect(defaultTrack({ subject: '生物', nodeIds: [], reflection: { causeCodes: ['K1'] } } as never)).toBe('背诵');
  });
});

import { dimsFor, pickDictation, tally } from '../src/lib/chinese';
describe('语文专项', () => {
  it('踩点维度按题型；陷阱统计从多到少', () => {
    expect(dimsFor({ questionTypeId: 'qt.yw.gd.sg' })[0]).toMatch(/手法/);
    expect(dimsFor({ questionTypeId: 'qt.yw.gd.wyw' })).toContain('特殊句式');
    const ms = [{ traps: ['以偏概全', '绝对化'] }, { traps: ['绝对化'] }, {}] as never[];
    expect(tally(ms, (m: { traps?: string[] }) => m.traps)).toEqual([['绝对化', 2], ['以偏概全', 1]]);
  });
  it('默写选题：没测过的先来，再上次错的，再最久没测的', () => {
    const base = { subject: '语文', questionTypeId: 'qt.yw.gd.mx' };
    const ms = [
      { ...base, id: 'ok', createdAt: 1, reviews: [{ kind: '抽查', correct: true, at: 10 }] },
      { ...base, id: 'bad', createdAt: 2, reviews: [{ kind: '抽查', correct: false, at: 20 }] },
      { ...base, id: 'new', createdAt: 3, reviews: [] },
      { ...base, id: 'gone', createdAt: 0, reviews: [], deletedAt: 5 },
      { subject: '语文', questionTypeId: 'qt.yw.gd.sg', id: 'poem', createdAt: 0, reviews: [] },
    ] as never[];
    expect(pickDictation(ms).map((m: { id: string }) => m.id)).toEqual(['new', 'bad', 'ok']);
  });
});

import { roomyMarkdown } from '../src/lib/mathtext';
describe('填空横线', () => {
  it('文字里的 ______ 转义，公式里的不动', () => {
    expect(roomyMarkdown('「___，___」')).toBe('「\\_\\_\\_，\\_\\_\\_」');
    expect(roomyMarkdown('$a\\_b$ 和 a_b')).toContain('a_b');
  });
});

import { gramStem, gramAnswer } from '../src/lib/flowCards';
import { gramMatch } from '../src/pages/ReviewPage';
import { isRareSense, rareSenseOf } from '../src/lib/dict';
describe('英语专项', () => {
  it('语法填空卡：空后面跟提示词；答案多种写法', () => {
    expect(gramStem({ sentence: 'It comes in ___ colours.', hint: 'vary', answer: 'various' })).toContain('\\_\\_\\_\\_\\_\\_ (vary) colours');
    expect(gramAnswer({ sentence: 'x', answer: 'various', rule: '形容词' })).toBe('various\n\n规则：形容词');
    expect(gramMatch(' Various. ', 'various')).toBe(true);
    expect(gramMatch('to reach', 'to reach / reaching')).toBe(true);
    expect(gramMatch('reached', 'to reach')).toBe(false);
    expect(gramMatch('', '')).toBe(false);
  });
  it('熟词生义：初中 / 必修词用了非第一义项；手动标记和取消', () => {
    expect(isRareSense('初中', 1)).toBe(true);
    expect(isRareSense('选必', 1)).toBe(false);
    expect(isRareSense('必修', 0)).toBe(false);
    const e = { level: '必修', contexts: [{ sentence: 'a', form: 'a', addedAt: 0, sense: 2 }], tags: [] } as never;
    expect(rareSenseOf(e)?.sense).toBe(2);
    expect(rareSenseOf({ ...(e as object), tags: ['不是熟词生义'] } as never)).toBeNull();
    expect(rareSenseOf({ level: '选必', contexts: [], tags: ['熟词生义'] } as never)).not.toBeNull();
  });
});

import { nextFade, solutionSteps } from '../src/lib/srs';
describe('逆向消退', () => {
  const diag = { fullSolution: '设 x\n\n列方程\n解得 x=2\n所以答案 2' } as never;
  const r = (kind: string, correct: boolean) => ({ kind, correct, at: 0 });
  it('解析拆步骤；原题连错两次开始，补全对了多写一步，写满结束，错了少写一步', () => {
    expect(solutionSteps('a\n\n b \n')).toEqual(['a', 'b']);
    expect(nextFade({ diagnosis: diag, reviews: [r('原题', false)] } as never, '原题', false)).toBeUndefined();
    expect(nextFade({ diagnosis: diag, reviews: [r('原题', false), r('原题', false)] } as never, '原题', false)).toBe(1);
    expect(nextFade({ diagnosis: diag, fade: 1, reviews: [] } as never, '补全', true)).toBe(2);
    expect(nextFade({ diagnosis: diag, fade: 3, reviews: [] } as never, '补全', true)).toBeUndefined();
    expect(nextFade({ diagnosis: diag, fade: 2, reviews: [] } as never, '补全', false)).toBe(1);
    expect(nextFade({ diagnosis: { fullSolution: 'a\nb' }, reviews: [r('原题', false), r('原题', false)] } as never, '原题', false)).toBeUndefined();
  });
  it('有 fade 时复习类型是补全', () => {
    expect(reviewKindFor({ status: '巩固中', variants: [], variantSkipped: false, fade: 1 } as never, '解题')).toBe('补全');
  });
});

import { vDiagnosis } from '../src/lib/schema';
import * as PDg from '../src/prompts/diagnose';
describe('反驳文本', () => {
  it('物理 / 化学 / 生物的诊断提示词要求 refute；数学不要', () => {
    expect(PDg.system('物理', 'K1 概念')).toContain('refute');
    expect(PDg.system('数学', 'K1 概念')).not.toContain('refute');
  });
  it('schema：有直觉和理由才保留', () => {
    const base = { hints: ['a', 'b'], solution: 's' };
    expect(vDiagnosis({ ...base, refute: { intuition: 'i', why: 'w', textbook: 't' } }).refute).toEqual({ intuition: 'i', why: 'w', textbook: 't' });
    expect(vDiagnosis({ ...base, refute: null }).refute).toBeUndefined();
    expect(vDiagnosis({ ...base, refute: { intuition: 'i' } }).refute).toBeUndefined();
  });
});

import { pickNewContext, wantsNewContext } from '../src/lib/dict';
import { vTriplet } from '../src/lib/schema';
describe('多语境轮换', () => {
  const e = { addedAt: 0, reviews: [], card: { lemma: 'abandon', forms: { past: 'abandoned' } }, contexts: [{ sentence: 'They abandon the car.', form: 'abandon' }] } as never;
  it('满 7 天才换句', () => {
    expect(wantsNewContext({ addedAt: Date.now() - 3 * 86400000 })).toBe(false);
    expect(wantsNewContext({ addedAt: Date.now() - 8 * 86400000 })).toBe(true);
  });
  it('排除原句、能挖空的才要，按复习次数轮换', () => {
    const s = ['They abandon the car.', 'The village was abandoned after the flood.', 'Never abandon your dreams.', 'No match here.'];
    const a = pickNewContext(e, s)!;
    expect(a.sentence).toBe('The village was abandoned after the flood.');
    expect(a.answer).toBe('abandoned');
    expect(a.text).not.toContain('abandoned');
    expect(pickNewContext({ ...(e as object), reviews: [{}] } as never, s)!.sentence).toBe('Never abandon your dreams.');
    expect(pickNewContext(e, ['They abandon the car.'])).toBeNull();
  });
});
describe('三重表征', () => {
  it('三栏都要有', () => {
    expect(vTriplet({ macro: 'a', micro: 'b', symbol: 'c' })).toEqual({ macro: 'a', micro: 'b', symbol: 'c' });
    expect(() => vTriplet({ macro: 'a', micro: '', symbol: 'c' })).toThrow();
  });
});

import { clozeFromSelection } from '../src/lib/tbCloze';
describe('课本划线挖空卡', () => {
  it('选中的词挖空，取它所在的那句', () => {
    const p = '细胞是基本单位。分泌蛋白先在核糖体上合成，再到内质网加工。线粒体供能。';
    const st = p.indexOf('内质网');
    const c = clozeFromSelection(p, st, st + 3)!;
    expect(c.answer).toBe('内质网');
    expect(c.sentence).toBe('分泌蛋白先在核糖体上合成，再到内质网加工。');
    expect(c.stem).toBe('分泌蛋白先在核糖体上合成，再到\\_\\_\\_\\_\\_\\_加工。');
    const e = 'The cell is small. Proteins are made by ribosomes. Done.';
    const i = e.indexOf('ribosomes');
    expect(clozeFromSelection(e, i, i + 9)!.sentence).toBe('Proteins are made by ribosomes.');
    expect(clozeFromSelection(p, 0, 0)).toBeNull();
  });
});

import { stripInkPixels } from '../src/lib/imageproc';
describe('去红笔 / 去蓝笔', () => {
  const px = (...c: number[][]) => new Uint8ClampedArray(c.flatMap((x) => [...x, 255]));
  it('红、蓝按色相去掉，黑字和灰纸不动', () => {
    const d = px([210, 40, 40], [40, 70, 200], [20, 20, 20], [235, 232, 225], [120, 120, 120]);
    expect(stripInkPixels(d, { red: true }, [250, 250, 250])).toBe(1);
    expect([...d.slice(0, 3)]).toEqual([250, 250, 250]);
    expect([...d.slice(4, 7)]).toEqual([40, 70, 200]);
    expect(stripInkPixels(d, { blue: true }, [250, 250, 250])).toBe(1);
    expect([...d.slice(8, 11)]).toEqual([20, 20, 20]);
    expect([...d.slice(12, 15)]).toEqual([235, 232, 225]);
  });
});

import { vSheet, vSheetExplain } from '../src/lib/schema';
import { defaultChoice, explainMarkdown, letterAnswer, needsExplain, sheetMistake, willAdd } from '../src/lib/sheet';
describe('整页批改', () => {
  it('schema：框裁到 0–1000，坏框为 null，判断不认识的算不确定', () => {
    const qs = vSheet({ questions: [
      { no: 3, box: [0, 0, 1200, 300], figures: [[1, 1, 2, 2], [100, 100, 300, 300]], stem_markdown: 's', options: ['A. x', 'y'], verdict: '错' },
      { no: '4', box: 'bad', stem_markdown: 't', verdict: '大概对' },
    ] });
    expect(qs[0].no).toBe('3');
    expect(qs[0].box).toEqual([0, 0, 1000, 300]);
    expect(qs[0].figures).toEqual([[100, 100, 300, 300]]);
    expect(qs[0].options).toEqual(['x', 'y']);
    expect(qs[1].box).toBeNull();
    expect(qs[1].verdict).toBe('不确定');
    expect(() => vSheet({ questions: [] })).toThrow();
  });
  it('讲解 schema：Markdown + 「错在哪」的框；坐标裁到 0–1000，太小的框当没有', () => {
    expect(vSheetExplain({ explain: '**答案**：B', highlight: [120, 340, 420, 380] })).toEqual({ explain: '**答案**：B', highlight: [120, 340, 420, 380] });
    expect(vSheetExplain({ explain: 'x', highlight: [0, 0, 1200, 300] }).highlight).toEqual([0, 0, 1000, 300]);
    expect(vSheetExplain({ explain: 'x', highlight: null }).highlight).toBeNull();
    expect(vSheetExplain({ explain: 'x', highlight: [1, 2, 3, 4] }).highlight).toBeNull();
    expect(() => vSheetExplain({ explain: '   ' })).toThrow();
  });
  it('默认：错 / 拿不准 / 没写 → 待定（先看讲解再决定，待定不加入），对 → 跳过', () => {
    expect(defaultChoice('错')).toBe('待定');
    expect(defaultChoice('不确定')).toBe('待定');
    expect(defaultChoice('未作答')).toBe('待定');
    expect(defaultChoice('对')).toBe('跳过');
    expect(needsExplain({ verdict: '不确定' })).toBe(true);
    expect(needsExplain({ verdict: '对' })).toBe(false);
    expect(willAdd({ choice: '待定' })).toBe(false);
    expect(willAdd({ choice: '跳过' })).toBe(false);
    expect(willAdd({ choice: '蒙对' })).toBe(true);
  });
  it('讲解和追问合成一段存进错题', () => {
    expect(explainMarkdown({})).toBeUndefined();
    expect(explainMarkdown({ explain: '**答案**：B', chat: [{ q: '为什么', a: '因为' }] })).toBe('**答案**：B\n\n---\n\n**我问：** 为什么\n\n**AI 回复：** 因为');
    const m = sheetMistake({ id: 'x', page: 0, figureIds: [], no: '1', box: null, figures: [], stem: '题', options: [], mine: '', answer: '', keySource: 'AI', verdict: '错', note: '', choice: '做错', explain: '讲解' }, { subject: '数学', kind: '作业' }, { figures: [] });
    expect(m.sheetExplain).toBe('讲解');
  });
  it('字母答案', () => {
    expect(letterAnswer('a, c', 4)).toEqual(['A', 'C']);
    expect(letterAnswer('E', 4)).toBeNull();
    expect(letterAnswer('6', 4)).toBeNull();
    expect(letterAnswer('B', 0)).toBeNull();
  });
  it('一道题 → 错题：答案页的答案算已录入，AI 算的留「稍后补」；结果标为自己改过', () => {
    const base = { id: 'x', page: 0, figureIds: ['f1'], no: '2', box: null, figures: [], stem: '题', options: ['5', '6'], mine: 'A', answer: 'B', keySource: '答案页' as const, verdict: '错' as const, note: '', choice: '做错' as const };
    const m = sheetMistake(base, { subject: '数学', kind: '作业' }, { photo: 'p1', figures: ['f1'] });
    expect(m.myChoice).toEqual(['A']);
    expect(m.answerKey).toEqual({ status: '已录入', choice: ['B'], markdown: undefined });
    expect(m.images).toEqual({ photos: ['p1'], figures: ['f1'] });
    expect(m.status).toBe('待复盘');
    expect(m.touched).toEqual(['outcome']);
    expect(m.source.note).toBe('整页批改 第 2 题');
    const g = sheetMistake({ ...base, options: [], mine: 'x=2', answer: 'x=±2', keySource: 'AI', choice: '好题' }, { subject: '数学', kind: '周测' }, { figures: [] });
    expect(g.outcome).toBe('好题');
    expect(g.answerKey.status).toBe('稍后补');
    expect(g.myAnswerText).toBe('x=2');
  });
});

import { CURRICULA } from '../src/lib/curriculum';
import { TOPICS } from '../src/lib/curriculum/topics';
import { displayPath, knowledgeTree, topicKey, topicOf, coversOf, inKNode } from '../src/lib/curriculum/knowledge';
import { interleave } from '../src/lib/srs';
describe('知识结构', () => {
  it('理科每个课表节点都恰好收进一个专题，没有「其他」，from 里的 id 都存在', () => {
    for (const s of ['数学', '物理', '化学', '生物'] as const) {
      const nodes = CURRICULA.find((c) => c.subject === s)!.nodes;
      const ids = new Set(nodes.map((n) => n.id));
      const froms: string[] = [];
      const walk = (d: { from?: string[]; children?: unknown[] }) => (froms.push(...(d.from || [])), (d.children || []).forEach((c) => walk(c as typeof d)));
      TOPICS[s]!.forEach(walk);
      for (const f of froms) expect(ids.has(f), `${s} ${f}`).toBe(true);
      expect(new Set(froms).size, `${s} 有重复`).toBe(froms.length);
      expect(knowledgeTree(s).some((r) => r.name === '其他'), s).toBe(false);
      for (const n of nodes.filter((x) => x.depth >= 3)) expect(topicOf(n.id), n.id).not.toBeNull();
    }
  });
  it('数学：重点册和创新册的数列在同一个专题下', () => {
    const seq = knowledgeTree('数学').find((r) => r.name === '数列')!;
    expect(seq.children.map((c) => c.name)).toEqual(['重点必考册', '创新拔高册']);
    expect(topicKey('ma.core.seq.t01')).toBe(topicKey('ma.adv.seq.t02'));
    expect(displayPath('数学', 'ma.adv.seq')).toEqual(['数列', '创新拔高册']);
    expect(inKNode(['ma.adv.seq.t01'], coversOf('tp:ma.seq'))).toBe(true);
    expect(inKNode(['ma.adv.func.t01'], coversOf('tp:ma.seq'))).toBe(false);
  });
  it('化学：不同学期讲的同一专题收在一起', () => {
    expect(topicKey('ch.lz.summer.xb1-02')).toBe(topicKey('ch.lz.autumn.xb1-05'));
    expect(topicKey('ch.lz.summer.xb1-02')).not.toBe(topicKey('ch.lz.summer.xb1-04'));
    expect(displayPath('化学', 'ch.lz.autumn.xb1-04')[0]).toBe('化学反应速率与化学平衡');
  });
  it('语文英语没单独定义：课表的章就是专题', () => {
    expect(displayPath('英语', 'en.gk.cloze')).toEqual(['完形填空']);
  });
  it('复习交错：重点册和创新册的数列算同一块，不挨着', () => {
    const mk = (id: string, n: string) => ({ id: n, subject: '数学' as const, nodeIds: [id] });
    const out = interleave([mk('ma.core.seq.t01', 'a'), mk('ma.adv.seq.t01', 'b'), mk('ma.core.func.t01', 'c')]);
    expect(out.map((x) => x.id)).toEqual(['a', 'c', 'b']);
  });
});

import { noteSeedFrom, sameTopicMistakes } from '../src/lib/notes';
import { newMistake } from '../src/lib/mistakes';
describe('从一道错题生成 Note', () => {
  const mk = (subject: Parameters<typeof newMistake>[0], nodeIds: string[], id?: string) => ({ ...newMistake(subject), nodeIds, ...(id ? { id } : {}) });
  it('主题取最细的知识点，去掉「题型二：」这类前缀；只挂到册就用专题名', () => {
    const a = noteSeedFrom(mk('数学', ['ma.core.seq.t02']));
    expect(a.topic).toBe('数列求和');
    expect(a.category).toBe('方法与模型');
    expect(noteSeedFrom(mk('数学', ['ma.adv.seq'])).topic).toBe('数列');
    expect(noteSeedFrom(mk('化学', ['ch.lz.autumn.xb1-06'])).topic).toBe('等效平衡');
    expect(noteSeedFrom(mk('生物', ['bi.course.c05.s01'])).category).toBe('节');
    expect(noteSeedFrom(mk('英语', ['en.gk.grammar'])).category).toBe('语法专题');
  });
  it('同一专题的其他错题：重点册和创新册的数列都算，别的专题不算', () => {
    const all = [mk('数学', ['ma.core.seq.t02'], 'a'), mk('数学', ['ma.adv.seq.t05'], 'b'), mk('数学', ['ma.core.func.t01'], 'c')];
    expect(sameTopicMistakes(all, ['a']).map((m) => m.id)).toEqual(['b']);
  });
});

import { appendToInbox, clipBlock, inboxCount, INBOX_HEAD, mergeTidy, rankNotes } from '../src/lib/clip';
import { annotationMarkdown } from '../src/lib/clipBuilders';
describe('随手摘录', () => {
  const note = (p: Partial<import('../src/lib/types').Note>) => ({ id: 'n', subject: '数学', category: '方法与模型', title: 't', markdown: '# t\n', status: '已修改', createdAt: 0, updatedAt: 0, ...p }) as import('../src/lib/types').Note;
  it('摘录带出处链接，追加到「待整理摘录」下面，数得出条数', () => {
    const b = clipBlock('错位相减', { source: { label: '数学错题 · 12-20', href: '#/m/x1' }, imageIds: ['im1'] });
    expect(b).toBe('错位相减\n\n![](img:im1)\n\n[📎 数学错题 · 12-20](#/m/x1)');
    let md = appendToInbox('# 数列\n\n正文', b);
    expect(md).toContain(`${INBOX_HEAD}\n\n错位相减`);
    md = appendToInbox(md, clipBlock('第二条', { source: { label: 'b', href: '#/m/x2' } }));
    expect(md.split(INBOX_HEAD).length).toBe(2);
    expect(inboxCount(md)).toBe(2);
  });
  it('整理后漏掉的图片和出处补回来', () => {
    const before = '# a\n\n## 📥 待整理摘录\n\nx\n\n![](img:i1)\n\n[📎 s](#/m/1)';
    const out = mergeTidy(before, '# a\n\n- x');
    expect(out).toContain('img:i1');
    expect(out).toContain('[📎 s](#/m/1)');
    expect(out).not.toContain(INBOX_HEAD);
  });
  it('猜放哪篇：同一专题挂的 Note 优先，其次同分类；够不上就用随手摘', () => {
    const a = note({ id: 'a', nodeId: 'tp:ma.seq', updatedAt: 1 });
    const b = note({ id: 'b', category: '易错点', updatedAt: 5 });
    const c = note({ id: 'c', subject: '物理', updatedAt: 9 });
    const r = rankNotes([a, b, c], { subject: '数学', nodeIds: ['ma.adv.seq.t05'], hint: '方法与模型' });
    expect(r.best?.id).toBe('a');
    expect(r.list.map((n) => n.id)).toEqual(['a', 'b']);
    expect(rankNotes([b], { subject: '数学', nodeIds: ['ma.core.func.t01'] }).best).toBeNull();
  });
  it('作文批注：升格做成对比卡，错误标出类型', () => {
    expect(annotationMarkdown({ i: 0, type: '表达提升', original: 'very good', suggestion: 'remarkable', comment: '更具体' }).md).toContain('升格：**remarkable**');
    const e = annotationMarkdown({ i: 0, type: '病句', original: 'he go', suggestion: 'he goes', comment: '三单', grammar: '主谓一致' });
    expect(e.good).toBe(false);
    expect(e.md).toContain('（主谓一致）');
  });
});

import { inBook, sentenceAt, stems, togglePick, tokenize } from '../src/lib/photoWords';
describe('拍照选生词', () => {
  const text = 'The old library was quiet.\nShe wandered between the shelves, looking for a book.\n\nIn the end she gave up.';
  it('切词：单词能点，标点空格不能；连字符、撇号算一个词', () => {
    const t = tokenize("It's a well-known fact.");
    expect(t.filter((x) => x.word).map((x) => x.text)).toEqual(["It's", 'a', 'well-known', 'fact']);
    expect(t.map((x) => x.text).join('')).toBe("It's a well-known fact.");
  });
  it('原句：单个换行当空格，句号、空行断句', () => {
    expect(sentenceAt(text, text.indexOf('wandered'))).toBe('She wandered between the shelves, looking for a book.');
    expect(sentenceAt(text, text.indexOf('end'))).toBe('In the end she gave up.');
  });
  it('已经在单词本：常见变形也算', () => {
    expect(stems('libraries')).toContain('library');
    expect(stems('stopped')).toContain('stop');
    const set = new Set(['wander', 'shelf', 'library']);
    expect(inBook(set, 'wandered')).toBe(true);
    expect(inBook(set, 'libraries')).toBe(true);
    expect(inBook(set, 'quiet')).toBe(false);
  });
  it('同一个词点两下取消，不分大小写', () => {
    let p = togglePick([], { word: 'Library', sentence: 'a' });
    p = togglePick(p, { word: 'quiet', sentence: 'b' });
    p = togglePick(p, { word: 'library', sentence: 'c' });
    expect(p.map((x) => x.word)).toEqual(['quiet']);
  });
});
