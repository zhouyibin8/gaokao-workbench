import { liveQuery } from 'dexie';
import { isParentDevice } from './device';
import { getPhotoSyncState } from './photoSyncState';
import { getDataSync, syncData } from './sync';
import { getTbSource } from './textbook';

export type PhotoSyncPhase = 'idle' | 'syncing';
const events = new Set<() => void>();
let phase: PhotoSyncPhase = 'idle';
export const photoSyncPhase = () => phase;
export function watchPhotoSyncPhase(callback: () => void) {
  events.add(callback);
  return () => { events.delete(callback); };
}
function setPhase(value: PhotoSyncPhase) {
  phase = value;
  events.forEach(fn => fn());
}

/** Uses the existing uploader and its lock. No background permissions. */
export function startPhotoSync() {
  if (isParentDevice()) return () => {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  let running = false;
  let stopped = false;
  const schedule = (delay = 350) => {
    if (stopped || running || timer) return;
    timer = setTimeout(async () => {
      timer = undefined;
      running = true;
      let again = 0;
      try {
        const [queue, config, source] = await Promise.all([getPhotoSyncState(), getDataSync(), getTbSource()]);
        if (!stopped && queue.revision > queue.uploaded && config.enabled && source.token && navigator.onLine) {
          setPhase('syncing');
          const result = await syncData();
          again = result === 'error' ? 45000 : result === 'skipped' ? 1000 : 350;
        }
      } catch {
        again = 45000;
      } finally {
        setPhase('idle');
        running = false;
        if (again) schedule(again);
      }
    }, delay);
  };
  const resume = () => {
    if (document.visibilityState !== 'visible') return;
    if (timer) { clearTimeout(timer); timer = undefined; }
    schedule();
  };
  const subscription = liveQuery(async () => {
    const state = await getPhotoSyncState();
    const [config, source] = await Promise.all([getDataSync(), getTbSource()]);
    return state.revision > state.uploaded && config.enabled && !!source.token;
  }).subscribe({ next: pending => { if (pending) schedule(); } });
  window.addEventListener('online', resume);
  document.addEventListener('visibilitychange', resume);
  return () => {
    stopped = true;
    clearTimeout(timer);
    subscription.unsubscribe();
    window.removeEventListener('online', resume);
    document.removeEventListener('visibilitychange', resume);
  };
}
