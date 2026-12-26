import { db } from './db';
import { intervalsFor, isLight, loadSettings, type Settings } from './settings';
import { afterReflection, trackOf } from './srs';
import type { Mistake } from './types';

export function withoutReflection(m: Mistake, settings: Settings, now = Date.now()): Mistake {
  if (m.deletedAt || m.status !== '待复盘' || m.microOf || m.tbCloze) return m;
  const light = isLight(m.subject, settings);
  const next = afterReflection(now, intervalsFor(settings, light ? '背诵' : trackOf(m)));
  if (light && !m.inReview) next.srs.nextReviewAt = Number.MAX_SAFE_INTEGER;
  return { ...m, ...next, reflectionSkippedAt: now, updatedAt: now };
}

export async function skipReflections(ids: string[], now = Date.now()) {
  const settings = await loadSettings();
  await db.transaction('rw', db.mistakes, async () => {
    const rows = await db.mistakes.bulkGet([...new Set(ids)]);
    const changed = rows.flatMap(m => {
      if (!m) return [];
      const next = withoutReflection(m, settings, now);
      return m === next ? [] : [next];
    });
    await db.mistakes.bulkPut(changed);
  });
}

export function skipReflection(id: string) {
  return skipReflections([id]);
}
