import { db } from './db';
import { isParentDevice } from './device';
import { origLink } from './noteTidy';
import { LAST_BACKUP_KEY } from './backup';

export type Candidate = { id: string; owner: string; label: string; bytes: number; at: number; kind: 'note' | 'question' };
const tables = () => [
  db.images,
  db.notes,
  db.mistakes,
  db.kv,
  db.inbox,
  db.essays,
  db.essayPrompts,
  db.reports,
  db.exams,
  db.vocab,
  db.dict,
];
async function scan() {
  const out: Candidate[] = [];
  const ms = await db.mistakes.toArray(),
    ns = await db.notes.toArray();
  const refs = [
    ...ms,
    ...ns,
    ...(
      await Promise.all(
        tables()
          .slice(3)
          .map((t) => t.toArray()),
      )
    ).flat(),
  ].map((r) => JSON.stringify(r));
  async function add(id: string, owner: string, label: string, kind: Candidate['kind'], expected: number) {
    const image = await db.images.get(id);
    if (!image || !id || image.mistakeId !== owner) return;
    let count = 0;
    for (const s of refs) {
      count += s.split(id).length - 1;
      if (count > expected) return;
    }
    if (count === expected) out.push({ id, owner, label, kind, bytes: image.blob.size, at: image.createdAt });
  }
  for (const m of ms) {
    if (m.deletedAt || !m.stem.markdown.trim() || !m.images.stem || !(await db.images.get(m.images.stem))) continue;
    for (const [i, id] of (m.images.originals || []).entries()) {
      const saved = m.images.photos[i];
      if (saved && saved !== id && (await db.images.get(saved)))
        await add(id, m.id, m.subject + ' · ' + m.stem.markdown.slice(0, 40), 'question', 1);
    }
  }
  for (const n of ns) {
    for (const id of n.images || []) {
      if (n.markdown.includes(origLink(id)) && !n.masks?.[id]?.length && !n.imageText?.[id]) await add(id, n.id, n.title, 'note', 2);
    }
  }
  return out;
}
export function candidates() {
  return db.transaction('r', tables(), scan);
}
export async function release(chosen: Candidate[], freshId?: string) {
  if (isParentDevice()) throw Error('请在学生设备管理图片');
  await db.transaction('rw', tables(), async () => {
    const backup = Number((await db.kv.get(LAST_BACKUP_KEY))?.value || 0);
    const safe = await scan();
    for (const item of chosen) {
      const { id, owner, kind } = item;
      if (!safe.some((x) => JSON.stringify(x) === JSON.stringify(item))) throw Error('图片或引用已变化，请重新预览');
      if (freshId ? freshId !== owner || kind !== 'question' : !backup || backup < item.at) throw Error('请先备份');
      if (kind === 'question') {
        const m = (await db.mistakes.get(owner))!;
        const originals = m.images.originals!.map((v, i) => (v === id ? m.images.photos[i] : v));
        await db.mistakes.update(owner, { images: { ...m.images, originals }, updatedAt: Date.now() });
      } else {
        const n = (await db.notes.get(owner))!;
        await db.notes.update(owner, {
          markdown: n.markdown.replace(origLink(id), ''),
          images: n.images!.filter((x) => x !== id),
          updatedAt: Date.now(),
        });
      }
      await db.images.delete(id);
    }
  });
}
