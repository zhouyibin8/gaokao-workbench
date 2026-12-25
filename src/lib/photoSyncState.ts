import { db } from './db';

export const PHOTO_SYNC_KEY = 'photo-sync-local';

export interface PhotoSyncState {
  revision: number;
  uploaded: number;
  uploadedAt?: number;
}

export async function getPhotoSyncState(): Promise<PhotoSyncState> {
  return (await db.kv.get(PHOTO_SYNC_KEY))?.value as PhotoSyncState || { revision: 0, uploaded: 0 };
}

/** Enqueue in the same IndexedDB transaction as the confirmed removal. */
export async function queuePhotoSync() {
  const state = await getPhotoSyncState();
  await db.kv.put({ key: PHOTO_SYNC_KEY, value: { ...state, revision: state.revision + 1 } });
}

export async function acknowledgePhotoSync(revision: number) {
  if (!revision) return;
  await db.transaction('rw', db.kv, async () => {
    const state = await getPhotoSyncState();
    if (state.uploaded >= revision || state.revision < revision) return;
    await db.kv.put({ key: PHOTO_SYNC_KEY, value: { ...state, uploaded: revision, uploadedAt: Date.now() } });
  });
}
