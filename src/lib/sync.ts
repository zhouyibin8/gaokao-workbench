import { acknowledgePhotoSync, getPhotoSyncState, PHOTO_SYNC_KEY } from './photoSyncState';
import { detachEssayImage, detachMistakeImage, detachNoteImage, IMAGE_DETACHMENTS_KEY, mistakeImageRoles, noteUsesImage, type Detachment } from './imageLinks';
import { origLink } from './noteTidy';
import { NOTE_VARIANTS_KEY, type NoteVariant } from './noteVariants';
import { CAPTURE_TOMBSTONES } from './originals';
/**
 * 自动同步：把文字数据（错题、单词本、作文、考试、笔记、报告、复习进度、设置）压缩后存到 Berry 的私有仓库
 * `sync/workbench-data.json.gz`，用的是日报已经配好的 GitHub token。
 *
 * 为什么：IndexedDB 里图片越来越多，手动导出 zip 容易失败、也容易忘；文字数据才是最难重建的。
 * - 不含图片（图片还是靠手动备份 zip），不含词典缓存（可以重新查）。
 * - 不含 API Key、GitHub token（stripKeys + 排除 tbSource）。
 * - 内容没变就不上传；打开应用、切到后台时检查，最多 10 分钟传一次（切到后台不受限）。
 * - 每次上传都是仓库里的一次提交，GitHub 上能看到每个历史版本。
 */
import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate';
import { LAST_BACKUP_KEY, stripKeys } from './backup';
import { isParentDevice } from './device';
import { db, type KV } from './db';
import { putRepoFile } from './reports';
import type { Settings } from './settings';
import { getTbSource, TB_SOURCE_KEY } from './textbook';
import type { Essay, EssayPrompt, Exam, InboxItem, Mistake, Note, ReportRow, VocabEntry } from './types';

export const SYNC_PATH = 'sync/workbench-data.json.gz';
export const DATA_SYNC_KEY = 'dataSync';
const FORMAT = 'gaokao-workbench-sync';
const MIN_GAP = 10 * 60 * 1000;

export interface DataSync {
  /** 默认开（填了 token 才会真的上传） */
  enabled: boolean;
  lastAt?: number;
  lastHash?: string;
  lastBytes?: number;
  remoteSha?: string;
  remoteRepo?: string;
  remoteSavedAt?: number;
  remoteContentHash?: string;
  attempted?: { repo: string; hash: string };
  lastError?: string;
}
export interface Snapshot {
  format: typeof FORMAT;
  version: 1;
  savedAt: number;
  /** Student-confirmed absence only. Older snapshots never authorize cleanup. */
  removedImages?: string[];
  mistakes: Mistake[];
  vocab: VocabEntry[];
  essayPrompts: EssayPrompt[];
  essays: Essay[];
  exams: Exam[];
  notes: Note[];
  reports: ReportRow[];
  /** 收件箱里还没整理的题（文字部分；照片不同步） */
  inbox?: InboxItem[];
  kv: KV[];
}

export async function getDataSync(): Promise<DataSync> {
  return { enabled: true, ...((await db.kv.get(DATA_SYNC_KEY))?.value as Partial<DataSync> | undefined) };
}
export async function setDataSync(p: Partial<DataSync>) {
  const next = { ...(await getDataSync()), ...p };
  await db.kv.put({ key: DATA_SYNC_KEY, value: next });
  return next;
}

/** 这些 kv 不同步：密钥、同步自身的状态、本机备份时间 */
const parentLocal=(key:string)=>/^(attention|paper|parentRequest):/.test(key);
const SKIP_KV = new Set([TB_SOURCE_KEY, DATA_SYNC_KEY, LAST_BACKUP_KEY, PHOTO_SYNC_KEY, 'reportSync', 'addDraft', '__probe', 'parentDrafts', 'parentState']);

