import { describe, expect, it } from 'vitest';
import { applyVocabReview, collocationCloze, dropSense, dueSense, familyInBook, modeFor, senseTracks, sentenceForLookup, spellError, spellStats, wordFamily } from '../src/lib/dict';
import { gramBank, gramCategory, pairClose, parseBreakdown, sentenceLayers } from '../src/lib/english';
import { effectiveFocus, focusParts, nextPartsDone } from '../src/ui/ReviewFocus';
import { arrowSteps, orderedLists, orderResult, shuffled } from '../src/lib/ordering';
import { countQualifiers, splitQualifiers } from '../src/lib/qualifiers';
import { errorBank } from '../src/lib/essay';
import { goodSentences, imitationMarkdown } from '../src/lib/clipBuilders';
import type { DictCard, Essay, Mistake, VocabEntry } from '../src/lib/types';

const DAY = 86400000;
const card = (p: Partial<DictCard> = {}): DictCard => ({
  word: 'decide',
  lemma: 'decide',
  isPhrase: false,
  phonetic: {},
  senses: [
    { pos: 'v.', zh: '决定' },
    { pos: 'v.', zh: '裁决' },
  ],
  forms: { past: 'decided' },
  derivatives: [
    { word: 'decision', pos: 'n.', zh: '决定' },
    { word: 'decisive', pos: 'adj.', zh: '果断的' },
  ],
  collocations: [{ phrase: 'decide on sth', zh: '决定某事' }],
  confusables: [],
  ...p,
});
const entry = (p: Partial<VocabEntry> = {}): VocabEntry => ({ lemma: 'decide', card: card(), level: '必修', contexts: [], addedAt: 0, srs: { step: 0, nextReviewAt: 0 }, reviews: [], ...p });

describe('按词义收藏', () => {
  it('老数据只有一条线，算在第一条原句的义项上', () => {
    const e = entry({ contexts: [{ sentence: 's', form: 'decide', sense: 1, addedAt: 0 }], srs: { step: 2, nextReviewAt: 5 } });
    expect(senseTracks(e)).toEqual([{ sense: 1, step: 2, nextReviewAt: 5 }]);
  });
  it('只改这次考的那个意思；整个词的 srs = 最早到期的意思', () => {
    const t = new Date(2026, 0, 1, 10).getTime();
    const e = entry({ senseSrs: { 0: { step: 3, nextReviewAt: 0 }, 1: { step: 0, nextReviewAt: 10 } } });
    expect(dueSense(e).sense).toBe(0);
    const a = applyVocabReview(e, '看词说义', true, t, '会', { sense: 0 });
    expect(a.senseSrs![0].step).toBe(4);
    expect(a.senseSrs![1]).toEqual({ step: 0, nextReviewAt: 10 });
    expect(a.srs.nextReviewAt).toBe(10);
    expect(a.reviews[0].sense).toBe(0);
    expect(dropSense(a, 1).senseSrs).toEqual({ 0: a.senseSrs![0] });
    expect(dropSense(dropSense(a, 1), 0).senseSrs).toEqual({ 0: a.senseSrs![0] });
  });
  it('认识但慢：不升档，间隔减半（至少 2 天）', () => {
    const t = new Date(2026, 0, 1, 10).getTime();
    const a = applyVocabReview(entry({ srs: { step: 4, nextReviewAt: 0 } }), '看词说义', true, t, '慢');
    expect(a.srs.step).toBe(4);
    expect(a.srs.nextReviewAt - new Date(2026, 0, 1).getTime()).toBe(4 * DAY); // 第 4 档 7 天 → 4 天
    const b = applyVocabReview(entry({ srs: { step: 1, nextReviewAt: 0 } }), '看义拼写', true, t, '慢');
    expect(b.srs.nextReviewAt - new Date(2026, 0, 1).getTime()).toBe(2 * DAY);
  });
});

