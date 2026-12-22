import { describe, expect, it } from 'vitest';
import { afterReflection, applyReview, dayStart, DAY, dueQueue, reviewKindFor } from '../src/lib/srs';
import { answersMatch, choiceSet, toNumber } from '../src/lib/answer';
import { parseCitations, hasCitationOrNotCovered } from '../src/lib/citation';
import { vDiagnosis, vEntryDiagnosis, vStem, vTag, vVariant, SchemaError, stripOptionLabel } from '../src/lib/schema';
import { leafTypes, typeLabel, typeGroups } from '../src/lib/qtypes';
import { relativeBox } from '../src/lib/imageproc';
import { splitMath, joinMath } from '../src/lib/mathtext';
import { costOf, isDeepSeekPeak } from '../src/lib/cost';
import { enhancePixels, clampBox } from '../src/lib/imageproc';
import { collectSources } from '../src/lib/llm';
import { stripKeys } from '../src/lib/backup';

const IV = [1, 3, 7, 15, 30];
const T0 = new Date(2026, 11, 21, 20, 0).getTime();

describe('掌握度状态机', () => {
  it('完成复盘 → 巩固中，次日复习', () => {
    const s = afterReflection(T0, IV);
    expect(s.status).toBe('巩固中');
    expect(s.srs.nextReviewAt).toBe(dayStart(T0, 1));
  });
  it('连续对 2 次（相隔 ≥ 7 天）→ 待变式验证 → 变式对 → 已掌握（60 天抽查）', () => {
    let s = afterReflection(T0, IV);
    s = applyReview(s, '原题', true, T0 + DAY, IV);
    expect(s.status).toBe('巩固中');
    expect(s.srs.nextReviewAt).toBe(dayStart(T0 + DAY, 3));
    s = applyReview(s, '原题', true, T0 + 8 * DAY, IV);
    expect(s.status).toBe('待变式验证');
    expect(reviewKindFor({ status: s.status, variants: [], variantSkipped: false })).toBe('变式');
    s = applyReview(s, '变式', true, T0 + 15 * DAY, IV);
    expect(s.status).toBe('已掌握');
    expect(s.srs.nextReviewAt).toBe(dayStart(T0 + 15 * DAY, 60));
    expect(reviewKindFor({ status: s.status, variants: [] })).toBe('抽查');
  });
  it('任何一次做错 → 巩固中，从第 1 档重来', () => {
    let s = afterReflection(T0, IV);
    s = applyReview(s, '原题', true, T0 + DAY, IV);
    s = applyReview(s, '原题', false, T0 + 4 * DAY, IV);
    expect(s).toEqual({ status: '巩固中', srs: { step: 0, nextReviewAt: dayStart(T0 + 4 * DAY, 1), consecutiveCorrect: 0 } });
    const m = { status: '已掌握' as const, srs: { step: 5, nextReviewAt: 0, consecutiveCorrect: 3 } };
    expect(applyReview(m, '抽查', false, T0, IV).status).toBe('巩固中');
    const v = { status: '待变式验证' as const, srs: { step: 2, nextReviewAt: 0, consecutiveCorrect: 2 } };
    expect(applyReview(v, '变式', false, T0, IV).status).toBe('巩固中');
  });
  it('知识检验不改变状态；待复盘不受复习影响', () => {
    const s = afterReflection(T0, IV);
    expect(applyReview(s, '知识检验', false, T0, IV)).toBe(s);
    const p = { status: '待复盘' as const, srs: { step: 0, nextReviewAt: 0, consecutiveCorrect: 0 } };
    expect(applyReview(p, '原题', true, T0, IV)).toBe(p);
  });
  it('变式无法生成时用原题验证', () => {
    expect(reviewKindFor({ status: '待变式验证', variants: [], variantSkipped: true })).toBe('原题');
  });
  it('间隔超过表长时用最后一档', () => {
    const s = { status: '巩固中' as const, srs: { step: 9, nextReviewAt: 0, consecutiveCorrect: 0 } };
    expect(applyReview(s, '原题', true, T0, IV).srs.nextReviewAt).toBe(dayStart(T0, 30));
  });
  it('今日队列：只取到期的，按到期排序，有上限', () => {
    const mk = (status: any, at: number) => ({ status, srs: { step: 0, nextReviewAt: at, consecutiveCorrect: 0 } });
    const items = [mk('巩固中', dayStart(T0) + 5), mk('巩固中', dayStart(T0, -3)), mk('巩固中', dayStart(T0, 1)), mk('待复盘', 0), mk('已掌握', dayStart(T0, -1))];
    const { queue, overflow } = dueQueue(items, T0, 2);
    expect(queue.map((x) => x.srs.nextReviewAt)).toEqual([dayStart(T0, -3), dayStart(T0, -1)]);
    expect(overflow).toBe(1);
  });
});

