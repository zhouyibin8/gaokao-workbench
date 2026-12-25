/**
 * 私有仓库（Berry 的 gaokao-textbooks）读写的小工具，用的是本机填的 GitHub token（只存在这台设备）。
 * - getRepoFile：读一个文件（原始字节），没有就返回 null；
 * - listRepoDir：列一个文件夹（用 git tree，文件再多也能列全）；
 * - putRepoFiles：好几个文件一次提交（git data API：blob → tree → commit → 移动分支），
 *   图片同步用它，免得一张图一个提交。
 */
import { b64bytes } from './reports';
import { getTbSource } from './textbook';

type F = typeof fetch;

async function ctx() {
  const src = await getTbSource();
  if (!src.token) throw new Error('还没有填 GitHub token');
  const headers = { Authorization: `Bearer ${src.token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
  return { repo: src.repo, headers };
}
const enc = (path: string) => path.split('/').map(encodeURIComponent).join('/');
function fail(r: Response, what: string): never {
  if (r.status === 401) throw new Error('token 不对或已过期');
  if (r.status === 403) throw new Error('token 没有权限：要把 token 的 Contents 权限改成 Read and write');
  throw new Error(`${what}失败（${r.status}）`);
}

export async function getRepoFile(path: string, f: F = fetch): Promise<Uint8Array | null> {
  const { repo, headers } = await ctx();
  const r = await f(`https://api.github.com/repos/${repo}/contents/${enc(path)}`, { headers: { ...headers, Accept: 'application/vnd.github.raw' }, cache: 'no-store' });
  if (r.status === 404) return null;
  if (!r.ok) fail(r, '读取');
  return new Uint8Array(await r.arrayBuffer());
}
export async function getRepoJSON<T>(path: string, f: F = fetch): Promise<T | null> {
  const b = await getRepoFile(path, f);
  return b ? (JSON.parse(new TextDecoder().decode(b)) as T) : null;
}

/** 列文件夹：文件名 → blob sha（文件夹不存在就是空的） */
export async function listRepoDir(dir: string, f: F = fetch): Promise<Map<string, string>> {
  const { repo, headers } = await ctx();
  const parent = dir.split('/').slice(0, -1).join('/');
  const name = dir.split('/').at(-1)!;
  const r = await f(`https://api.github.com/repos/${repo}/contents/${enc(parent)}`, { headers, cache: 'no-store' });
  if (r.status === 404) return new Map();
  if (!r.ok) fail(r, '列文件夹');
  const sub = ((await r.json()) as { name: string; type: string; sha: string }[]).find((x) => x.name === name && x.type === 'dir');
  if (!sub) return new Map();
  const t = await f(`https://api.github.com/repos/${repo}/git/trees/${sub.sha}`, { headers, cache: 'no-store' });
  if (!t.ok) fail(t, '列文件夹');
  return new Map(((await t.json()) as { tree: { path: string; type: string; sha: string }[] }).tree.filter((x) => x.type === 'blob').map((x) => [x.path, x.sha]));
}

/** 好几个文件一次提交。分支被别处（iPad / 邮件任务）刚移动过就重来一次 */
export async function putRepoFiles(files: { path: string; bytes: Uint8Array }[], message: string, f: F = fetch, beforeWrite?: () => Promise<void>): Promise<void> {
  if (!files.length) return;
  const { repo, headers } = await ctx();
  const api = (p: string, init?: RequestInit) => f(`https://api.github.com/repos/${repo}${p ? '/' + p : ''}`, { ...init, headers: { ...headers, 'Content-Type': 'application/json' }, cache: 'no-store' });
  const info = await api('');
  if (!info.ok) fail(info, '读取仓库');
  const branch = ((await info.json()) as { default_branch?: string }).default_branch || 'main';
  const blobs: { path: string; mode: '100644'; type: 'blob'; sha: string }[] = [];
  for (const x of files) {
    await beforeWrite?.();
    const b = await api('git/blobs', { method: 'POST', body: JSON.stringify({ content: b64bytes(x.bytes), encoding: 'base64' }) });
    if (!b.ok) fail(b, '上传');
    blobs.push({ path: x.path, mode: '100644', type: 'blob', sha: ((await b.json()) as { sha: string }).sha });
  }
  for (let attempt = 0; attempt < 3; attempt++) {
    const ref = await api(`git/ref/heads/${branch}`);
    if (!ref.ok) fail(ref, '读取分支');
    const head = ((await ref.json()) as { object: { sha: string } }).object.sha;
    const c0 = await api(`git/commits/${head}`);
    if (!c0.ok) fail(c0, '读取提交');
    const baseTree = ((await c0.json()) as { tree: { sha: string } }).tree.sha;
    const tree = await api('git/trees', { method: 'POST', body: JSON.stringify({ base_tree: baseTree, tree: blobs }) });
    if (!tree.ok) fail(tree, '上传');
    const commit = await api('git/commits', { method: 'POST', body: JSON.stringify({ message, tree: ((await tree.json()) as { sha: string }).sha, parents: [head] }) });
    if (!commit.ok) fail(commit, '上传');
    const sha = ((await commit.json()) as { sha: string }).sha;
    await beforeWrite?.();
    const mv = await api(`git/refs/heads/${branch}`, { method: 'PATCH', body: JSON.stringify({ sha, force: false }) });
    if (mv.ok) return;
    if (mv.status !== 422 && mv.status !== 409) fail(mv, '上传');
  }
  throw new Error('仓库刚被改过，稍后会自动重试');
}