describe('搭配挖空 / 拼写归因 / 词族', () => {
  it('挖掉介词；短语词条挖自己里面的介词；没有能考的返回 null', () => {
    expect(collocationCloze(entry())).toMatchObject({ text: 'decide ____ sth', answer: 'on' });
    const ph = entry({ lemma: 'look forward to', card: card({ lemma: 'look forward to', isPhrase: true, collocations: [] }) });
    expect(collocationCloze(ph)?.answer).toBe('forward to');
    expect(collocationCloze(entry({ card: card({ collocations: [{ phrase: 'decide', zh: '' }] }) }))).toBeNull();
    expect(modeFor(entry(), 2)).toBe('搭配挖空');
  });
  it('拼写错因', () => {
    expect(spellError('begining', 'beginning')?.kind).toBe('双写');
    expect(spellError('untill', 'until')?.kind).toBe('双写');
    expect(spellError('recieve', 'receive')?.kind).toBe('字母顺序');
    expect(spellError('enviroment', 'environment')).toEqual({ kind: '漏字母', detail: '漏了 n' });
    expect(spellError('truely', 'truly')?.kind).toBe('多字母');
    expect(spellError('seperate', 'separate')?.kind).toBe('元音');
    expect(spellError('decide', 'decided', ['decide'])?.kind).toBe('词形');
    expect(spellError('decided', 'decided')).toBeNull();
    const now = 100 * DAY;
    const all = [entry({ reviews: [{ at: now, mode: '看义拼写', correct: false, err: '双写' }, { at: now, mode: '看义拼写', correct: false, err: '双写' }, { at: 0, mode: '看义拼写', correct: false, err: '元音' }] })];
    expect(spellStats(all, now)).toEqual([{ kind: '双写', n: 2, words: ['decide'] }]);
  });
  it('词族按词性归到一起；单词本里同词族的词互相关联', () => {
    expect(wordFamily(card()).map((g) => [g.pos, g.words.map((w) => w.word)])).toEqual([
      ['名词', ['decision']],
      ['动词', ['decide']],
      ['形容词', ['decisive']],
    ]);
    const d = entry({ lemma: 'decision', card: card({ lemma: 'decision', derivatives: [{ word: 'decide', pos: 'v.', zh: '' }] }) });
    expect(familyInBook(entry(), [entry(), d]).map((x) => x.lemma)).toEqual(['decision']);
    expect(familyInBook(d, [entry(), d]).map((x) => x.lemma)).toEqual(['decide']);
  });
});

describe('阅读 / 语法填空', () => {
  it('语法填空按规则归考点', () => {
    expect(gramCategory({ rule: '非谓语：主动 → doing', answer: 'walking' })).toBe('非谓语');
    expect(gramCategory({ rule: '形容词修饰名词', answer: 'various', hint: 'vary' })).toBe('词性转换');
    expect(gramCategory({ rule: '一般过去时', answer: 'went', hint: 'go' })).toBe('时态');
    expect(gramCategory({ rule: '', answer: 'the' })).toBe('冠词');
    expect(gramCategory({ rule: '', answer: 'x', cat: '介词' })).toBe('介词');
    const p = { id: 'p', subject: '英语', gramCards: [{ sentence: 'a ___', answer: 'went', rule: '时态：过去', cardId: 'c1' }, { sentence: 'b ___', answer: 'doing', rule: '非谓语' }] } as unknown as Mistake;
    const c1 = { id: 'c1', reviews: [{ correct: false }, { correct: true }] } as unknown as Mistake;
    const g = gramBank([p, c1]);
    expect(g.map((x) => x.cat)).toEqual(['时态', '非谓语']);
    expect(g[0].items[0].misses).toBe(1);
  });
  it('长难句分层：主干 / 从句 / 修饰', () => {
    const b = parseBreakdown('主干：The number is on the decline\n- of students → 介词短语作定语\n- who walk to school → 定语从句修饰 students\n译：步行上学的学生人数在下降。')!;
    expect(b.parts.length).toBe(2);
    expect(b.translation).toBe('步行上学的学生人数在下降。');
    const segs = sentenceLayers('The number of students who walk to school is on the decline.', b);
    expect(segs.filter((x) => x.layer === 1).map((x) => x.text)).toEqual(['who walk to school']);
    expect(segs.filter((x) => x.layer === 2).map((x) => x.text)).toEqual(['of students']);
    expect(segs.map((x) => x.text).join('')).toBe('The number of students who walk to school is on the decline.');
  });
  it('同义替换：大致对上就算', () => {
    expect(pairClose('Is decreasing', 'is decreasing')).toBe(true);
    expect(pairClose('decreasing', 'is decreasing')).toBe(true);
    expect(pairClose('growing', 'is decreasing')).toBe(false);
  });
});

describe('数学大题分段复习', () => {
  const m = (partsDone?: string[], reviewFocus?: string) => ({ stem: { markdown: '已知…\n(1) 求a\n(2) 求b\n(3) 证明c' }, partsDone, reviewFocus }) as Pick<Mistake, 'stem' | 'partsDone' | 'reviewFocus'>;
  it('掌握了一部分 → 只做没掌握的；手动聚焦优先；全掌握 → 整题', () => {
    expect(effectiveFocus(m(['1', '2'])).focus).toBe('只重做第(3)问');
    expect(effectiveFocus(m(['1'])).focus).toBe('只重做第(2)(3)问');
    expect(effectiveFocus(m(['1'], '只列第一步方程')).focus).toBe('只列第一步方程');
    expect(effectiveFocus(m(['1', '2', '3'])).focus).toBeUndefined();
    expect(focusParts('只重做第(2)(3)问')).toEqual(['2', '3']);
    expect(focusParts('只重做第(3)问')).toEqual(['3']);
  });
  it('复习后：做对的加上，做错的去掉，全掌握就清空', () => {
    expect(nextPartsDone(['1', '2', '3'], ['1'], ['2'], ['3'])).toEqual(['1', '2']);
    expect(nextPartsDone(['1', '2', '3'], ['1', '2'], ['3'], [])).toBeUndefined();
    expect(nextPartsDone(['1', '2', '3'], ['1', '2'], [], ['2'])).toEqual(['1']);
  });
});

