import 'fake-indexeddb/auto';
import { beforeEach, describe, expect, it } from 'vitest';
import { db } from '../src/lib/db';
import { buildSnapshot, getDataSync, packSnapshot, restoreSnapshot, setDataSync, snapshotHash, syncData, unpackSnapshot, SYNC_PATH } from '../src/lib/sync';

const mistake = { id: 'm1', subject: '数学', status: '巩固中', createdAt: 1, updatedAt: 1, nodeIds: [], stem: { markdown: '题' }, images: { photos: [], figures: [] }, reviews: [], variants: [], srs: { step: 0, nextReviewAt: 0, consecutiveCorrect: 0 }, source: { kind: '作业', date: '2026-12-22' }, answerKey: { status: '已录入' } };

beforeEach(async () => {
  await Promise.all(db.tables.map((t) => t.clear()));
  await db.mistakes.put(mistake as never);
  await db.kv.put({ key: 'settings', value: { apiKey: 'sk-secret', roleProviders: { vision: { apiKey: 'sk-v', baseUrl: 'x' } } } });
  await db.kv.put({ key: 'tbSource', value: { repo: 'a/b', token: 'github_pat_secret', shas: {} } });
  await db.images.put({ id: 'i1', mistakeId: 'm1', createdAt: 1, blob: new Blob(['x']) } as never);
});

describe('自动同步到私有仓库', () => {
  it('快照不含 Key、token、图片；压缩后能还原；指纹只看内容', async () => {
    const s = await buildSnapshot(1000);
    const json = JSON.stringify(s);
    expect(json).not.toContain('sk-secret');
    expect(json).not.toContain('sk-v');
    expect(json).not.toContain('github_pat_secret');
    expect(json).not.toContain('"images":[{');
    expect(s.mistakes).toHaveLength(1);
    expect(unpackSnapshot(packSnapshot(s)).mistakes[0].id).toBe('m1');
    expect(await snapshotHash(s)).toBe(await snapshotHash(await buildSnapshot(2000)));
    await db.mistakes.put({ ...mistake, id: 'm2' } as never);
    expect(await snapshotHash(s)).not.toBe(await snapshotHash(await buildSnapshot(1000)));
  });

  it('有变化才上传（gzip 二进制 PUT 到 sync/）；没变就不传', async () => {
    const calls: { url: string; method: string; body?: string }[] = [];
    const f = (async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method || 'GET', body: init?.body as string });
      return init?.method === 'PUT' ? new Response('{}', { status: 201 }) : new Response('', { status: 404 });
    }) as typeof fetch;
    expect(await syncData({ force: false, urgent: true, fetchImpl: f })).toBe('uploaded');
    const put = calls.find((c) => c.method === 'PUT')!;
    expect(put.url).toContain(SYNC_PATH.split('/').map(encodeURIComponent).join('/'));
    const bytes = Uint8Array.from(atob(JSON.parse(put.body!).content), (c) => c.charCodeAt(0));
    expect(bytes[0]).toBe(0x1f); // gzip
    expect(unpackSnapshot(bytes).mistakes).toHaveLength(1);
    expect((await getDataSync()).lastHash).toBeTruthy();
    calls.length = 0;
    // 刚传过：切到后台也至少隔 2 分钟
    expect(await syncData({ urgent: true, fetchImpl: f })).toBe('skipped');
    await setDataSync({ lastAt: Date.now() - 3 * 60 * 1000 });
    expect(await syncData({ urgent: true, fetchImpl: f })).toBe('unchanged');
    expect(calls).toHaveLength(0);
  });

  it('恢复：替换文字数据，保留本机图片、Key 和 token', async () => {
    const snap = await buildSnapshot();
    snap.mistakes = [{ ...mistake, id: 'r1' } as never, { ...mistake, id: 'r2' } as never];
    await restoreSnapshot(snap);
    expect((await db.mistakes.toArray()).map((m) => m.id)).toEqual(['r1', 'r2']);
    expect(await db.images.count()).toBe(1);
    expect(((await db.kv.get('settings'))!.value as { apiKey: string }).apiKey).toBe('sk-secret');
    expect(((await db.kv.get('tbSource'))!.value as { token: string }).token).toBe('github_pat_secret');
  });
});

