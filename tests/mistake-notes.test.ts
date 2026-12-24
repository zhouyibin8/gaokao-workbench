import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/lib/db';
import { saveClip } from '../src/lib/clip';
import { plainMath, stemTitle } from '../src/lib/clipBuilders';
import { mistakeMaterial } from '../src/lib/notes';
import { deleteMistake, pruneImages } from '../src/lib/mistakes';
import { ensureMistakeNote, kbEntries, kbGroups, liveNotes, migrateMistakeNotes, mistakeNoteId, mistakeTitle, previewText } from '../src/lib/kb';
import type { Mistake, Note } from '../src/lib/types';

const mk = (p: Partial<Mistake>): Mistake =>
  ({ id: 'm', subject: '数学', createdAt: 1, updatedAt: 1, stem: { markdown: '已知数列 $a_n$ 满足 $a_1=1$，求通项公式。' }, nodeIds: [], reviews: [], images: { photos: [], figures: [] }, ...p }) as unknown as Mistake;
const own = (p: Partial<Note>): Note => ({ id: 'own', subject: '数学', category: '方法与模型', title: '数列求和方法', markdown: '# 数列求和方法\n', status: '已修改', createdAt: 5, updatedAt: 5, ...p });
const noteMd = '错位相减：**乘公比**再相减\n\n![手写](img:i1)\n\n最后别忘了除以 $1-q$';

beforeEach(async () => {
  await Promise.all([db.mistakes.clear(), db.notes.clear(), db.images.clear()]);
});

describe('错题 Note：标题与核心句分离、知识点跟着错题', () => {
  it('无章节时用题目开头（公式换成能读的）', () => {
    expect(mistakeTitle(mk({ core: { text: ' 错位相减最后一项别漏 ', status: '已确认' } as Mistake['core'] }))).toBe('已知数列 a_n 满足 a_1=1，求通项公式。');
    expect(mistakeTitle(mk({}))).toBe('已知数列 a_n 满足 a_1=1，求通项公式。');
    expect(stemTitle(mk({ stem: { markdown: '![](img:x)' } }))).toBe('（图片题）');
    expect(plainMath('a_n=\\frac{1}{n(n+1)}, \\{n\\cdot 2^n\\}, \\dfrac{\\pi}{2}, \\ce{H2SO4}')).toBe('a_n=1/(n(n+1)), {n· 2^n}, π/2, H2SO4');
  });

  it('旧数据搬家：错题里的笔记 → mn_ Note，图片归属改过去，错题里的 note 去掉；再跑一次不重复', async () => {
    await db.images.put({ id: 'i1', mistakeId: 'm', blob: new Blob(['x']), createdAt: 1 });
    await db.mistakes.put(mk({ core: { text: '乘公比再相减', status: '已确认' } as Mistake['core'], note: { markdown: noteMd, images: ['i1'], updatedAt: 7 } }));
    expect(await migrateMistakeNotes()).toBe(1);
    const n = (await db.notes.get(mistakeNoteId('m')))!;
    expect(n).toMatchObject({ mistakeId: 'm', markdown: noteMd, images: ['i1'], title: '已知数列 a_n 满足 a_1=1，求通项公式。', category: '错题', updatedAt: 7 });
    expect((await db.images.get('i1'))!.mistakeId).toBe('mn_m');
    expect((await db.mistakes.get('m'))!.note).toBeUndefined();
    // 清理错题图片时不会把搬走的图删掉
    await pruneImages((await db.mistakes.get('m'))!);
    expect(await db.images.get('i1')).toBeTruthy();
    expect(await migrateMistakeNotes()).toBe(0);
  });

  it('恢复旧同步文件：已有 Note 时不覆盖，内容不同就接在后面', async () => {
    await db.notes.put({ ...own({}), id: 'mn_m', mistakeId: 'm', category: '错题', markdown: '新写的' });
    await db.mistakes.put(mk({ note: { markdown: '旧的笔记', images: [], updatedAt: 1 } }));
    await migrateMistakeNotes();
    expect((await db.notes.get('mn_m'))!.markdown).toBe('新写的\n\n旧的笔记');
    await db.mistakes.put(mk({ note: { markdown: '旧的笔记', images: [], updatedAt: 1 } }));
    await migrateMistakeNotes();
    expect((await db.notes.get('mn_m'))!.markdown).toBe('新写的\n\n旧的笔记');
  });

  it('ensureMistakeNote：没有就建空的，有了就返回原来的', async () => {
    const m = mk({ core: { text: '一句话', status: '待确认' } as Mistake['core'] });
    const a = await ensureMistakeNote(m);
    await db.notes.update(a.id, { markdown: 'x' });
    expect((await ensureMistakeNote(m)).markdown).toBe('x');
    expect(await db.notes.count()).toBe(1);
  });

  it('彻底删除错题：它的 Note 和 Note 里的图一起删', async () => {
    await db.mistakes.put(mk({}));
    await db.notes.put({ ...own({}), id: 'mn_m', mistakeId: 'm' });
    await db.images.put({ id: 'i2', mistakeId: 'mn_m', blob: new Blob(['x']), createdAt: 1 });
    await deleteMistake('m');
    expect(await db.notes.get('mn_m')).toBeUndefined();
    expect(await db.images.get('i2')).toBeUndefined();
  });
});