async function absentImages(done:string[],records:unknown[]) {
  const present=new Set(await db.images.toCollection().primaryKeys());
  const missing=done.filter(id=>!present.has(id));
  if(!missing.length)return [];
  const refs=JSON.stringify(records);
  return missing.filter(id=>!refs.includes(id));
}

export async function buildSnapshot(now = Date.now()): Promise<Snapshot> {
  const [mistakes, vocab, essayPrompts, essays, exams, notes, reports, kv, inbox] = await Promise.all([
    db.mistakes.toArray(),
    db.vocab.toArray(),
    db.essayPrompts.toArray(),
    db.essays.toArray(),
    db.exams.toArray(),
    db.notes.toArray(),
    db.reports.toArray(),
    db.kv.toArray(),
    db.inbox.toArray(),
  ]);
  const done=(kv.find(r=>r.key==='imageSync')?.value as {done?:string[]})?.done||[];
  const removedImages=done.length&&!isParentDevice()?await absentImages(done,[mistakes,vocab,essayPrompts,essays,exams,notes,reports,inbox,kv.filter(r=>r.key!=='imageSync' && r.key!==CAPTURE_TOMBSTONES && r.key!==IMAGE_DETACHMENTS_KEY)]):[];
  return {
    ...(removedImages.length?{removedImages}:{}),
    format: FORMAT,
    version: 1,
    savedAt: now,
    mistakes,
    vocab,
    essayPrompts,
    essays,
    exams,
    notes,
    reports,
    inbox,
    kv: kv.filter((r) => !parentLocal(r.key)&&!SKIP_KV.has(r.key)).map((r) => (r.key === 'settings' ? { ...r, value: stripKeys(r.value as Settings) } : r)),
  };
}