it('coalesces photo changes, leaves changes during upload queued, and refuses a newer remote snapshot', async () => {
  const { getPhotoSyncState, queuePhotoSync, PHOTO_SYNC_KEY } = await import('../src/lib/photoSyncState');
  await setDataSync({ lastAt: Date.now() });
  await queuePhotoSync();
  await queuePhotoSync();
  let sha: string | undefined;
  let uploaded: Uint8Array | undefined;
  let puts = 0;
  let addDuringWrite = true;
  const f = (async (_: string, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      puts++;
      if (addDuringWrite) {
        addDuringWrite = false;
        expect(await syncData({ force: true, fetchImpl: f })).toBe('skipped');
        await queuePhotoSync();
      }
      uploaded = Uint8Array.from(atob(JSON.parse(String(init.body)).content), c => c.charCodeAt(0));
      sha = 'revision-' + puts;
      return Response.json({ content: { sha } });
    }
    if (!sha) return new Response('', { status: 404 });
    if (new Headers(init?.headers).get('accept')?.includes('.raw')) return new Response(uploaded as BodyInit);
    return Response.json({ sha });
  }) as typeof fetch;
  expect(await syncData({ fetchImpl: f })).toBe('uploaded');
  expect((await getPhotoSyncState())).toMatchObject({ revision: 3, uploaded: 2 });
  expect(unpackSnapshot(uploaded!).kv.some(row => row.key === PHOTO_SYNC_KEY)).toBe(false);
  expect(await syncData({ fetchImpl: f })).toBe('uploaded');
  expect(await getPhotoSyncState()).toMatchObject({ revision: 3, uploaded: 3 });
  const other = await buildSnapshot(Date.now() + 1000);
  other.mistakes[0].stem.markdown = '另一设备已更新';
  uploaded = packSnapshot(other);
  sha = 'other-device';
  await queuePhotoSync();
  expect(await syncData({ force: true, fetchImpl: f })).toBe('error');
  expect(puts).toBe(2);
  expect((await getDataSync()).lastError).toContain('与本机记录不一致');
  expect(await getPhotoSyncState()).toMatchObject({ revision: 4, uploaded: 3 });
});

it('uses a backup and the reviewed SHA for recovery, preserving all local data when that SHA changes', async () => {
  const { compareSyncVersions } = await import('../src/lib/sync');
  const { LAST_BACKUP_KEY } = await import('../src/lib/backup');
  const { queuePhotoSync, getPhotoSyncState } = await import('../src/lib/photoSyncState');
  const remote = await buildSnapshot(55);
  remote.mistakes = [];
  const bytes = packSnapshot(remote);
  let current = 'a'.repeat(40);
  let writes = 0;
  const f = (async (url: string, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      writes++;
      const body = JSON.parse(String(init.body));
      expect(body.sha).toBe(current);
      expect(unpackSnapshot(Uint8Array.from(atob(body.content), c => c.charCodeAt(0))).mistakes).toHaveLength(1);
      return Response.json({ content: { sha: 'c'.repeat(40) } });
    }
    if (url.endsWith('/git/blobs/' + current)) return new Response(bytes as BodyInit);
    return Response.json({ sha: current });
  }) as typeof fetch;
  await queuePhotoSync();
  const first = await compareSyncVersions(f);
  expect(first.local.mistakes).toBe(1);
  expect(first.remote.mistakes).toBe(0);
  expect(await syncData({ recovery: first, fetchImpl: f })).toBe('error');
  await db.kv.put({ key: LAST_BACKUP_KEY, value: Date.now() });
  current = 'b'.repeat(40);
  expect(await syncData({ recovery: first, fetchImpl: f })).toBe('error');
  expect(writes).toBe(0);
  expect(await db.mistakes.count()).toBe(1);
  expect((await getPhotoSyncState()).uploaded).toBe(0);
  const second = await compareSyncVersions(f);
  await db.kv.put({ key: LAST_BACKUP_KEY, value: Date.now() });
  expect(await syncData({ recovery: second, fetchImpl: f })).toBe('uploaded');
  expect(writes).toBe(1);
  expect((await getPhotoSyncState()).uploaded).toBe(1);
});

it('recovers a write receipt lost before the same device made another edit', async () => {
  let sha: string | undefined;
  let remote: Uint8Array | undefined;
  let puts = 0;
  const f = (async (_: string, init?: RequestInit) => {
    if (init?.method === 'PUT') {
      remote = Uint8Array.from(atob(JSON.parse(String(init.body)).content), c => c.charCodeAt(0));
      sha = 'blob-' + ++puts;
      if (puts === 1) throw Error('连接断开');
      return Response.json({ content: { sha } });
    }
    if (!sha) return new Response('', { status: 404 });
    if (new Headers(init?.headers).get('accept')?.includes('.raw')) return new Response(remote as BodyInit);
    return Response.json({ sha });
  }) as typeof fetch;
  expect(await syncData({ force: true, fetchImpl: f })).toBe('error');
  await db.mistakes.put({ ...mistake, id: 'after-disconnect' } as never);
  expect(await syncData({ force: true, fetchImpl: f })).toBe('uploaded');
  expect(unpackSnapshot(remote!).mistakes).toHaveLength(2);
  expect((await getDataSync()).attempted).toBeUndefined();
});
