import { describe, it, expect } from 'vitest';
import { execFileSync } from 'node:child_process';
import { cnNum, deriveKey, parseOutline, OUTLINES, type CurriculumNode } from '../src/lib/curriculum/outline';
import math from '../data/curriculum/math.json';
import chemistry from '../data/curriculum/chemistry.json';
import biology from '../data/curriculum/biology.json';
import physics from '../data/curriculum/physics.json';

const children = (nodes: CurriculumNode[], pid: string | null) => nodes.filter((n) => n.parentId === pid);

describe('outline parser', () => {
  it('parses Chinese numerals', () => {
    expect([cnNum('一'), cnNum('十'), cnNum('十一'), cnNum('二十'), cnNum('十七'), cnNum('12')]).toEqual([1, 10, 11, 20, 17, 12]);
  });
  it('derives keys', () => {
    expect(deriveKey('题型十三：周期数列')?.key).toBe('t13');
    expect(deriveKey('模型二:其他与数列结合')?.key).toBe('m02');
    expect(deriveKey('1.10.4.2 血糖调节')).toEqual({ key: 'l1-10-4-2', name: '血糖调节', meta: { code: '1.10.4.2' } });
    expect(deriveKey('选必1赠课 第2节 原电池进阶-上')).toEqual({ key: 'xb1g-02', name: '原电池进阶-上', meta: { book: '选必1', lesson: 2 } });
    expect(deriveKey('直播 第3节 总复习')?.key).toBe('live-03');
    expect(deriveKey('随便什么')).toBeNull();
  });
  it('builds ids, order, meta and rejects bad input', () => {
    const cfg = { subject: '数学' as const, prefix: 'ma', kinds: ['course', 'chapter', 'type', 'model'] };
    const n = parseOutline('# 课 {key=core}\n## 函数 {key=func}\n### 题型一：A(直播讲)\n#### 模型一：B\n### 题型二：C', cfg);
    expect(n.map((x) => x.id)).toEqual(['ma.core', 'ma.core.func', 'ma.core.func.t01', 'ma.core.func.t01.m01', 'ma.core.func.t02']);
    expect(n[2].meta).toEqual({ live: true });
    expect(n[4].order).toBe(2);
    expect(() => parseOutline('# 课 {key=a}\n### 跳级', cfg)).toThrow(/层级跳跃/);
    expect(() => parseOutline('# 课 {key=a}\n## 无key章', cfg)).toThrow(/key/);
    expect(() => parseOutline('# 课 {key=a}\n## A {key=x}\n## B {key=x}', cfg)).toThrow(/重复/);
  });
  it('generated JSON is up to date with the outlines', () => {
    expect(() => execFileSync('node', ['scripts/build-curriculum.mjs', '--check'], { stdio: 'pipe' })).not.toThrow();
  });
});

describe('transcription consistency', () => {
  it('math: 题型/模型/基本功 numbers are consecutive under each parent', () => {
    const nodes = math.nodes as unknown as CurriculumNode[];
    for (const p of nodes) {
      const kids = children(nodes, p.id);
      for (const prefix of ['t', 'm', 'b']) {
        const nums = kids.map((k) => k.id.split('.').pop()!).filter((k) => k.startsWith(prefix) && /^\w\d\d$/.test(k)).map((k) => Number(k.slice(1)));
        expect(nums, `${p.id} ${p.name}`).toEqual(nums.map((_, i) => i + 1));
      }
    }
    expect(children(nodes, 'ma.core').length).toBe(15);
    expect(children(nodes, 'ma.adv').length).toBe(16);
  });
  it('biology: lesson code matches chapter/section and is consecutive', () => {
    const nodes = biology.nodes as unknown as CurriculumNode[];
    const chapters = children(nodes, 'bi.course');
    expect(chapters.length).toBe(16);
    chapters.forEach((c, ci) => {
      expect(c.meta?.textbook).toBeTruthy();
      children(nodes, c.id).forEach((s, si) => {
        children(nodes, s.id).forEach((l, li) => {
          expect(l.meta?.code, l.name).toBe(`1.${ci + 1}.${si + 1}.${li + 1}`);
        });
      });
    });
    const pages = nodes.filter((n) => n.kind === 'lesson').map((n) => n.meta!.page as number);
    expect(pages).toEqual([...pages].sort((a, b) => a - b));
  });
  it('chemistry: dates within each term are ordered and lesson numbers consecutive per series', () => {
    const nodes = chemistry.nodes as unknown as CurriculumNode[];
    for (const term of children(nodes, 'ch.lz')) {
      const ls = children(nodes, term.id);
      const dates = ls.map((l) => String(l.meta!.date));
      expect(dates, term.name).toEqual([...dates].sort());
      const series = new Map<string, number[]>();
      for (const l of ls) {
        const s = l.id.split('.').pop()!.split('-')[0];
        if (!series.has(s)) series.set(s, []);
        series.get(s)!.push(Number(l.meta!.lesson));
      }
      for (const [s, nums] of series) expect(nums, `${term.name} ${s}`).toEqual(nums.map((_, i) => nums[0] + i));
    }
    expect(nodes.filter((n) => n.kind === 'lesson').length).toBe(75);
  });
  it('physics: every lesson has a level (基础/重点/难点) or a series tag', () => {
    const nodes = physics.nodes as unknown as CurriculumNode[];
    const lessons = nodes.filter((n) => n.kind === 'lesson');
    expect(lessons.length).toBe(316);
    expect(children(nodes, 'ph.wy').length).toBe(23);
    for (const l of lessons) expect(['基础', '重点', '难点'].includes(String(l.meta?.level)) || !!l.meta?.tag || l.parentId === 'ph.wy.dim-geo' || l.parentId === 'ph.wy.seq' || l.parentId === 'ph.wy.geo', l.name).toBe(true);
  });
  it('all configured outlines exist', () => {
    expect(Object.keys(OUTLINES).sort()).toEqual(['biology', 'chemistry', 'chinese', 'english', 'math', 'physics']);
  });
});