/** 内容指纹（不含保存时间），用来判断要不要上传 */
export async function snapshotHash(s: Snapshot): Promise<string> {
  const body = strToU8(JSON.stringify({ ...s, savedAt: 0 }));
  const d = await crypto.subtle.digest('SHA-256', body);
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function packSnapshot(s: Snapshot): Uint8Array {
  return gzipSync(strToU8(JSON.stringify(s)), { level: 9 });
}
export function unpackSnapshot(bytes: Uint8Array): Snapshot {
  const s = JSON.parse(strFromU8(gunzipSync(bytes))) as Snapshot;
  if (s.format !== FORMAT) throw new Error('不是工作台的同步文件');
  return s;
}

export const SYNC_CONFLICT = '云端同步版本与本机记录不一致。请先备份，再核对本机与云端。';
export interface SyncComparison {
  repo: string;
  sha: string;
  checkedAt: number;
  localHash: string;
  local: { mistakes: number; vocab: number; notes: number; at: number };
  remote: { mistakes: number; vocab: number; notes: number; at: number };
}

function summarize(s: Snapshot, at: number) {
  return { mistakes: s.mistakes.filter(m => !m.deletedAt).length, vocab: s.vocab.length, notes: s.notes.length, at };
}

export async function compareSyncVersions(f: typeof fetch = fetch): Promise<SyncComparison> {
  if (isParentDevice()) throw Error('请在学生端核对同步');
  const { repo, token } = await getTbSource();
  if (!token) throw Error('还没有配置同步');
  const base = 'https://api.github.com/repos/' + repo;
  const headers = { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json' };
  const result = await f(base + '/contents/' + SYNC_PATH, { headers, cache: 'no-store' });
  if (!result.ok) throw Error('读取云端版本失败（' + result.status + '）');
  const { sha } = await result.json() as { sha?: string };
  if (!sha || !/^[a-f0-9]{40}$/i.test(sha)) throw Error('无法核实云端版本');
  const blob = await f(base + '/git/blobs/' + sha, { headers: { ...headers, Accept: 'application/vnd.github.raw+json' }, cache: 'no-store' });
  if (!blob.ok) throw Error('读取此云端版本失败（' + blob.status + '）');
  const remote = unpackSnapshot(new Uint8Array(await blob.arrayBuffer()));
  const local = await buildSnapshot();
  return { repo, sha, checkedAt: Date.now(), localHash: await snapshotHash(local),
    local: summarize(local, Math.max(0, ...[...local.mistakes, ...local.notes, ...local.essays].map(row => row.updatedAt), ...local.vocab.map(row => row.addedAt))),
    remote: summarize(remote, remote.savedAt) };
}

let busy = false;
type SyncOptions = { force?: boolean; urgent?: boolean; fetchImpl?: typeof fetch; recovery?: SyncComparison };
type SyncOutcome = 'uploaded' | 'unchanged' | 'skipped' | 'error';
export async function syncData(opts: SyncOptions = {}): Promise<SyncOutcome> {
  const locks = typeof navigator === 'undefined' ? undefined : navigator.locks;
  if (!locks) return runSync(opts);
  return locks.request('gaokao-workbench:sync-data', { ifAvailable: true }, lock => lock ? runSync(opts) : 'skipped');
}

async function runSync(opts: SyncOptions): Promise<SyncOutcome> {
  if (busy || isParentDevice() || (typeof navigator !== 'undefined' && navigator.onLine === false)) return 'skipped';
  busy = true;
  try {
    const [st, source, photos] = await Promise.all([getDataSync(), getTbSource(), getPhotoSyncState()]);
    if (!st.enabled || !source.token) return 'skipped';
    const recovery = opts.recovery;
    const pending = photos.revision > photos.uploaded;
    const gap = opts.urgent ? 2 * 60 * 1000 : MIN_GAP;
    if (!recovery && !pending && !opts.force && st.lastAt && Date.now() - st.lastAt < gap) return 'skipped';
    const snap = await buildSnapshot();
    if (!st.lastHash && !snap.mistakes.length && !snap.notes.length && !snap.vocab.length && !pending) return 'skipped';
    const hash = await snapshotHash(snap);
    if (!recovery && !pending && !opts.force && hash === st.lastHash) return 'unchanged';
    if (recovery && (source.repo !== recovery.repo || hash !== recovery.localHash))
      throw Error('本机内容或仓库设置已变化，请重新核对并备份。');
    if (recovery && Number((await db.kv.get(LAST_BACKUP_KEY))?.value || 0) < recovery.checkedAt)
      throw Error('请先导出本次核对后的本机备份。');
    const bytes = packSnapshot(snap);
    const d = new Date(snap.savedAt);
    const remoteSha = await putRepoFile(SYNC_PATH, bytes, `sync ${d.toISOString().slice(0, 16)}Z · ${snap.mistakes.length} 题 · ${snap.vocab.length} 词`,
      opts.fetchImpl, source.repo, async existing => {
        if (recovery) {
          if (existing !== recovery.sha) throw Error('云端版本再次变化，未上传。请重新核对。');
          if (await snapshotHash(await buildSnapshot()) !== hash)
            throw Error('本机内容已变化，未上传。请重新核对并备份。');
        } else if (existing && !(st.remoteRepo === source.repo && st.remoteSha === existing)) {
          const remote = await fetchSnapshot(opts.fetchImpl, source.repo);
          const remoteHash = await snapshotHash(remote);
          if (remoteHash === hash) return false;
          const previousAttempt = st.attempted?.repo === source.repo && st.attempted.hash === remoteHash;
          if (!previousAttempt &&
              !(st.remoteRepo === source.repo && !st.remoteSha && remoteHash === (st.remoteContentHash || st.lastHash)) &&
              !(!st.remoteRepo && st.lastHash && remoteHash === st.lastHash)) throw Error(SYNC_CONFLICT);
        }
        // A successful PUT can outlive its response (e.g. the tab closes).
        await setDataSync({ attempted: { repo: source.repo, hash } });
      });
    await setDataSync({ lastAt: Date.now(), lastHash: hash, lastBytes: bytes.length, lastError: undefined, remoteSha, remoteRepo: source.repo, remoteSavedAt: snap.savedAt, remoteContentHash: hash, attempted: undefined });
    await acknowledgePhotoSync(photos.revision);
    return 'uploaded';
  } catch (e) {
    await setDataSync({ lastError: e instanceof Error ? e.message : String(e) });
    return 'error';
  } finally {
    busy = false;
  }
}

/** 从私有仓库取回最新的同步文件 */
export async function fetchSnapshot(fetchImpl: typeof fetch = fetch, expectedRepo?: string): Promise<Snapshot> {
  const src = await getTbSource();
  if (expectedRepo && src.repo !== expectedRepo) throw Error('仓库配置已更改');
  if (!src.token) throw new Error('还没有填 GitHub token（在「课本」页填）');
  const url = `https://api.github.com/repos/${src.repo}/contents/${SYNC_PATH}`;
  const r = await fetchImpl(url, { headers: { Authorization: `Bearer ${src.token}`, Accept: 'application/vnd.github.raw', 'X-GitHub-Api-Version': '2022-11-28' }, cache: 'no-store' });
  if (r.status === 404) throw new Error('私有仓库里还没有同步文件');
  if (r.status === 401) throw new Error('token 不对或已过期');
  if (!r.ok) throw new Error(`下载失败（${r.status}）`);
  return unpackSnapshot(new Uint8Array(await r.arrayBuffer()));
}

/**
 * 用同步文件替换本机的文字数据。图片、词典缓存、API Key、token 保持本机的不动。
 * 错题里引用的图片如果本机没有（比如换了 iPad），就只是不显示；可以再导入手动备份的 zip 把图片补回来。
 */
export async function protectRemovedCaptures(snapshot: Snapshot): Promise<Snapshot> {
  const stored = (await db.kv.get(CAPTURE_TOMBSTONES))?.value;
  const incoming = snapshot.kv.find(row => row.key === CAPTURE_TOMBSTONES)?.value;
  const ids = new Set([
    ...(Array.isArray(stored) ? stored : []),
    ...(Array.isArray(incoming) ? incoming : []),
  ].filter((id): id is string => typeof id === 'string' && !!id));
  const pending = [(await db.kv.get(IMAGE_DETACHMENTS_KEY))?.value, snapshot.kv.find(row => row.key === IMAGE_DETACHMENTS_KEY)?.value];
  const unlinked = new Map<string, Detachment>();
  for (const batch of pending) if (Array.isArray(batch)) for (const row of batch) {
    if (row && (row.kind === 'note' || row.kind === 'mistake' || (row.kind === 'essay' && Number.isInteger(row.draftVersion))) && typeof row.id === 'string' && typeof row.record === 'string')
      unlinked.set(JSON.stringify([row.kind, row.record, row.id, row.draftVersion]), row);
  }
  if (!ids.size && !unlinked.size) return snapshot;
  const byRecord = new Map<string, string[]>();
  for (const row of unlinked.values()) {
    const key = row.kind + ':' + row.record + (row.kind === 'essay' ? ':' + row.draftVersion : '');
    byRecord.set(key, [...(byRecord.get(key) || []), row.id]);
  }
  const mistakes = snapshot.mistakes.map(original => {
    let m = original;
    for (const id of byRecord.get('mistake:' + m.id) || []) {
      if (mistakeImageRoles(m).some(row => row.id === id)) m = detachMistakeImage(m, id);
    }
    const { photos, originals, stem } = m.images;
    const kept = photos.flatMap((id, index) => ids.has(id) ? [] : [index]);
    return { ...m, variants: m.variants.map(v => ({ ...v, work: v.work?.filter(id => !ids.has(id)) })), images: {
      ...m.images, photos: kept.map(index => photos[index]),
      originals: originals?.length === photos.length
        ? kept.map(index => ids.has(originals[index]) ? photos[index] : originals[index])
        : originals?.filter(id => !ids.has(id)),
      stem: stem && !ids.has(stem) ? stem : undefined,
    } };
  });
  const notes = snapshot.notes.map(original => {
    let note = original;
    for (const id of byRecord.get('note:' + note.id) || []) {
      if (noteUsesImage(note, id)) note = detachNoteImage(note, id);
    }
    const removed = note.images?.filter(id => ids.has(id) && note.markdown.includes(origLink(id)));
    if (!removed?.length) return note;
    return {
      ...note,
      images: note.images?.filter(id => !removed.includes(id)),
      markdown: removed.reduce((body, id) => body.replace(origLink(id), ''), note.markdown),
    };
  });
  const essays = snapshot.essays.map(original => {
    let essay = original;
    for (const draft of original.drafts) for (const id of byRecord.get('essay:' + original.id + ':' + draft.version) || []) {
      if (draft.images.includes(id)) essay = detachEssayImage(essay, draft.version, id);
    }
    return essay;
  });
  return { ...snapshot, mistakes, notes, essays, kv: [
    ...snapshot.kv.filter(row => row.key !== CAPTURE_TOMBSTONES && row.key !== IMAGE_DETACHMENTS_KEY).map(row => row.key !== NOTE_VARIANTS_KEY ? row : {
      ...row,
      value: (row.value as NoteVariant[]).map(v => ({ ...v, work: v.work?.filter(id => !ids.has(id)),
        submission: v.submission && { ...v.submission, work: ids.has(v.submission.work || '') ? undefined : v.submission.work,
          moreWork: v.submission.moreWork?.filter(id => !ids.has(id)) },
      })),
    }),
    { key: CAPTURE_TOMBSTONES, value: [...ids] },
    { key: IMAGE_DETACHMENTS_KEY, value: [...unlinked.values()] },
  ] };
}

export async function restoreSnapshot(s: Snapshot): Promise<{ mistakes: number; vocab: number; essays: number }> {
  const remoteContentHash = await snapshotHash(s);
  s = await protectRemovedCaptures(s);
  const curSettings = (await db.kv.get('settings'))?.value as Settings | undefined;
  await db.transaction('rw', [db.mistakes, db.vocab, db.essayPrompts, db.essays, db.exams, db.notes, db.reports, db.inbox, db.kv], async () => {
    if (s.inbox) {
      await db.inbox.clear();
      await db.inbox.bulkPut(s.inbox);
    }
    await Promise.all([db.mistakes.clear(), db.vocab.clear(), db.essayPrompts.clear(), db.essays.clear(), db.exams.clear(), db.notes.clear(), db.reports.clear()]);
    await db.mistakes.bulkPut(s.mistakes);
    await db.vocab.bulkPut(s.vocab);
    await db.essayPrompts.bulkPut(s.essayPrompts);
    await db.essays.bulkPut(s.essays);
    await db.exams.bulkPut(s.exams);
    await db.notes.bulkPut(s.notes);
    await db.reports.bulkPut(s.reports);
    for (const r of s.kv) {
      if (parentLocal(r.key)||SKIP_KV.has(r.key)) continue;
      if (r.key === 'settings' && curSettings) {
        const v = r.value as Settings;
        const rp = Object.fromEntries(Object.entries(v.roleProviders || {}).map(([k, x]) => [k, x ? { ...x, apiKey: curSettings.roleProviders?.[k as keyof Settings['roleProviders']]?.apiKey || '' } : x]));
        await db.kv.put({ key: 'settings', value: { ...v, apiKey: curSettings.apiKey, roleProviders: rp } });
      } else await db.kv.put(r);
    }
  });
  // 旧的同步文件里错题还带着笔记：搬进 Notes
  await (await import('./kb')).migrateMistakeNotes();
  // 恢复后内容和仓库一致，记下指纹，免得马上又传一遍
  await setDataSync({ lastHash: await snapshotHash(await buildSnapshot()), lastAt: Date.now(), remoteSha: undefined,
    remoteRepo: (await getTbSource()).repo, remoteSavedAt: s.savedAt, remoteContentHash, attempted: undefined });
  return { mistakes: s.mistakes.length, vocab: s.vocab.length, essays: s.essays.length };
}