describe('知识库列表', () => {
  const core = (text: string) => ({ text, status: '已确认' }) as Mistake['core'];
  const ms = [
    mk({ id: 'a', nodeIds: ['ma.adv.seq.t05'], core: core('错位相减'), createdAt: 2 }),
    mk({ id: 'b', nodeIds: ['ma.adv.seq.t05'], core: core('裂项相消'), createdAt: 1 }),
    mk({ id: 'c', nodeIds: ['ma.core.func.t01'], createdAt: 3 }), // 没一句话、有笔记
    mk({ id: 'd', nodeIds: ['ma.core.func.t01'], createdAt: 4 }), // 什么都没写：不出现
    mk({ id: 'e', core: core('删掉的'), deletedAt: 9 }),
    mk({ id: 'f', subject: '物理', core: core('别的科') }),
    mk({ id: 'g', core: core('小卡片'), microOf: 'a' }),
  ];
  const notes = [
    { ...own({ id: 'mn_c', mistakeId: 'c', category: '错题', markdown: '函数笔记' }) },
    { ...own({ id: 'mn_e', mistakeId: 'e', category: '错题', markdown: 'x', review: { step: 0, nextReviewAt: 0, history: [] } }) },
    own({ nodeId: 'ma.adv.seq.t05' }),
    own({ id: 'w', category: '随手摘', title: '随手摘', nodeId: undefined }),
  ];
  it('条目：有一句话或笔记的错题 + 自己的 Note；删了的、小卡片、别的科不算；没写笔记的是虚拟的', () => {
    const es = kbEntries(notes, ms, '数学');
    expect(es.map((e) => [e.note.id, e.virtual, e.note.title]).sort()).toEqual([
      ['mn_a', true, '创新拔高册 › 题型五：特征根'],
      ['mn_b', true, '创新拔高册 › 题型五：特征根'],
      ['mn_c', false, '数列求和方法'],
      ['own', false, '数列求和方法'],
      ['w', false, '随手摘'],
    ]);
    expect(es.find((e) => e.note.id === 'mn_a')!.note.nodeId).toBe('ma.adv.seq.t05');
  });
  it('分组：按知识结构的专题，组里自己的归纳在前、错题按录入先后编号；没挂知识点的按分类放最后', () => {
    const gs = kbGroups(kbEntries(notes, ms, '数学'), '数学');
    const seq = gs.find((g) => g.items.some((x) => x.e.note.id === 'mn_a'))!;
    expect(seq.items.map((x) => x.e.note.id)).toEqual(['own', 'mn_b', 'mn_a']);
    expect(seq.items[1].detail).toMatch(/›|题型/);
    expect(gs.at(-1)!.title).toBe('随手摘');
    // 专题顺序跟知识结构走：函数在数列前面
    expect(gs.findIndex((g) => g.items.some((x) => x.e.note.id === 'mn_c'))).toBeLessThan(gs.indexOf(seq));
  });
  it('复习、首页计数：错题在回收站里的 Note 不算', () => {
    expect(liveNotes(notes, ms).map((n) => n.id)).not.toContain('mn_e');
    expect(liveNotes(notes, ms).map((n) => n.id)).toContain('w');
  });
  it('AI 起草的素材里有自己写的笔记（图换成「（图）」）', () => {
    const t = mistakeMaterial([mk({})], new Map([['m', noteMd]]));
    expect(t).toContain('我的笔记：错位相减：**乘公比**再相减 （图） 最后别忘了除以 $1-q$');
  });
});

describe('列表预览', () => {
  it('一行预览：去掉图片、原截图、出处、Markdown 符号，公式能读', () => {
    const md = '# 标题\n\n## 步骤\n1. Step 1 找到变量\n2. 作商 $\\frac{C_m^r}{C_{m-1}^r}$ 和 1 比\n\n![图：树状图](img:a)\n\n[📷 原截图](#orig:b)\n\n| ==A== | **B** |\n|---|---|\n| 1 | 2 |\n\n[📎 数学错题 · 12-20](#/m/x)';
    expect(previewText(md)).toBe('步骤 Step 1 找到变量 作商 (C_m^r)/(C_(m-1)^r) 和 1 比 A B 1 2');
    expect(plainMath('\\binom{n}{k}p^k')).toBe('C(n,k)p^k');
  });
});

describe('摘录', () => {
  it('存进 Note：正文里引用的图复制一份，位置不变，不在最后再贴一遍', async () => {
    await db.images.put({ id: 'i1', mistakeId: 'm', blob: new Blob(['x']), createdAt: 1 });
    await db.notes.put(own({ id: 'n' }));
    const n = await saveClip('n', noteMd, { title: '笔记', source: { label: '数学错题', href: '#/m/m' }, imageIds: ['i1'] });
    const ids = [...n.markdown.matchAll(/img:([\w-]+)/g)].map((x) => x[1]);
    expect(ids.length).toBe(1);
    expect(ids[0]).not.toBe('i1');
    expect(n.markdown).toMatch(/再相减\n\n!\[手写\]\(img:[\w-]+\)\n\n最后别忘了/);
    expect((await db.images.get(ids[0]))?.mistakeId).toBe('n');
  });
});
