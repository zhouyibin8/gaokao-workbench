import { describe, it, expect } from 'vitest';
import { SSEParser } from '../src/lib/sse';
import { extractJSON } from '../src/lib/jsonExtract';
import { cer, countUnclear } from '../src/lib/cer';
import { classifyPdf, statText, findHeadings, inferPageOffset } from '../src/lib/pdfAnalysis';

describe('SSEParser', () => {
  it('handles split chunks, CRLF and trailing event', () => {
    const p = new SSEParser();
    expect(p.push('data: {"a"')).toEqual([]);
    expect(p.push(':1}\r\n\r\ndata: [DONE]')).toEqual(['{"a":1}']);
    expect(p.flush()).toEqual(['[DONE]']);
  });
  it('ignores comments and event names', () => {
    const p = new SSEParser();
    expect(p.push(': keep-alive\n\nevent: x\ndata: 1\n\n')).toEqual(['1']);
  });
});

describe('extractJSON', () => {
  it('parses fenced and embedded JSON', () => {
    expect(extractJSON('```json\n{"a":1}\n```')).toEqual({ ok: true, value: { a: 1 } });
    expect(extractJSON('结果如下：{"b":[1,2]} 完毕')).toEqual({ ok: true, value: { b: [1, 2] } });
    expect(extractJSON('no json').ok).toBe(false);
  });
});

describe('cer', () => {
  it('is zero for identical text modulo whitespace and punctuation width', () => {
    expect(cer('我爱 学习，天天向上。', '我爱学习,天天向上.').cer).toBe(0);
  });
  it('catches a silently corrected typo', () => {
    // 学生写了错别字「在接再厉」，模型改成了「再接再厉」——这正是我们要发现的
    const r = cer('我们要在接再厉', '我们要再接再厉');
    expect(r.distance).toBe(1);
    expect(r.ops.find((o) => o.op === 'sub')).toEqual({ op: 'sub', ref: '在', hyp: '再' });
  });
  it('keeps 【?】 markers intact in the diff', () => {
    const r = cer('第二段的内容', '第二段【?】内容');
    expect(r.distance).toBe(1);
    expect(r.ops.find((o) => o.op === 'sub')).toEqual({ op: 'sub', ref: '的', hyp: '【?】' });
  });
  it('counts unclear marks', () => {
    expect(countUnclear('这【?】是【？】')).toBe(2);
  });
});

describe('pdfAnalysis', () => {
  it('classifies scanned vs text PDFs', () => {
    expect(classifyPdf([1, 2, 3, 4, 5].map((i) => statText(i, ''))).kind).toBe('扫描版');
    const zh = '细胞是生物体结构和功能的基本单位'.repeat(10);
    expect(classifyPdf([1, 2, 3].map((i) => statText(i, zh))).kind).toBe('文字版');
    expect(classifyPdf([1, 2, 3].map((i) => statText(i, 'ÏÐÑ¸¹º»¼½¾¿ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏ'.repeat(3)))).kind).toBe('文字层疑似乱码');
  });
  it('finds chapter/section headings once each', () => {
    const h = findHeadings([
      { page: 3, lines: ['目录', '第1章 走近细胞', '第1节 细胞是生命活动的基本单位'] },
      { page: 4, lines: ['第1章 走近细胞'] },
      { page: 9, lines: ['第1章 走近细胞'] },
      { page: 10, lines: ['第1节 细胞是生命活动的基本单位', '正文……'] },
      { page: 20, lines: ['第2节 细胞的多样性和统一性'] },
      { page: 30, lines: ['第2章 组成细胞的分子', '第1节 细胞中的元素和化合物'] },
    ]);
    expect(h.map((x) => `${x.level}${x.num}@${x.page}`)).toEqual(['chapter1@4', 'section1@10', 'section2@20', 'chapter2@30', 'section1@30']);
  });
  it('infers printed page offset', () => {
    const r = inferPageOffset([
      { page: 10, numbers: [2] },
      { page: 11, numbers: [3, 2024] },
      { page: 12, numbers: [4] },
      { page: 13, numbers: [] },
      { page: 14, numbers: [1] },
    ]);
    expect(r).toEqual({ offset: 8, support: 0.75, sampled: 4 });
  });
});