describe('答案标准化比对', () => {
  it.each([
    ['\\frac{1}{2}', '0.5'],
    ['$\\dfrac{3}{4}$', '0.75'],
    ['50%', '0.5'],
    ['2.0 m/s', '2'],
    ['9.8\\,\\text{m/s}^2', '9.80'],
    ['x=3', '3'],
    ['-\\frac{1}{3}', '-0.3333'],
    ['1.2\\times10^{3}', '1200'],
    ['AC', 'C、A'],
    ['选B', 'B'],
    ['2，3', '3;2'],
    ['\\ce{H2O}', '\\ce{H2O}'],
    ['(1,2)', '(1,2)'],
  ])('%s ≈ %s', (a, b) => expect(answersMatch(a, b)).toBe(true));
  it.each([
    ['0.5', '0.6'],
    ['AB', 'A'],
    ['2，3', '2，4'],
    ['', ''],
    ['3', '-3'],
  ])('%s ≠ %s', (a, b) => expect(answersMatch(a, b)).toBe(false));
  it('数值解析', () => {
    expect(toNumber('3 N')).toBe(3);
    expect(toNumber('abc')).toBeNull();
    expect(choiceSet('A, C')).toBe('AC');
  });
});

describe('生物出处校验', () => {
  it('有效与无效出处', () => {
    const r = parseCitations('线粒体是有氧呼吸主要场所【必修1 第3章第2节】，见【选必1 第二章第3节 p.27】；编的【必修1 第7章第1节】【必修2 第1章第9节】');
    expect(r.map((x) => x.valid)).toEqual([true, true, false, false]);
    expect(r[0].title).toContain('细胞器之间的分工合作');
    expect(r[1]).toMatchObject({ book: '选择性必修1', chapter: 2, section: 3, page: 27 });
    expect(r[2].problem).toContain('没有第7章');
  });
  it('课本未涉及也算标注', () => {
    expect(hasCitationOrNotCovered('这一点【课本未涉及】')).toBe(true);
    expect(hasCitationOrNotCovered('没有出处')).toBe(false);
  });
});

describe('模型输出 JSON 校验', () => {
  it('生成题目：选项去字母，题干必填', () => {
    expect(vStem({ stem_markdown: '求 [图1]', options: ['A. 1', '(B) 2'] })).toEqual({ stem: '求 [图1]', options: ['1', '2'] });
    expect(() => vStem({ stem_markdown: '' })).toThrow(SchemaError);
  });
  it('录题诊断：结果只认四种，标注越界丢弃', () => {
    const base = { hints: ['a', 'b'], solution: 's', cause_codes: [], core: 'c' };
    const d = vEntryDiagnosis({ ...base, outcome: '好题', nodes: [1, 50], type: 2, difficulty: 4, answer: 'B' }, 3, 3);
    expect(d).toMatchObject({ outcome: '好题', answer: 'B', tag: { nodes: [1], type: 2, difficulty: 4 } });
    expect(vEntryDiagnosis({ ...base, outcome: '随便' }, 3, 3).outcome).toBeNull();
  });
  it('诊断：两级提示必填，错因编码必须在表里', () => {
    const d = vDiagnosis({ error_step: 'x', cause_codes: ['K1', 'ZZ9'], agrees: 'true', hints: ['a', 'b'], solution: 's', core: 'c' });
    expect(d.causeCodes).toEqual(['K1']);
    expect(d.agrees).toBe(true);
    expect(() => vDiagnosis({ hints: ['a'], solution: 's' })).toThrow(SchemaError);
  });
  it('标注：越界编号丢弃', () => {
    expect(vTag({ nodes: [0, 99, 1, 1], type: 5, difficulty: 9 }, 3, 2)).toEqual({ nodes: [0, 1], type: null, difficulty: null });
  });
  it('变式：缺答案报错', () => {
    expect(() => vVariant({ stem: 'q', answer: '' })).toThrow(SchemaError);
    expect(stripOptionLabel('C．xx')).toBe('xx');
  });
  it('框坐标', () => {
    expect(clampBox([900, 900, 100, 100])).toEqual([100, 100, 900, 900]);
    expect(clampBox([0, 0, 5, 5])).toBeNull();
    expect(clampBox('x')).toBeNull();
  });
});

