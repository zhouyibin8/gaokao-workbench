import 'fake-indexeddb/auto';
import { beforeEach, expect, it } from 'vitest';
import { db } from '../src/lib/db';
import { newMistake } from '../src/lib/mistakes';
import { kbEntries, mistakeNoteId } from '../src/lib/kb';
import { listedNotes, restoreSource, mergeNotes, mergedBody, undoMerge } from '../src/lib/mergeNotes';
import type { Note } from '../src/lib/types';
import { noteImageIds } from '../src/lib/noteImages';

const q = { ...newMistake('数学'), id: 'x', core: { status: '已确认' as const, text: '先判断独立性' }, nodeIds: ['lesson-x'] };
const a: Note = {
  id: 'a',
  subject: '数学',
  title: '选模型',
  nodeId: 'lesson-y',
  markdown: '==条件== ![](img:source1) [📷 原截图](#orig:source2)',
  images: ['source1', 'source2'],
  masks: { source1: [[0, 0, 0.5, 0.5]] },
  imageText: { source1: '图1' },
  review: { step: 2, nextReviewAt: 20, history: [] },
  createdAt: 1,
  updatedAt: 2,
  status: '已修改',
  category: '方法',
};
const b: Note = { ...a, id: 'b', title: '第二篇', markdown: '原文 B', images: [], masks: {}, imageText: {} };
beforeEach(async () => {
  await db.images.clear();
  await db.notes.clear();
  await db.mistakes.clear();
  await db.mistakes.put(q);
  await db.notes.bulkPut([a, b]);
  for (const id of a.images!) await db.images.add({ id, mistakeId: a.id, blob: new Blob([id]), createdAt: 1 });
});
it('previews and merges a virtual mistake and two notes with independent image ownership, then reverses', async () => {
  const entries = kbEntries([a, b], [q]);
  expect(mergedBody(entries)).toContain('先判断独立性');
  expect(await db.notes.count()).toBe(2);
  const n = await mergeNotes(entries, '概率模型');
  expect(n.review).toBeUndefined();
  expect(n.fromMistakes).toEqual(['x']);
  expect(n.markdown).toContain('#/m/x');
  expect(n.markdown).toContain('原文 B');
  expect(n.markdown).not.toContain('source1');
  expect(n.mergedFrom?.map((s) => s.nodeId)).toEqual(['lesson-x', 'lesson-y', 'lesson-y']);
  const ids = noteImageIds(n.markdown);
  expect(ids).toHaveLength(2);
  expect(n.masks![ids[0]]).toEqual(a.masks!.source1);
  expect(n.imageText![ids[0]]).toBe('图1');
  expect((await db.images.get(ids[1]))?.mistakeId).toBe(n.id);
  await undoMerge(n.id);
  expect(await db.notes.toArray()).toEqual([a, b]);
  expect(await db.mistakes.toArray()).toEqual([q]);
  expect(await db.images.count()).toBe(2);
});
it('rolls back a partial copy on missing images, stale drafts and refuses undo after edits', async () => {
  const entries = kbEntries([a, b], []);
  await db.images.delete('source2');
  await expect(mergeNotes(entries, '新篇')).rejects.toThrow('图片');
  expect(await db.images.count()).toBe(1);
  expect(await db.notes.count()).toBe(2);
  await db.images.add({ id: 'source2', mistakeId: 'a', blob: new Blob(['b']), createdAt: 1 });
  await db.notes.update('b', { updatedAt: 3 });
  await expect(mergeNotes(entries, '新篇')).rejects.toThrow('变更');
  expect(await db.images.count()).toBe(2);
  const n = await mergeNotes(kbEntries(await db.notes.toArray(), []), '新篇');
  await db.notes.update(n.id, { updatedAt: n.createdAt + 1, markdown: '保留修改' });
  await expect(undoMerge(n.id)).rejects.toThrow('修改');
  expect((await db.notes.get(n.id))?.markdown).toBe('保留修改');
});
it('archives merged sources only for new merges and restores one without touching learning records', async () => {
  const n = await mergeNotes(kbEntries([a, b], []), '汇总');
  const ids = async (archive = false) => {
    const ns = await db.notes.toArray();
    return listedNotes(kbEntries(ns, [q]), ns, archive).map((e) => e.note.id);
  };
  expect(await ids()).toEqual([n.id]);
  expect(await ids(true)).toEqual(['a', 'b']);
  await restoreSource('a');
  expect(await ids(true)).toEqual(['b']);
  expect(await db.notes.get('a')).toEqual(a);
  expect(await db.mistakes.get(q.id)).toEqual(q);
  await db.notes.update(n.id, { archivedSources: undefined });
  expect(await ids()).toHaveLength(3);
});
it('filters virtual and empty mistake notes but keeps excerpts and images', () => {
  const check = (ns: Note[]) => listedNotes(kbEntries(ns, [q]), ns, false).length;
  const empty = { ...b, id: mistakeNoteId(q.id), mistakeId: q.id, markdown: '  ' };
  expect(check([])).toBe(0);
  expect(check([empty])).toBe(0);
  expect(check([{ ...empty, images: ['photo'] }])).toBe(1);
  expect(check([{ ...empty, markdown: '## 摘录\n独立性' }])).toBe(1);
});
