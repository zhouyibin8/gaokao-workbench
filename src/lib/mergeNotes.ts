import { db } from './db';
import { uid } from './mistakes';
import { placeOf, type KbEntry } from './kb';
import { noteImageIds } from './noteImages';
import type { Note } from './types';

export function mergedBody(entries: KbEntry[]) {
  return entries
    .map(({ note: n, m, virtual }) => {
      const path = placeOf(n.subject, n.nodeId);
      const href = virtual && m ? '#/m/' + m.id : '#/note/' + n.id;
      return [
        '## ' + n.title,
        '[来源](' + href + ') · ' + [path.title, path.detail].filter(Boolean).join(' › '),
        m?.core?.text && '**核心一句话** ' + m.core.text,
        m?.core?.sketch && '![核心图](img:' + m.core.sketch + ')',
        n.markdown,
      ]
        .filter(Boolean)
        .join('\n\n');
    })
    .join('\n\n---\n\n');
}

// A new Note owns its image copies. Neither source notes nor learning histories are written.
export async function mergeNotes(entries: KbEntry[], title: string) {
  if (
    !title.trim() ||
    entries.length < 2 ||
    new Set(entries.map((e) => e.note.id)).size !== entries.length ||
    new Set(entries.map((e) => e.note.subject)).size !== 1
  )
    throw Error('请选择同科至少两篇不同的笔记并填写标题');
  return db.transaction('rw', db.notes, db.images, db.mistakes, async () => {
    const now = Date.now();
    const first = entries[0].note;
    const result: Note = {
      id: uid(),
      subject: first.subject,
      title: title.trim(),
      category: '合并笔记',
      status: '已修改',
      createdAt: now,
      updatedAt: now,
      nodeId: entries.every((e) => e.note.nodeId === first.nodeId) ? first.nodeId : undefined,
      fromMistakes: Array.from(
        new Set(entries.flatMap(({ note: n }) => [...(n.fromMistakes || []), ...(n.mistakeId ? [n.mistakeId] : [])])),
      ),
      sources: entries.flatMap((e) => e.note.sources || []),
      archivedSources: entries.filter((e) => !e.virtual).map((e) => e.note.id),
      mergedFrom: entries.map(({ note: n, virtual }) => ({ id: n.id, nodeId: n.nodeId, mistakeId: n.mistakeId, virtual })),
      images: [],
      imageText: {},
      masks: {},
      markdown: '',
    };
    const blocks: string[] = [];
    for (const e of entries) {
      const n = e.note;
      const live = await db.notes.get(n.id);
      const m = e.m && (await db.mistakes.get(e.m.id));
      if (
        (e.virtual ? !!live : !live || live.updatedAt !== n.updatedAt || live.markdown !== n.markdown || live.title !== n.title) ||
        (e.m && (!m || m.deletedAt || m.updatedAt !== e.m.updatedAt))
      )
        throw Error('来源已变更，请重新预览');
      let block = mergedBody([e]);
      const copies = new Map<string, string>();
      for (const old of noteImageIds(block)) {
        const image = await db.images.get(old);
        if (!image) throw Error('来源图片未在本机找到，请恢复图片后再合并');
        const id = uid();
        copies.set(old, id);
        await db.images.add({ ...image, id, mistakeId: result.id, createdAt: now });
        result.images!.push(id);
        if (n.masks?.[old]) result.masks![id] = n.masks[old];
        if (n.imageText?.[old]) result.imageText![id] = n.imageText[old];
      }
      block = block.replace(/\]\((img:|#orig:)([\w-]+)\)/g, (all, scheme, id) =>
        copies.has(id) ? '](' + scheme + copies.get(id) + ')' : all,
      );
      blocks.push(block);
    }
    result.markdown = blocks.join('\n\n---\n\n');
    await db.notes.add(result);
    return result;
  });
}
export async function undoMerge(id: string) {
  await db.transaction('rw', db.notes, db.images, db.mistakes, async () => {
    const n = await db.notes.get(id);
    if (!n?.mergedFrom?.length || n.updatedAt !== n.createdAt || n.review) throw Error('合并篇已有修改或复习记录，已保留');
    for (const source of n.mergedFrom) {
      if (!source.virtual && !(await db.notes.get(source.id))) throw Error('来源笔记已删除，已保留合并篇');
      if (source.mistakeId) {
        const m = await db.mistakes.get(source.mistakeId);
        if (!m || m.deletedAt) throw Error('原题已删除，已保留合并篇');
      }
    }
    const refs = (await db.notes.toArray()).filter((other) => other.id !== id);
    if (refs.some((other) => other.mergedFrom?.some((r) => r.id === id) || other.markdown.includes('#/note/' + id)))
      throw Error('其他笔记仍在引用此篇');
    const used = new Set(refs.flatMap((other) => [...(other.images || []), ...noteImageIds(other.markdown)]));
    for (const img of n.images || []) {
      if (used.has(img)) throw Error('图片已被其他笔记使用');
      if ((await db.images.get(img))?.mistakeId === id) await db.images.delete(img);
    }
    await db.notes.delete(id);
  });
}

export function listedNotes(entries: KbEntry[], notes: Note[], archive: boolean) {
  const hidden = new Set(notes.flatMap((n) => n.archivedSources || []));
  return entries.filter(
    ({ note, virtual, m }) =>
      !virtual &&
      hidden.has(note.id) === archive &&
      (archive || !m || !!note.images?.length || !!note.scratchImages?.length || !!note.markdown.replace(/^#+\s*(待整理摘录|笔记)\s*$/gm, '').trim()),
  );
}

export async function restoreSource(id: string) {
  await db.transaction('rw', db.notes, async () => {
    const owners = await db.notes.filter((n) => !!n.archivedSources?.includes(id)).toArray();
    for (const n of owners)
      await db.notes.update(n.id, {
        archivedSources: n.archivedSources!.filter((x) => x !== id),
        updatedAt: Date.now(),
      });
  });
}