describe('费用估算', () => {
  it('高峰/空闲（北京时间）', () => {
    expect(isDeepSeekPeak(Date.UTC(2026, 11, 21, 2, 0))).toBe(true); // 周一 10:00
    expect(isDeepSeekPeak(Date.UTC(2026, 11, 21, 5, 0))).toBe(false); // 周一 13:00
    expect(isDeepSeekPeak(Date.UTC(2026, 11, 20, 2, 0))).toBe(false); // 周日
  });
  it('缓存命中单独计价', () => {
    const peak = Date.UTC(2026, 11, 21, 2, 0);
    expect(costOf({ at: peak, model: 'deepseek-flash', inTokens: 1e6, outTokens: 1e6, cacheHitTokens: 5e5 })).toBeCloseTo(0.02 + 1 + 8);
    expect(costOf({ at: peak + 3 * 3600e3, model: 'deepseek-flash', inTokens: 1e6, outTokens: 0, cacheHitTokens: 0 })).toBeCloseTo(1);
    expect(costOf({ at: peak, model: 'unknown', inTokens: 1, outTokens: 1 })).toBeNull();
  });
});

describe('图形增强', () => {
  it('灰底变白、线条变黑、红笔去掉', () => {
    const px = (r: number, g: number, b: number) => [r, g, b, 255];
    const data = new Uint8ClampedArray([...Array(80)].flatMap(() => px(200, 200, 195)).concat(...Array(15).fill(px(40, 40, 40)), ...Array(5).fill(px(220, 30, 30))));
    const { lineArt } = enhancePixels(data);
    expect(lineArt).toBe(true);
    expect(data[0]).toBe(255); // 纸
    expect(data[80 * 4]).toBe(0); // 线条
    expect(data[95 * 4]).toBe(255); // 红笔
  });
});

describe('联网来源 / 备份', () => {
  it('从 annotations 和 server_tool_calls 取来源', () => {
    const r = collectSources({
      annotations: [{ type: 'url_citation', url_citation: { url: 'https://a', title: 'https://a' } }],
      server_tool_calls: [{ calls: [{ sources: [{ url: 'https://a', title: 'A 页' }, { url: 'https://b', title: 'B' }] }] }],
    });
    expect(r.citations).toEqual([{ url: 'https://a', title: 'A 页' }]);
    expect(r.searched.map((x) => x.url)).toEqual(['https://a', 'https://b']);
  });
  it('备份不含 Key', () => {
    const s = stripKeys({ apiKey: 'sk-1', roleProviders: { vision: { enabled: true, platform: 'bailian', baseURL: 'x', apiKey: 'sk-2' } } });
    expect(JSON.stringify(s)).not.toContain('sk-');
  });
});

describe('题型列表', () => {
  it('四科都有两级题型，具体题型带大类名', () => {
    for (const sub of ['数学', '物理', '化学', '生物'] as const) {
      expect(typeGroups(sub).length).toBeGreaterThanOrEqual(2);
      expect(leafTypes(sub).length).toBeGreaterThanOrEqual(5);
    }
    expect(typeLabel('qt.ma.jd.sl')).toBe('解答题 › 数列');
    expect(typeLabel('qt.ma.tk.tk')).toBe('填空题');
    expect(typeLabel('nope')).toBe('');
  });
});

describe('框坐标换算', () => {
  it('照片坐标 → 题目区域内坐标', () => {
    expect(relativeBox([600, 100, 900, 400], [0, 0, 1000, 500])).toEqual([600, 200, 900, 800]);
    expect(relativeBox([0, 900, 100, 950], [0, 0, 1000, 500])).toBeNull();
  });
});

describe('文字与公式拆分', () => {
  it('拆开再拼回去不变', () => {
    for (const t of ['斜面倾角 $\\theta=30^\\circ$，求 $a$。', '$$x^2$$\n第二行', '没有公式', '价格 5 元 $', '']) {
      expect(joinMath(splitMath(t))).toBe(t);
    }
    expect(splitMath('a $x$ b').map((x) => x.type)).toEqual(['text', 'math', 'text']);
    expect(splitMath('$x$')[0]).toEqual({ type: 'math', value: 'x', display: false });
  });
});
