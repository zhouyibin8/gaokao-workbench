import { describe, expect, it } from 'vitest';
import { dueNotes, enrollNote, maskCount, noteHeadings, noteImages, plainText, rateNote, rectFrom, searchNotes } from '../src/lib/noteStudy';
import type { Note } from '../src/lib/types';

const DAY = 86400000;
const t0 = new Date(2026, 0, 10, 20).getTime();
const d0 = new Date(2026, 0, 10).getTime();
const note = (p: Partial<Note>): Note => ({ id: 'n', subject: '生物', category: '节', title: '渗透作用', markdown: '# 渗透作用\n\n![截图](img:a1)\n![截图](img:a2)', status: '已修改', createdAt: 0, updatedAt: 0, ...p });

describe('Note 间隔复习', () => {
  it('加入后明天第一次；记得 3、7、14…天；模糊不升档间隔减半；忘了回到明天', () => {
    const r = enrollNote(t0);
    expect(r.nextReviewAt).toBe(d0 + DAY);
    const a = rateNote(r, '记得', t0);
    expect([a.step, a.nextReviewAt - d0]).toEqual([1, 3 * DAY]);
    const b = rateNote({ ...a, step: 3 }, '模糊', t0);
    expect([b.step, b.nextReviewAt - d0]).toEqual([3, 7 * DAY]); // 第 3 档 14 天 → 7 天
    const c = rateNote({ ...a, step: 4 }, '忘了', t0);
    expect([c.step, c.nextReviewAt - d0, c.history.length]).toEqual([0, DAY, 2]);
    expect(rateNote({ ...a, step: 5 }, '记得', t0).nextReviewAt).toBe(new Date(2026, 0, 10 + 60).getTime()); // 60 个本地日，跨夏令时仍是零点
  });
  it('到期的按到期时间排；没加入复习的不算', () => {
    const ns = [note({ id: 'x', review: { step: 0, nextReviewAt: 5, history: [] } }), note({ id: 'y', review: { step: 0, nextReviewAt: 2, history: [] } }), note({ id: 'z' }), note({ id: 'w', review: { step: 0, nextReviewAt: 99, history: [] } })];
    expect(dueNotes(ns, 10).map((n) => n.id)).toEqual(['y', 'x']);
  });
});

describe('截图 Note', () => {
  it('图片、标题、纯文字', () => {
    const md = '# 标题\n\n## 一、渗透\n![](img:a1)\n### 条件\n- **半透膜**\n![x](img:a1)';
    expect(noteImages(md)).toEqual(['a1', 'a1']);
    expect(noteHeadings(md)).toEqual(['一、渗透', '条件']);
    expect(plainText(md)).toBe('一、渗透 条件 半透膜');
    expect(plainText('# 只有标题\n\n![](img:a1)')).toBe('');
  });
  it('遮挡框：拉框换算成比例，太小的不算；删掉的图不计数', () => {
    expect(rectFrom([0.5, 0.4], [0.2, 0.3])).toEqual([0.2, 0.3, 0.3, 0.10000000000000003]);
    expect(rectFrom([0.5, 0.5], [0.505, 0.505])).toBeNull();
    expect(rectFrom([-0.1, 0.9], [0.1, 1.3])).toEqual([0, 0.9, 0.1, 0.09999999999999998]);
    expect(maskCount(note({ masks: { a1: [[0, 0, 0.1, 0.1]], gone: [[0, 0, 0.1, 0.1]] } }))).toBe(1);
  });
  it('搜索：标题、文字、截图识别的字都能搜，几个词都要有', () => {
    const ns = [note({ id: 'a', imageText: { a1: '水分子从低浓度一侧向高浓度一侧扩散' } }), note({ id: 'b', title: '光合作用', markdown: '# 光合作用\n\n光反应在类囊体薄膜' })];
    expect(searchNotes(ns, '高浓度').map((h) => [h.note.id, h.inImage])).toEqual([['a', true]]);
    expect(searchNotes(ns, '类囊体')[0].snippet).toContain('类囊体');
    expect(searchNotes(ns, '光合 类囊体').map((h) => h.note.id)).toEqual(['b']);
    expect(searchNotes(ns, '光合 渗透')).toEqual([]);
    expect(searchNotes(ns, '渗透作用').map((h) => h.note.id)).toEqual(['a']);
  });
});

import { applyTidy, dropTitle, highlightTexts, origImages, placeFigures, tidyNoteMd } from '../src/lib/noteTidy';
import { noteImageIds } from '../src/ui/MistakeNote';

describe('截图整理成文字', () => {
  it('# 降成 ##、去掉代码块、多余空行', () => {
    expect(tidyNoteMd('```markdown\n# 渗透\n\n\n\n- a  \n```')).toBe('## 渗透\n\n- a');
  });
  it('[图N] 换成裁出来的图，没写到的图接在最后', () => {
    const out = placeFigures('## A\n文字[图1]后面\n\n[图 3]', [
      { id: 'f1', caption: '图：受力' },
      { id: 'f2', caption: '' },
    ]);
    expect(out).toBe('## A\n文字\n\n![图：受力](img:f1)\n\n后面\n\n[图 3]\n\n![图2](img:f2)');
  });
  it('换成文字：截图的位置放文字 + 原截图链接；放下面：截图保留', () => {
    const md = '# 渗透作用\n\n![截图](img:a1)\n![截图](img:a2)\n';
    const r = applyTidy(md, 'a1', '## 条件\n- 半透膜', 'replace');
    expect(r).toBe('# 渗透作用\n\n## 条件\n- 半透膜\n\n[📷 原截图](#orig:a1)\n\n![截图](img:a2)\n');
    expect(origImages(r)).toEqual(['a1']);
    expect(noteImageIds(r).sort()).toEqual(['a1', 'a2']); // 原截图不会被当成没用的图清掉
    expect(applyTidy(md, 'a2', 'x', 'below')).toBe('# 渗透作用\n\n![截图](img:a1)\n\n![截图](img:a2)\n\nx\n');
    expect(applyTidy(md, 'nope', 'x', 'replace')).toBe(md);
  });
  it('第一行就是 Note 标题的去掉', () => {
    expect(dropTitle('## 渗透作用\n\n## 条件', '渗透作用')).toBe('## 条件');
    expect(dropTitle('## **渗透作用**：\n- a', '渗透作用')).toBe('- a');
    expect(dropTitle('## 条件\n- a', '渗透作用')).toBe('## 条件\n- a');
  });
  it('重点去重', () => {
    expect(highlightTexts('==浓度差== 和 ==原生质层==，又是==浓度差==')).toEqual(['浓度差', '原生质层']);
  });
});