import { extraBodyForPlatform } from '../src/lib/settings';
describe('extraBodyForPlatform', () => {
  it('fills no-thinking presets but keeps manual edits and reasoning', () => {
    const cur = { vision: '', sheet: '', reasoning: '', writing: '{"enable_thinking":false}', fast: '{"temperature":0.1}' };
    const r = extraBodyForPlatform({...cur,tutor:'',tutorVision:''}, 'ark');
    expect(r.vision).toBe('{"thinking":{"type":"disabled"}}');
    expect(r.writing).toBe('{"thinking":{"type":"disabled"}}');
    expect(r.fast).toBe('{"temperature":0.1}');
    expect(r.reasoning).toBe('');
  });
});

import { providerFor, DEFAULT_SETTINGS } from '../src/lib/settings';
import { buildReport } from '../src/lib/report';
describe('per-role provider', () => {
  const s = {
    ...DEFAULT_SETTINGS,
    apiKey: 'sk-main-secret',
    roleProviders: { vision: { enabled: true, platform: 'bailian' as const, baseURL: 'https://dashscope.aliyuncs.com/compatible-mode/v1', apiKey: 'sk-vision-secret' } },
  };
  it('uses the override only for that role', () => {
    expect(providerFor(s, 'vision')).toMatchObject({ platform: 'bailian', apiKey: 'sk-vision-secret', override: true });
    expect(providerFor(s, 'sheet')).toMatchObject({ platform: 'bailian', apiKey: 'sk-vision-secret', override: true });
    expect(providerFor(s, 'fast')).toMatchObject({ platform: 'deepseek', baseURL: 'https://api.deepseek.com', apiKey: 'sk-main-secret', override: false });
    expect(providerFor({ ...s, roleProviders: { vision: { ...s.roleProviders.vision, enabled: false } } }, 'vision').override).toBe(false);
  });
  it('report never contains any key', () => {
    const md = buildReport([], s);
    expect(md).toContain('vision 角色改用：bailian');
    expect(md).not.toContain('secret');
  });
});

import { modelsForPlatform } from '../src/lib/settings';
describe('DeepSeek defaults', () => {
  it('prefills deepseek-flash, keeps manual model names, clears presets when leaving', () => {
    const empty = { tutor:'', tutorVision:'', vision: '', sheet: '', reasoning: '', writing: '', fast: '' };
    expect(modelsForPlatform(empty, 'deepseek')).toEqual({ tutor:'deepseek-flash', tutorVision:'deepseek-flash', vision: 'deepseek-flash', sheet: 'deepseek-flash', reasoning: 'deepseek-flash', writing: 'deepseek-flash', fast: 'deepseek-flash' });
    expect(modelsForPlatform({ ...empty, reasoning: 'deepseek-v4-pro' }, 'deepseek').reasoning).toBe('deepseek-v4-pro');
    expect(modelsForPlatform(modelsForPlatform(empty, 'deepseek'), 'bailian').vision).toBe('');
  });
  it('uses low thinking for reasoning, image tutoring and sheet grading', () => {
    const r = extraBodyForPlatform({ tutor:'', tutorVision:'', vision: '', sheet: '', reasoning: '', writing: '', fast: '' }, 'deepseek');
    expect(JSON.parse(r.vision)).toEqual({ thinking: { type: 'disabled' } });
    expect(JSON.parse(r.reasoning)).toEqual({ thinking: { type: 'enabled' }, reasoning_effort: 'low' });
    expect(JSON.parse(r.tutorVision)).toEqual({ thinking: { type: 'enabled' }, reasoning_effort: 'low' });
    expect(JSON.parse(r.sheet)).toEqual({ thinking: { type: 'enabled' }, reasoning_effort: 'low' });
    expect(extraBodyForPlatform(r, 'bailian').reasoning).toBe('');
  });
});
