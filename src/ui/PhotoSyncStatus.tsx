import { useEffect, useState, useSyncExternalStore } from 'react';
import { isParentDevice } from '../lib/device';
import { useLive } from '../lib/mistakes';
import { photoSyncPhase, watchPhotoSyncPhase } from '../lib/photoSync';
import { getPhotoSyncState } from '../lib/photoSyncState';
import { getDataSync, syncData } from '../lib/sync';
import { getTbSource } from '../lib/textbook';

export default function PhotoSyncStatus() {
  const data = useLive(async () => {
    const [photos, sync, source] = await Promise.all([getPhotoSyncState(), getDataSync(), getTbSource()]);
    return { photos, sync, configured: !!source.token };
  }, []);
  const phase = useSyncExternalStore(watchPhotoSyncPhase, photoSyncPhase);
  const [online, setOnline] = useState(navigator.onLine);
  const [retrying, setRetrying] = useState(false);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  if (!data?.photos.revision || isParentDevice()) return null;
  const { photos, sync, configured } = data;
  const pending = photos.uploaded < photos.revision;
  const syncing = retrying || phase === 'syncing';
  if (!pending && (!photos.uploadedAt || Date.now() - photos.uploadedAt > 120000) && !location.hash.startsWith('#/images')) return null;
  const status = !pending ? '图片变更已上传，家长端拉取后更新。'
    : !configured || !sync.enabled ? '图片变更已保存在本机。配置并开启同步后可上传。'
      : !online ? '图片变更待同步，联网后会重试。'
        : syncing ? '正在同步图片变更…'
          : sync.lastError ? '图片变更同步失败（上次尝试）：' + sync.lastError : '图片变更待同步。';
  return <div className="row wrap small muted no-print" style={{ padding: '6px 18px' }}>
    <span role="status">{status}</span>
    {pending && (!configured || !sync.enabled) && <a href="#/data">查看同步设置</a>}
    {pending && configured && sync.enabled && online && !syncing && <button onClick={async () => {
      setRetrying(true);
      try { await syncData(); } finally { setRetrying(false); }
    }}>立即同步</button>}
  </div>;
}
