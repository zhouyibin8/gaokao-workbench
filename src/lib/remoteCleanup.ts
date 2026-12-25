import { IMAGE_DETACHMENTS_KEY } from './imageLinks';
import { db } from './db';
import { isParentDevice } from './device';
import { getTbSource } from './textbook';
import { SYNC_PATH, unpackSnapshot } from './sync';
import { resetRemoteImages } from './imageSync';

type FileEntry = { path: string; type: string; size: number; sha: string; mode: string };
type Plan = { repo: string; branch: string; head: string; base: string; savedAt: number; files: FileEntry[] };

async function client(f: typeof fetch) {
  const { repo, token } = await getTbSource();
  if (!isParentDevice() || !token || !/^[-\w.]+\/[-\w.]+$/.test(repo)) throw Error('仅限已配置私库的家长设备');
  const api = async (path: string, body?: unknown, method = body ? 'POST' : 'GET', raw = false) => {
    const r = await f('https://api.github.com/repos/' + repo + path, {
      method,
      cache: 'no-store',
      headers: {
        Authorization: 'Bearer ' + token,
        Accept: raw ? 'application/vnd.github.raw+json' : 'application/vnd.github+json',
        'Content-Type': 'application/json',
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    if (!r.ok) throw Error('仓库读取或提交失败（' + r.status + '），请重新预览');
    return r;
  };
  const json = async (path: string, body?: unknown, method?: string) => (await api(path, body, method)).json();
  const info = await json('');
  if (info.private !== true || info.full_name?.toLowerCase() !== repo.toLowerCase() || !info.default_branch)
    throw Error('无法确认私有仓库');
  const branch = info.default_branch.split('/').map(encodeURIComponent).join('/');
  const head = (await json('/git/ref/heads/' + branch)).object.sha;
  return { repo, branch, head, json, api };
}

// Only the student's latest explicit absence list can nominate files. Fail closed on incomplete reads.
export async function previewRemote(f: typeof fetch = fetch): Promise<Plan> {
  const { repo, branch, head, json, api } = await client(f);
  const base = (await json('/git/commits/' + head)).tree.sha;
  const index = await json('/git/trees/' + base + '?recursive=1');
  if (index.truncated !== false) throw Error('目录不完整，无法安全清理');
  const files: FileEntry[] = index.tree.filter((x: FileEntry) => x.type === 'blob' && x.mode === '100644');
  const snapshot = files.find((x) => x.path === SYNC_PATH);
  if (!snapshot) throw Error('请先在学生端上传');
  const raw = (x: FileEntry) => api('/git/blobs/' + x.sha, undefined, 'GET', true);
  const s = unpackSnapshot(new Uint8Array(await (await raw(snapshot)).arrayBuffer()));
  if (s.version !== 1 || !s.inbox || !s.notes || !s.mistakes || !s.savedAt) throw Error('请先更新学生端并重新上传');
  const st = (await db.kv.get('parentState'))?.value as { savedAt?: number } | undefined;
  if (st?.savedAt !== s.savedAt) throw Error('请先拉取最新数据，再预览清理');
  const done = (s.kv.find((x) => x.key === 'imageSync')?.value as { done?: string[] })?.done || [];
  const removed = new Set(s.removedImages || []);
  const refs = JSON.stringify([
    { ...s, removedImages: undefined, kv: s.kv.filter((x) => x.key !== 'imageSync' && x.key !== 'capture-tombstones' && x.key !== IMAGE_DETACHMENTS_KEY) },
    await db.kv.get('parentDrafts'),
    await db.kv.get('addDraft'),
  ]);
  const ids = new Set(done.filter((id) => removed.has(id) && !refs.includes(id)));
  // Include historical exports, pending requests and outbox even if no longer on this parent device.
  for (const x of files) {
    if (!ids.size) break;
    if (!/^(parent|kb)\/.*\.(json|md|txt)$/i.test(x.path)) continue;
    const text = await (await raw(x)).text();
    for (const id of ids) if (text.includes(id)) ids.delete(id);
  }
  return {
    repo,
    branch,
    head,
    base,
    savedAt: s.savedAt,
    files: files.filter((x) => {
      const id = /^sync\/images\/([\w-]+)\.(jpg|png|webp|gif)$/.exec(x.path)?.[1];
      return !!id && ids.has(id);
    }),
  };
}

export async function removeRemote(plan: Plan, paths: string[], f: typeof fetch = fetch) {
  if (!paths.length) throw Error('请勾选图片');
  const fresh = await previewRemote(f);
  if (JSON.stringify(fresh) !== JSON.stringify(plan)) throw Error('文件或引用已变化，请重新预览');
  const { repo, head, branch, json } = await client(f);
  if (repo !== fresh.repo || head !== fresh.head || branch !== fresh.branch) throw Error('仓库已变化，请重新预览');
  const tree = [...new Set(paths)].map((path) => {
    if (!fresh.files.some((x) => x.path === path)) throw Error('不是可清理图片');
    return { path, mode: '100644', type: 'blob', sha: null };
  });
  const next = await json('/git/trees', { base_tree: fresh.base, tree });
  const commit = await json('/git/commits', {
    message: '移除已确认无引用的同步图片 ' + tree.length + ' 张',
    tree: next.sha,
    parents: [head],
  });
  await json('/git/refs/heads/' + branch, { sha: commit.sha, force: false }, 'PATCH');
  resetRemoteImages();
  return commit.sha as string;
}
