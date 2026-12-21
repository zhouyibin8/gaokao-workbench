import { describe, expect, it } from 'vitest';
import { anchorAnnotations, computeGrade, diffDrafts, essayLength, grammarStats, numbered, revisionParts, splitSentences, uniqueTypos } from '../src/lib/essay';
import { applyVocabReview, cloze, dueVocab, levelOf, modeFor, normWord, spellingOk, VOCAB_INTERVALS } from '../src/lib/dict';
import { sentenceAround, wordAround } from '../src/ui/Lookup';
import type { Annotation, VocabEntry } from '../src/lib/types';

const DAY = 86400000;

describe('作文切句', () => {
  it('中文按 。！？；， 切，引号跟着前一句，保留段落号', () => {
    const s = splitSentences('他说：“好！”我们走吧。\n\n第二段，结束', 'zh');
    expect(s.map((x) => x.text)).toEqual(['他说：“好！”', '我们走吧。', '第二段，', '结束']);
    expect(s.map((x) => x.para)).toEqual([0, 0, 1, 1]);
  });
  it('英文：缩写和小数不切', () => {
    const s = splitSentences('Mr. Li paid 3.5 yuan. It was cheap! Was it?', 'en');
    expect(s.map((x) => x.text)).toEqual(['Mr. Li paid 3.5 yuan.', 'It was cheap!', 'Was it?']);
  });
  it('年份结尾照常切', () => {
    expect(splitSentences('It happened in 2020. Then we left.', 'en').length).toBe(2);
  });
  it('编号文本带段落标记', () => {
    const t = numbered(splitSentences('甲。乙。\n丙。', 'zh'));
    expect(t).toBe('（第1段）\n[0] 甲。\n[1] 乙。\n\n（第2段）\n[2] 丙。');
  });
});

describe('字数 / 词数', () => {
  it('中文不计空白和【?】，英文数词', () => {
    expect(essayLength('我们 走吧。\n【?】好', 'zh')).toBe(6);
    expect(essayLength("I don't like well-known places, OK?", 'en')).toBe(6);
  });
});

describe('批注挂到句子上', () => {
  const sents = splitSentences('我们要在接再厉。不断的前进。', 'zh');
  const a = (x: Partial<Annotation>): Annotation => ({ i: 0, type: '病句', original: '', comment: 'c', ...x });
  it('编号错了就到前后句找', () => {
    const out = anchorAnnotations([a({ i: 0, type: '用词', original: '不断的' })], sents);
    expect(out[0].i).toBe(1);
  });
  it('找不到原文的丢掉；重复的去掉；越界的全文找', () => {
    const out = anchorAnnotations(
      [a({ original: '没有这句' }), a({ i: 0, type: '错别字', original: '在接再厉' }), a({ i: 0, type: '错别字', original: '在接再厉' }), a({ i: 99, type: '用词', original: '前进' })],
      sents,
    );
    expect(out.map((x) => [x.i, x.original])).toEqual([
      [0, '在接再厉'],
      [1, '前进'],
    ]);
  });
  it('未知类型丢掉', () => {
    expect(anchorAnnotations([a({ type: '其他' as never, original: '我们' })], sents)).toEqual([]);
  });
  it('修订痕迹拆分', () => {
    expect(revisionParts('不断的前进。', { original: '的', suggestion: '地' })).toEqual({ before: '不断', del: '的', ins: '地', after: '前进。' });
    expect(revisionParts('abc', { original: 'x', suggestion: 'y' })).toBeNull();
  });
});

describe('算分', () => {
  const ai = { scores: { 内容: 18, 表达: 25, 发展: 15 }, overall: 'o', upgrades: ['a', 'b', 'c', 'd'] };
  it('语文：维度封顶 + 错别字（重复不计）+ 缺标题 + 字数不足', () => {
    const anns: Annotation[] = [
      { i: 0, type: '错别字', original: '在', comment: '' },
      { i: 1, type: '错别字', original: '在', comment: '' },
      { i: 2, type: '错别字', original: '的', comment: '' },
    ];
    expect(uniqueTypos(anns)).toEqual(['在', '的']);
    const g = computeGrade('语文作文', ai, { title: '', text: '字'.repeat(700), annotations: anns });
    expect(g.scores).toEqual({ 内容: 18, 表达: 20, 发展: 15 });
    expect(g.deductions.map((d) => d.points)).toEqual([2, 2, 2]);
    expect(g.total).toBe(53 - 6);
    expect(g.upgrades.length).toBe(3);
    expect(g.length).toBe(700);
  });
  it('英语：分数封顶，档次按前端规则', () => {
    const g = computeGrade('应用文', { score: 99, band: '乱写', overall: 'o', upgrades: [] }, { title: '', text: 'Hi there.', annotations: [] });
    expect(g.total).toBe(15);
    expect(g.band).not.toBe('乱写');
    expect(g.max).toBe(15);
  });
  it('高频语法错误统计', () => {
    const s = grammarStats([
      [{ i: 0, type: '病句', grammar: '时态', original: 'go', comment: '' }],
      [
        { i: 0, type: '病句', grammar: '时态', original: 'eat', comment: '' },
        { i: 1, type: '病句', grammar: '冠词', original: 'a', comment: '' },
      ],
    ]);
    expect(s[0]).toMatchObject({ kind: '时态', n: 2 });
    expect(s[1]).toMatchObject({ kind: '冠词', n: 1 });
  });
});

