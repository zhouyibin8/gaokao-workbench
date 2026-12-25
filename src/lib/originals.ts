import { queuePhotoSync } from './photoSyncState';
import { detachEssayImage, detachMistakeImage, detachNoteImage, IMAGE_DETACHMENTS_KEY, mistakeImageRoles, noteUsesImage, type Detachment } from './imageLinks';
import { getNoteVariants, NOTE_VARIANTS_KEY } from './noteVariants';
import type { Mistake } from './types';
import { db } from './db';
import { isParentDevice } from './device';
import { origLink } from './noteTidy';
import { exportBackup, LAST_BACKUP_KEY } from './backup';

export const CAPTURE_TOMBSTONES = 'capture-tombstones';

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
async function references() {
  const records = await Promise.all(tables().slice(1).map(table =>
    table === db.kv ? db.kv.filter(row => row.key !== 'imageSync' && row.key !== CAPTURE_TOMBSTONES && row.key !== IMAGE_DETACHMENTS_KEY).toArray() : table.toArray(),
  ));
  return records.flat().map(row => JSON.stringify(row));
}
async function recordDeletedImages(ids: string[]) {
  if (!ids.length) return;
  const existing = (await db.kv.get(CAPTURE_TOMBSTONES))?.value as string[] | undefined;
  await db.kv.put({ key: CAPTURE_TOMBSTONES, value: [...new Set([...(existing || []), ...ids])] });
  await queuePhotoSync();
}
async function scan() {
  const out: Candidate[] = [];
  const ms = await db.mistakes.toArray(),
    ns = await db.notes.toArray();
  const refs = await references();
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
    if (m.deletedAt || !completeEntryImages(m)) continue;
    // Older sheet entries retained their question crop as a photo even after full transcription.
    // Only offer unambiguous choice-question captures without a saved-original preference.
    if (historicalSheetPhoto(m)) {
      const kept = [...m.images.figures, m.images.mine, m.images.key].filter((id): id is string => !!id);
      if ((await db.images.bulkGet(kept)).every(Boolean))
        await add(m.images.photos[0], m.id, m.subject + ' · ' + m.stem.markdown.slice(0, 40), 'question', 1);
    }
    if (!m.images.stem || !(await db.images.get(m.images.stem))) continue;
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
        if (freshId) {
          const needed = [m.images.stem, ...m.images.photos, ...m.images.figures, m.images.mine, m.images.key]
            .filter((id): id is string => !!id);
          if (!completeEntryImages(m) || (await db.images.bulkGet(needed)).some(image => !image))
            throw Error('识别或图像资料不完整，已保留原图');
        }
        const photos = historicalSheetPhoto(m) && m.images.photos[0] === id ? [] : m.images.photos;
        const originals = m.images.originals?.map((v, i) => (v === id ? m.images.photos[i] : v));
        await db.mistakes.update(owner, { images: { ...m.images, photos, originals }, updatedAt: Date.now() });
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
      await recordDeletedImages([id]);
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

/** Only successful, complete transcription can authorize automatic cleanup. */
export function completeEntryImages(m: Pick<Mistake, 'stem' | 'images' | 'myAnswerText' | 'answerKey'>) {
  const uncertain = /【\s*[?？]|\[\s*[?？]\s*\]|\(看不清\)|（看不清）|\uFFFD/;
  const { markdown, options } = m.stem;
  if (!markdown.trim() || (options || []).some(option => !option.trim())) return false;
  if ([markdown, ...(options || []), m.myAnswerText || '', m.answerKey.markdown || ''].some(value => uncertain.test(value))) return false;
  const text = [markdown, ...(options || [])].join('\n');
  if ([...text.matchAll(/\[图\s*(\d+)\]/g)].some(match => !m.images.figures[Number(match[1]) - 1])) return false;
  return !!m.images.figures.length || !/如图|见图|下图|右图|左图|上图|下表|如表|见表|图中|表中/.test(text);
}

/** This is only called after the newly entered question and its Note commit. */
export async function releaseNewEntryOriginals(saved: Mistake): Promise<void> {
  if (!completeEntryImages(saved)) return;
  const current = await db.mistakes.get(saved.id);
  if (!current || JSON.stringify(current.images) !== JSON.stringify(saved.images) || !completeEntryImages(current)) return;
  const required = [current.images.stem, ...current.images.photos, ...current.images.figures, current.images.mine, current.images.key]
    .filter((id): id is string => !!id);
  if ((await db.images.bulkGet(required)).some(image => !image)) return;
  const fresh = (await candidates()).filter(item => item.kind === 'question' && item.owner === saved.id);
  if (fresh.length) await release(fresh, saved.id);
}

/** Remove only capture blobs that the saved record and all other local records no longer reference. */
export async function removeUnusedEntryCaptures(owner: string, ids: string[]) {
  if (!ids.length || isParentDevice()) return;
  await db.transaction('rw', tables(), async () => {
    if (!await db.mistakes.get(owner) && !await db.essays.get(owner)) return;
    const records = await references();
    const removed: string[] = [];
    for (const id of new Set(ids)) {
      if (records.some(record => record.includes(id))) continue;
      if ((await db.images.get(id))?.mistakeId === owner) {
        await db.images.delete(id);
        removed.push(id);
      }
    }
    await recordDeletedImages(removed);
  });
}

function historicalSheetPhoto(m: Mistake) {
  return m.id.startsWith('sheet-') && m.source.note?.startsWith('整页批改 第 ') &&
    !m.keepOriginalCapture && !m.images.originals?.length && !m.images.stem &&
    m.images.photos.length === 1 && m.images.photos[0].startsWith(m.id + '-') &&
    (m.stem.options?.length || 0) >= 2 && !!m.myChoice?.length;
}

export async function variantWorkImages() {
  const mistakes = await db.mistakes.toArray();
  const legacy = mistakes.flatMap(m => m.deletedAt ? [] : m.variants.flatMap(v => !v.pid ? [] : (v.work || []).map(id =>
    ({ id, pid: v.pid!, owner: m.id, title: v.stem, ready: !!v.doneAt }))));
  const combined = (await getNoteVariants()).flatMap(v =>
    [...(v.work || []), ...(v.submission?.work ? [v.submission.work] : [])].map(id =>
      ({ id, pid: v.pid, owner: 'source-practice-' + v.pid, title: v.stem, ready: !!v.doneAt && id !== v.submission?.work })));
  return [...legacy, ...combined];
}

export async function removeVariantWorkImage(id: string) {
  if (isParentDevice()) throw Error('请在学生设备管理图片');
  await db.transaction('rw', tables(), async () => {
    const links = (await variantWorkImages()).filter(row => row.id === id);
    const link = links[0];
    const image = await db.images.get(id);
    if (!link?.ready || links.length !== 1 || !image || image.mistakeId !== link.owner) throw Error('原作答未完成、所有权不明或另有引用');
    if (Number((await db.kv.get(LAST_BACKUP_KEY))?.value || 0) < image.createdAt) throw Error('请先备份');
    const m = await db.mistakes.get(link.owner);
    if (m) await db.mistakes.update(m.id, {
      variants: m.variants.map(v => v.pid === link.pid ? { ...v, work: v.work?.filter(key => key !== id) } : v),
      updatedAt: Date.now(),
    });
    else await db.kv.put({ key: NOTE_VARIANTS_KEY, value: (await getNoteVariants()).map(v =>
      v.pid === link.pid ? { ...v, work: v.work?.filter(key => key !== id) } : v) });
    if ((await references()).some(record => record.includes(id))) throw Error('这张图仍用于其他记录，未删除');
    await db.images.delete(id);
    await recordDeletedImages([id]);
  });
}

/** Compare exact references before offering a destructive action. Rechecked in the write transaction. */
export async function workImagesWithOtherReferences(links: Awaited<ReturnType<typeof variantWorkImages>>) {
  const records = await references();
  return links.filter(link => {
    let occurrences = 0;
    for (const record of records) occurrences += record.split(JSON.stringify(link.id)).length - 1;
    return occurrences !== 1;
  }).map(link => link.id);
}

export type ImageUse = {
  title: string;
  label: string;
  href?: string;
  detachment?: Detachment;
};

export async function inspectImageUsage(id: string): Promise<ImageUse[]> {
  const [mistakes, notes, works, combinations, essays, prompts] = await Promise.all([
    db.mistakes.toArray(), db.notes.toArray(), variantWorkImages(), getNoteVariants(), db.essays.toArray(), db.essayPrompts.toArray(),
  ]);
  const uses: ImageUse[] = [];
  for (const m of mistakes) {
    const title = (m.deletedAt ? '回收站 · ' : '') + m.subject + ' · ' + (m.stem.markdown.slice(0, 55) || '未转写的错题');
    const href = m.deletedAt ? '#/trash' : '#/m/' + m.id;
    const roles = mistakeImageRoles(m).filter(row => row.id === id);
    const remaining = roles.length ? detachMistakeImage(m, id) : m;
    if (roles.length) uses.push({
      title, href, label: [...new Set(roles.map(row => row.label))].join('、'),
      detachment: { id, record: m.id, kind: 'mistake' },
    });
    if (JSON.stringify(remaining).includes(JSON.stringify(id)) &&
        !m.variants.some(v => v.work?.includes(id) || v.figures?.includes(id))) uses.push({ title, href, label: '其他作答或学习记录 · 请从对应记录处理' });
    for (const v of m.variants.filter(v => v.figures?.includes(id)))
      uses.push({ title: v.stem.slice(0, 50), label: '家长下发的变式配图', href: '#/variants' });
  }
  for (const note of notes.filter(n => noteUsesImage(n, id))) uses.push({
    title: note.title, label: 'Notes 图片或原截图', href: '#/note/' + note.id,
    detachment: { id, record: note.id, kind: 'note' },
  });
  for (const essay of essays) for (const draft of essay.drafts.filter(d => d.images.includes(id))) uses.push({
    title: draft.title || prompts.find(prompt => prompt.id === essay.promptId)?.title || '作文',
    label: '第 ' + draft.version + ' 稿的原稿照片',
    href: '#/essay/' + essay.id + '?draft=' + draft.version,
    detachment: { id, kind: 'essay', record: essay.id, draftVersion: draft.version },
  });
  for (const prompt of prompts.filter(row => row.images?.includes(id)))
    uses.push({ title: prompt.title, label: '作文题目图片 · 从作文题目处理', href: '#/eprompt/' + prompt.id });
  for (const row of works.filter(v => v.id === id))
    uses.push({ title: row.title.slice(0, 50), label: row.ready ? '已交卷的变式作答照片' : '变式作答未完成', href: '#/variants' });
  for (const v of combinations.filter(v => v.figures?.includes(id)))
    uses.push({ title: v.stem.slice(0, 50), label: '家长下发的变式配图', href: '#/variants' });
  const [other, draft] = await Promise.all([
    Promise.all(tables().slice(4).filter(table => table !== db.essays && table !== db.essayPrompts).map(table => table.toArray())),
    db.kv.filter(row => row.key !== 'imageSync' && row.key !== CAPTURE_TOMBSTONES &&
      row.key !== IMAGE_DETACHMENTS_KEY && row.key !== NOTE_VARIANTS_KEY).toArray(),
  ]);
  if (other.flat().some(row => JSON.stringify(row).includes(JSON.stringify(id))) ||
      draft.some(row => JSON.stringify(row).includes(JSON.stringify(id))))
    uses.push({ title: '其他本机记录', label: '仍用于草稿、待同步内容或其他学习记录，请从对应功能处理' });
  return uses;
}

export async function detachAndRemoveImage(id: string, chosen: Detachment[], expected?: ImageUse[]) {
  if (isParentDevice()) throw Error('请在学生设备管理图片');
  return db.transaction('rw', tables(), async () => {
    const image = await db.images.get(id);
    if (!image) throw Error('图片已不存在，请刷新');
    if (image.mistakeId === '_parent' || image.mistakeId === '_remote') throw Error('这是家长下发或远端缓存的图片，请从来源记录处理');
    const backup = Number((await db.kv.get(LAST_BACKUP_KEY))?.value || 0);
    if (!backup || backup < image.createdAt) throw Error('请先导出备份');
    const uses = await inspectImageUsage(id);
    if (expected && JSON.stringify(expected) !== JSON.stringify(uses)) throw Error('引用已变化，请重新核对');
    if (!chosen.length && uses.length) throw Error('图片已有引用，请重新核对');
    for (const selection of chosen) {
      if (!uses.some(use => JSON.stringify(use.detachment) === JSON.stringify(selection))) throw Error('引用已变化，请重新核对');
      if (selection.kind === 'mistake') {
        const m = (await db.mistakes.get(selection.record))!;
        const next = detachMistakeImage(m, id);
        await db.mistakes.put({ ...next, updatedAt: Date.now() });
      } else if (selection.kind === 'essay') {
        const essay = (await db.essays.get(selection.record))!;
        await db.essays.put({ ...detachEssayImage(essay, selection.draftVersion, id), updatedAt: Date.now() });
      } else {
        const note = (await db.notes.get(selection.record))!;
        await db.notes.put({ ...detachNoteImage(note, id), updatedAt: Date.now() });
      }
    }
    await rememberDetachments(chosen);
    if ((await references()).some(record => record.includes(id))) {
      if (!chosen.length) throw Error('仍有未核实引用，图片未删除');
      return false;
    }
    await db.images.delete(id);
    await recordDeletedImages([id]);
    return true;
  });
}

/** Record attachment changes in the same transaction as the record write. */
export async function rememberDetachments(chosen: Detachment[]) {
  if (!chosen.length) return;
  const old = (await db.kv.get(IMAGE_DETACHMENTS_KEY))?.value as Detachment[] | undefined;
  const all = new Map([...(old || []), ...chosen].map(entry => [JSON.stringify(entry), entry]));
  await db.kv.put({ key: IMAGE_DETACHMENTS_KEY, value: [...all.values()] });
  await queuePhotoSync();
}

export async function downloadImageBackup() {
  const { blob, name } = await exportBackup();
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
}
