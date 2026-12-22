import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { db } from '../src/lib/db';
import { saveClip } from '../src/lib/clip';
import { mistakeNoteClip, plainMath, stemTitle } from '../src/lib/clipBuilders';
import { mistakeMaterial, mistakeNoteCandidates } from '../src/lib/notes';
import type { Mistake, Note } from '../src/lib/types';

const mk = (p: Partial<Mistake>): Mistake =>
  ({ id: 'm', subject: '数学', createdAt: 1, updatedAt: 1, stem: { markdown: '已知数列 $a_n$ 满足 $a_1=1$，求通项公式。' }, nodeIds: [], reviews: [], images: { photos: [], figures: [] }, ...p }) as unknown as Mistake;
const noteMd = '错位相减：**乘公比**再相减\n\n![手写](img:i1)\n\n最后别忘了除以 $1-q$';

describe('错题笔记 → Note', () => {
  it('📌 错题笔记：标题是题目开头，图片 id 带上', () => {
    const c = mistakeNoteClip(mk({ note: { markdown: noteMd, images: ['i1'], updatedAt: 1 } }))!;
    expect(c.title).toBe('错题笔记：已知数列 a_n 满足 a_1=1，求通项公式。');
    expect(c.imageIds).toEqual(['i1']);
    expect(c.source?.href).toBe('#/m/m');
    expect(mistakeNoteClip(mk({}))).toBeNull();
    expect(stemTitle(mk({ stem: { markdown: '![](img:x)' } }))).toBe('（图片题）');
    expect(plainMath('a_n=\\frac{1}{n(n+1)}, \\{n\\cdot 2^n\\}, \\dfrac{\\pi}{2}, \\ce{H2SO4}')).toBe('a_n=1/(n(n+1)), {n· 2^n}, π/2, H2SO4');
  });
  it('AI 起草 Note 的素材里有自己写的笔记（图换成「（图）」）', () => {
    const t = mistakeMaterial([mk({ note: { markdown: noteMd, images: ['i1'], updatedAt: 1 } })]);
    expect(t).toContain('我的笔记：错位相减：**乘公比**再相减 （图） 最后别忘了除以 $1-q$');
  });
  it('导入候选：用它起草的 > 同一知识点 > 标题词；导入过的排最后', () => {
    const withNote = (p: Partial<Mistake>) => mk({ note: { markdown: 'x', images: [], updatedAt: 1 }, ...p });
    const all = [
      withNote({ id: 'a', nodeIds: ['m.x.y.z'] }),
      withNote({ id: 'b', stem: { markdown: '等比数列求和' } }),
      withNote({ id: 'c', stem: { markdown: '三角函数' }, createdAt: 9 }),
      withNote({ id: 'd' }),
      mk({ id: 'e' }), // 没写笔记
      withNote({ id: 'f', subject: '物理' }),
    ];
    const note = { subject: '数学', title: '数列求和', nodeId: 'm.x.y.z', fromMistakes: ['d'], markdown: '…[📎 数学错题](#/m/c)' } as Note;
    const r = mistakeNoteCandidates(all, note);
    expect(r.map((x) => [x.m.id, x.score, x.imported])).toEqual([
      ['d', 5, false],
      ['a', 4, false], // 同一知识点 3 + 题目里有「数列」1
      ['b', 1, false],
      ['c', 0, true],
    ]);
  });
  it('存进 Note：笔记里的图复制一份，位置不变，不在最后再贴一遍', async () => {
    await db.images.put({ id: 'i1', mistakeId: 'm', blob: new Blob(['x']), createdAt: 1 });
    await db.notes.put({ id: 'n', subject: '数学', category: '按章', title: '数列', markdown: '# 数列\n', status: '已修改', createdAt: 1, updatedAt: 1 });
    const c = mistakeNoteClip(mk({ note: { markdown: noteMd, images: ['i1'], updatedAt: 1 } }))!;
    const n = await saveClip('n', c.markdown, { title: c.title, source: c.source, imageIds: c.imageIds });
    const ids = [...n.markdown.matchAll(/img:([\w-]+)/g)].map((x) => x[1]);
    expect(ids.length).toBe(1);
    expect(ids[0]).not.toBe('i1');
    expect(n.markdown).toMatch(/再相减\n\n!\[手写\]\(img:[\w-]+\)\n\n最后别忘了/);
    expect(n.markdown).toContain('[📎 数学错题 · ');
    expect((await db.images.get(ids[0]))?.mistakeId).toBe('n');
    expect(n.images).toEqual(ids);
  });
});
