/**
 * 快拍收件箱的后台处理：每张照片 = 一道题。
 * 1. 转写题目（视觉模型）；2. AI 预诊断（预选结果、题型、课次、难度、错因建议）。
 * 失败不影响照片，之后可以重试，也可以直接去整理（录题页里再生成）。
 */
import { db } from './db';
import { transcribeStem, diagnoseAtEntry } from './ai';
import { applyEntryDiagnosis, deliver, diagnosisImages } from './entryJobs';
import { explainError } from './llm';
import { getImageBlob, newMistake, putImage, uid } from './mistakes';
import { loadSettings } from './settings';
import type { InboxItem, MistakeSubject } from './types';

export async function addToInbox(subject: MistakeSubject, photos: Blob[], kind: InboxItem['m']['source']['kind'] = '作业'): Promise<string[]> {
  const ids: string[] = [];
  for (const b of photos) {
    const m = newMistake(subject);
    m.source = { ...m.source, kind };
    const pid = await putImage(m.id, b);
    m.images = { ...m.images, photos: [pid], originals: undefined };
    const item: InboxItem = { id: uid(), createdAt: Date.now() + ids.length, state: '排队', m };
    await db.inbox.put(item);
    ids.push(item.id);
  }
  processInbox();
  return ids;
}

export async function removeInboxItem(id: string, keepImages = false) {
  const it = await db.inbox.get(id);
  if (!it) return;
  if (!keepImages) await db.images.where('mistakeId').equals(it.m.id).delete();
  await db.inbox.delete(id);
}

let running = false;
/** 依次处理排队的照片（一次一张，省得同时开太多请求）。没 Key 或没网就先不处理 */
export async function processInbox(): Promise<void> {
  if (running) return;
  const s = await loadSettings();
  if (!s.apiKey || (typeof navigator !== 'undefined' && navigator.onLine === false)) return;
  running = true;
  try {
    // 上次没处理完（应用被关掉）的也重新来
    await db.inbox.where('state').equals('处理中').modify({ state: '排队' });
    for (;;) {
      const it = (await db.inbox.where('state').equals('排队').sortBy('createdAt'))[0];
      if (!it) break;
      await processOne(it);
    }
  } finally {
    running = false;
  }
}

async function processOne(it: InboxItem) {
  const set = (p: Partial<InboxItem>) => db.inbox.update(it.id, p);
  try {
    await set({ state: '处理中', step: '转写题目', error: undefined });
    let m = it.m;
    if (!m.stem.markdown.trim()) {
      const photo = await getImageBlob(m.images.photos[0]);
      if (!photo) throw new Error('照片不见了');
      const st = await transcribeStem([photo]);
      m = { ...m, stem: { markdown: st.stem, options: st.options.length ? st.options : undefined } };
      await set({ m });
    }
    await set({ step: 'AI 预诊断' });
    const r = await diagnoseAtEntry(m, await diagnosisImages(m));
    if (await db.inbox.get(it.id)) await set({ m: applyEntryDiagnosis(m, r), state: '待整理', step: undefined });
    // 预处理还没完就被拿去整理了：诊断结果交给录题页（或已经保存的错题）
    else await deliver(m.id, (x) => applyEntryDiagnosis(x.stem.markdown.trim() ? x : { ...x, stem: m.stem }, r));
  } catch (e) {
    if (await db.inbox.get(it.id)) await set({ state: '失败', step: undefined, error: explainError(e) });
  }
}

export async function retryInbox(id: string) {
  await db.inbox.update(id, { state: '排队', error: undefined });
  processInbox();
}