describe('两稿对比', () => {
  it('英文按词', () => {
    const ops = diffDrafts('I go to school.', 'I went to school.', 'en');
    expect(ops.filter((o) => o.op !== 'eq').map((o) => [o.ref, o.hyp])).toEqual([['go', 'went']]);
  });
  it('中文按字', () => {
    const ops = diffDrafts('不断的前进', '不断地前进', 'zh');
    expect(ops.some((o) => o.op === 'sub' && o.ref === '的' && o.hyp === '地')).toBe(true);
  });
});

describe('单词本', () => {
  const entry = (p: Partial<VocabEntry> = {}): VocabEntry => ({
    lemma: 'go',
    card: { word: 'go', lemma: 'go', isPhrase: false, phonetic: {}, senses: [{ pos: 'v.', zh: '去' }], forms: {}, derivatives: [], collocations: [], confusables: [] },
    level: '初中',
    contexts: [{ sentence: 'I went home.', form: 'went', addedAt: 0 }],
    addedAt: 0,
    srs: { step: 0, nextReviewAt: 0 },
    reviews: [],
    ...p,
  });
  it('间隔：对了升级，错了清零，半会原地明天再来', () => {
    const t = new Date(2026, 0, 1, 10).getTime();
    const a = applyVocabReview(entry(), '看词说义', true, t);
    expect(a.srs.step).toBe(1);
    expect(a.srs.nextReviewAt - new Date(2026, 0, 1).getTime()).toBe(VOCAB_INTERVALS[0] * DAY);
    const b = applyVocabReview(entry({ srs: { step: 3, nextReviewAt: 0 } }), '看义拼写', false, t);
    expect(b.srs.step).toBe(0);
    const c = applyVocabReview(entry({ srs: { step: 3, nextReviewAt: 0 } }), '看词说义', true, t, '半会');
    expect(c.srs.step).toBe(3);
    expect(c.srs.nextReviewAt - new Date(2026, 0, 1).getTime()).toBe(DAY);
    expect(c.reviews.length).toBe(1);
  });
  it('复习方式', () => {
    expect(modeFor(entry())).toBe('看词说义');
    expect(modeFor(entry({ srs: { step: 3, nextReviewAt: 0 } }))).toBe('原句挖空');
    expect(modeFor(entry({ srs: { step: 2, nextReviewAt: 0 } }))).toBe('看义拼写');
  });
  it('每天上限', () => {
    const all = [1, 2, 3].map((i) => entry({ lemma: `w${i}`, srs: { step: 0, nextReviewAt: i } }));
    expect(dueVocab(all, 10, 2)).toMatchObject({ overflow: 1 });
    expect(dueVocab(all, 2, 5).queue.map((e) => e.lemma)).toEqual(['w1', 'w2']);
  });
  it('挖空保留首字母，只挖整词', () => {
    expect(cloze('I went home.', 'went')).toEqual({ text: 'I w___ home.', answer: 'went' });
    expect(cloze('Wentworth went.', 'went')?.text).toBe('Wentworth w___.');
    expect(cloze('No match.', 'went')).toBeNull();
  });
  it('拼写判对：大小写、弯引号、空格', () => {
    expect(spellingOk('  Don’t ', "don't")).toBe(true);
    expect(spellingOk('goo', 'go')).toBe(false);
  });
  it('课标级别查本地表；短语看最难的实词', async () => {
    expect(await levelOf('went', 'go')).toBe('初中');
    expect(await levelOf('xyzzyq', 'xyzzyq')).toBe('课标外');
    expect(['初中', '必修', '选必']).toContain(await levelOf('look forward to', 'look forward to'));
  });
  it('查词前清理', () => {
    expect(normWord(' “Hello,” ')).toBe('Hello');
    expect(normWord('don’t')).toBe("don't");
  });
});

describe('点词取句', () => {
  const text = 'I like cats. She went to the library yesterday! OK?';
  it('取整个词', () => {
    expect(wordAround(text, text.indexOf('ibrary'))).toBe('library');
  });
  it('取所在句子', () => {
    expect(sentenceAround(text, text.indexOf('went'))).toBe('She went to the library yesterday!');
    expect(sentenceAround(text, 2)).toBe('I like cats.');
  });
});