describe('生物：过程排序、限定词', () => {
  it('Note 里的有序列表和箭头链都能拿来排序', () => {
    const md = '# 血糖调节\n\n1. 血糖升高\n2. 胰岛B细胞分泌胰岛素\n3. **组织细胞**摄取葡萄糖\n4. 血糖降低\n\n其他\n\n1. 只有\n2. 两步';
    expect(orderedLists(md)).toEqual([['血糖升高', '胰岛B细胞分泌胰岛素', '组织细胞摄取葡萄糖', '血糖降低']]);
    expect(arrowSteps('刺激 → 感受器 → 传入神经 → 神经中枢')).toHaveLength(4);
    for (let seed = 0; seed < 20; seed++) {
      const o = shuffled([1, 2, 3], seed);
      expect([...o].sort()).toEqual([0, 1, 2]);
      expect(o).not.toEqual([0, 1, 2]);
    }
    expect(orderResult([0, 2, 1])).toEqual({ right: [true, false, false], ok: false });
    expect(orderResult([0, 1]).ok).toBe(true);
  });
  it('限定词：长的优先，「组成部分」不算', () => {
    expect(splitQualifiers('酶不一定是蛋白质，主要在细胞内起作用').filter((x) => x[1]).map((x) => x[0])).toEqual(['不一定', '主要']);
    expect(countQualifiers('细胞膜的组成部分')).toBe(0);
    expect(countQualifiers('绝大多数酶是蛋白质')).toBe(1);
  });
});

describe('作文：高频错误库、好句仿写', () => {
  const essay = (id: string, at: number, anns: { type: string; grammar?: string; original: string; suggestion?: string }[]): Essay =>
    ({ id, task: '应用文', subject: '英语', createdAt: at, drafts: [{ version: 1, title: 't', annotations: anns.map((a) => ({ i: 0, comment: '', ...a })), grade: { at }, sentences: [{ text: 'Best one.', para: 0 }] }] }) as unknown as Essay;
  it('按篇数排：出现在 2 篇以上的是习惯错误；亮点、升格不算', () => {
    const es = [
      essay('a', 1, [{ type: '病句', grammar: '时态', original: 'go', suggestion: 'went' }, { type: '亮点', original: 'x' }]),
      essay('b', 2, [{ type: '病句', grammar: '时态', original: 'eat', suggestion: 'ate' }, { type: '错别字', original: 'teh', suggestion: 'the' }, { type: '错别字', original: 'adn', suggestion: 'and' }]),
    ];
    const bank = errorBank(es);
    expect(bank[0]).toMatchObject({ kind: '时态', n: 2, essays: 2, recent: 2 });
    expect(bank[1]).toMatchObject({ kind: '拼写', n: 2, essays: 1 });
  });
  it('好句：升格句 + 最佳句，写成仿写任务', () => {
    const e = essay('a', 1, [{ type: '表达提升', original: 'very good', suggestion: 'remarkable' }]);
    e.drafts[0].grade = { at: 1, best: { i: 0, why: '' } } as never;
    const list = goodSentences(e.drafts[0]);
    expect(list).toEqual([{ original: 'very good', better: 'remarkable' }, { original: 'Best one.', better: 'Best one.' }]);
    const md = imitationMarkdown(e, 1, list, [{ pattern: 'It is … that …', why: '强调', tasks: [{ topic: '环保', cue: '写一个好处' }] }]);
    expect(md).toContain('## 1. It is … that …');
    expect(md).toContain('原句：~~very good~~ → 改好：**remarkable**');
    expect(md).toContain('- [ ] 仿写（环保）：写一个好处');
    expect(md).toContain('#/essay/a');
  });
});

describe('查词卡里继续查词', () => {
  it('只有成句的英文才带句子判断义项；搭配、释义里的词不传', () => {
    expect(sentenceForLookup('The flowers come in various colours.')).toBe('The flowers come in various colours.');
    expect(sentenceForLookup('depend on 依靠某人')).toBe('');
    expect(sentenceForLookup('decision n. 决定')).toBe('');
    expect(sentenceForLookup('He decided to go.')).toBe('He decided to go.');
    expect(sentenceForLookup('')).toBe('');
  });
});
