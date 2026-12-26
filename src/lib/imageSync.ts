import { getPhotoSyncState } from './photoSyncState';
import { getNoteVariants, submissionImages } from './noteVariants';
/**
 * 图片同步（给家长后台看）：iPad 把错题、Notes 用到的图片传到私有仓库 `sync/images/图片id.jpg`，
 * 家长的设备需要显示时再按 id 下载（存在本机，下次不用再下）。
 * - 只传错题（题图、照片、答案图、草图）和 Notes 里引用的图；重做过程照片、作文照片不传。
 * - 已经传过的记在本机，每次最多传 20 张，一次提交；传不完下次接着传。
 * - 课本包不经过这里（课本原文本来就在私有仓库的课本包里）。
 */
import { db } from './db';
import { isParentDevice } from './device';
import { noteImageIds } from './noteImages';
import { getRepoFile, listRepoDir, putRepoFiles } from './repo';
import { getDataSync } from './sync';
import { getTbSource } from './textbook';
import type { Mistake, Note } from './types';

export const IMAGE_DIR = 'sync/images';
export const IMAGE_SYNC_KEY = 'imageSync';
const BATCH = 20;

export interface ImageSyncState {
  done: string[];
  absent?:string[];
  lastAt?: number;
  lastError?: string;
  /** 还有多少张没传（上次检查时） */
  left?: number;
}
export async function getImageSync(): Promise<ImageSyncState> {
  return { done: [], ...((await db.kv.get(IMAGE_SYNC_KEY))?.value as Partial<ImageSyncState> | undefined) };
}
async function setImageSync(p: Partial<ImageSyncState>) {
  await db.kv.put({ key: IMAGE_SYNC_KEY, value: { ...(await getImageSync()), ...p } });
}


/** 要同步的图片：错题和 Notes 用到的 */
export function imagesToSync(mistakes: Mistake[], notes: Note[]): string[] {
  const s = new Set<string>();
  for (const m of mistakes) {
    if (m.deletedAt) continue;
    const i = m.images;
    for (const x of [...i.photos, ...(m.keepOriginalCapture ? i.originals || [] : []), ...i.figures, i.stem, i.mine, i.key, m.core?.sketch, m.experiment?.modelSketch]) if (x) s.add(x);
    // 变式题她交的作答（家长后台要看过程）
    for (const v of m.variants) for (const x of v.work || []) s.add(x);
  }
  for (const n of notes) for (const x of [...(n.images || []), ...(n.scratchImages || []), ...noteImageIds(n.markdown)]) s.add(x);
  return [...s];
}

const EXT: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
export const imagePath = (id: string, type: string) => `${IMAGE_DIR}/${id}.${EXT[type] || 'jpg'}`;

let busy = false;
/** iPad：把还没传的图传上去，每批最多 20 张一次提交，一次最多连着传 maxBatches 批。返回这次传了几张 */
export async function syncImages(f: typeof fetch = fetch, maxBatches = 10): Promise<number> {
  if (busy || isParentDevice() || !(await getTbSource()).token || !(await getDataSync()).enabled) return 0;
  busy = true;
  try {
    // A restored local file may have been removed from the private repository.
    const state=await getImageSync();
    const present=new Set(await db.images.toCollection().primaryKeys());
    const absent=state.done.filter(id=>!present.has(id));
    const restored=new Set((state.absent||[]).filter(id=>present.has(id)));
    if(restored.size||JSON.stringify(absent)!==JSON.stringify(state.absent||[]))
      await setImageSync({absent,done:state.done.filter(id=>!restored.has(id))});
    let n = 0;
    for (let i = 0; i < maxBatches; i++) {
      const k = await syncBatch(f);
      if (!k) break;
      n += k;
    }
    return n;
  } finally {
    busy = false;
  }
}
async function syncBatch(f: typeof fetch): Promise<number> {
  const start = await getPhotoSyncState();
  if (start.revision !== start.uploaded || (await getDataSync()).lastError) return 0;
  const st = await getImageSync();
  const done = new Set(st.done);
  const want = [...new Set([
    ...imagesToSync(await db.mistakes.toArray(), await db.notes.toArray()),
    ...(await getNoteVariants()).flatMap(v => [...(v.work || []), ...submissionImages(v.submission)]),
  ])].filter(id => !done.has(id));
  if (!want.length) {
    if (st.left) await setImageSync({ left: 0 });
    return 0;
  }
  const rows = (await db.images.bulkGet(want.slice(0, BATCH))).filter((x): x is NonNullable<typeof x> => !!x);
  try {
    const files = await Promise.all(rows.map(async (r) => ({ path: imagePath(r.id, r.blob.type), bytes: new Uint8Array(await r.blob.arrayBuffer()) })));
    await putRepoFiles(files, `sync images · ${files.length} 张`, f, async () => {
      const now = await getPhotoSyncState();
      if (now.revision !== start.revision || (await getDataSync()).lastError)
        throw Error('图片记录已变化，等待文字同步完成');
    });
    // 本机找不到的图（早就删了）也算处理过，免得每次都重试
    const handled = want.slice(0, BATCH);
    await setImageSync({ done: [...done, ...handled], lastAt: Date.now(), lastError: undefined, left: want.length - handled.length });
    return handled.length;
  } catch (e) {
    await setImageSync({ lastError: e instanceof Error ? e.message : String(e), left: want.length });
    throw e;
  }
}

// ---------------- 家长的设备：按需下载 ----------------
let listing: Promise<Map<string, string>> | null = null;
let listedAt = 0;
let generation=0;
const inflight = new Map<string, Promise<Blob | undefined>>();
/** 重新拉数据以后清掉目录缓存（iPad 可能又传了新图） */
export function resetRemoteImages() {
  generation++;
  listing = null;
  inflight.clear();
}
function sniff(b: Uint8Array): string {
  if (b[0] === 0x89 && b[1] === 0x50) return 'image/png';
  if (b[0] === 0xff && b[1] === 0xd8) return 'image/jpeg';
  if (b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return 'image/webp';
  if (b[0] === 0x47 && b[1] === 0x49) return 'image/gif';
  return 'application/octet-stream';
}
/** 下载一张图存到本机（mistakeId 记成 _remote，清理错题图片时不会动它） */
export function fetchRemoteImage(id: string, f: typeof fetch = fetch): Promise<Blob | undefined> {
  const epoch=generation;
  const cur = inflight.get(id);
  if (cur) return cur;
  const p = (async () => {
    // 目录最多缓存 1 分钟：iPad 那边可能刚传了新图
    if (listing && Date.now() - listedAt > 60000) listing = null;
    if (!listing) listedAt = Date.now();
    listing ??= listRepoDir(IMAGE_DIR, f).catch((e) => {
      listing = null;
      throw e;
    });
    const names = await listing;
    const name = [...names.keys()].find((n) => n.startsWith(id + '.'));
    if (!name) return undefined;
    const bytes = await getRepoFile(`${IMAGE_DIR}/${name}`, f);
    if (!bytes) return undefined;
    const blob = new Blob([bytes as BlobPart], { type: sniff(bytes) });
    if(epoch!==generation)return undefined;
    await db.transaction('rw',db.images,async()=>{
      if(epoch===generation&&!(await db.images.get(id)))await db.images.add({ id, mistakeId: '_remote', blob, createdAt: Date.now() });
    });
    return blob;
  })()
    .catch(() => undefined)
    .finally(() => setTimeout(() => {if(epoch===generation)inflight.delete(id)}, 30000)); // 没找到的过一会儿再试
  inflight.set(id, p);
  return p;
}
