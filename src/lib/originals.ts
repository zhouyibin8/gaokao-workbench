import { db } from './db';
import { isParentDevice } from './device';
import { origLink } from './noteTidy';
import { exportBackup, LAST_BACKUP_KEY } from './backup';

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
          .map((t) => t===db.kv ? db.kv.filter(r=>r.key!=='imageSync').toArray() : t.toArray()),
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
export async function release(chosen: Candidate[], freshId?: string, expectedMarkdown?: string) {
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
        if (expectedMarkdown !== undefined && expectedMarkdown !== n.markdown) throw Error('笔记已变化，请重新打开');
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

export async function removeOriginal(owner: string, id: string, markdown: string) {
  const item = (await candidates()).find((x) => x.kind === 'note' && x.owner === owner && x.id === id);
  if (!item) throw Error('无法安全删除。请检查这张图是否还用于插图、遮挡、识别文字或其他记录，或图片归属无法核实。');
  if (Number((await db.kv.get(LAST_BACKUP_KEY))?.value || 0) < item.at) {
    if (!confirm('这张图尚未备份。先下载完整本地备份？')) return false;
    const { blob, name } = await exportBackup();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 30000);
  }
  if (!confirm('请确认已保存备份。删除这一张原截图和本篇对应链接？保留正文及其他图片，不清除 GitHub 图片或历史。')) return false;
  await release([item], undefined, markdown);
  return true;
}
