/**
 * 备份：一键导出 zip（JSON 数据 + 图片），可再导入恢复（SPEC 2.4）。
 * API Key 不进备份；恢复时保留本机现有的 Key。
 */
import { strToU8, strFromU8, unzipSync, zipSync } from 'fflate';
import { db, type KV } from './db';
import type { Settings } from './settings';
import type { Mistake } from './types';

const FORMAT = 'gaokao-workbench-backup';
export const LAST_BACKUP_KEY = 'lastBackupAt';

interface Manifest {
  format: string;
  version: 1;
  exportedAt: number;
  mistakes: Mistake[];
  kv: KV[];
  images: { id: string; mistakeId: string; createdAt: number; type: string; file: string }[];
}

export function stripKeys(s: Partial<Settings>): Partial<Settings> {
  const rp = Object.fromEntries(Object.entries(s.roleProviders || {}).map(([k, v]) => [k, v ? { ...v, apiKey: '' } : v]));
  return { ...s, apiKey: '', roleProviders: rp };
}

function extOf(type: string): string {
  return type === 'image/png' ? 'png' : type === 'image/webp' ? 'webp' : 'jpg';
}

export async function exportBackup(): Promise<{ blob: Blob; name: string; counts: { mistakes: number; images: number } }> {
  const [mistakes, kv, images] = await Promise.all([db.mistakes.toArray(), db.kv.toArray(), db.images.toArray()]);
  const files: Record<string, Uint8Array> = {};
  const manifest: Manifest = {
    format: FORMAT,
    version: 1,
    exportedAt: Date.now(),
    mistakes,
    kv: kv.filter((r) => r.key !== LAST_BACKUP_KEY).map((r) => (r.key === 'settings' ? { ...r, value: stripKeys(r.value as Settings) } : r)),
    images: [],
  };
  for (const im of images) {
    const file = `images/${im.id}.${extOf(im.blob.type)}`;
    files[file] = new Uint8Array(await im.blob.arrayBuffer());
    manifest.images.push({ id: im.id, mistakeId: im.mistakeId, createdAt: im.createdAt, type: im.blob.type || 'image/jpeg', file });
  }
  files['data.json'] = strToU8(JSON.stringify(manifest));
  const zipped = zipSync(files, { level: 0 }); // 图片已压缩过，不再压
  const d = new Date();
  const name = `高考工作台备份-${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}.zip`;
  await db.kv.put({ key: LAST_BACKUP_KEY, value: Date.now() });
  return { blob: new Blob([zipped], { type: 'application/zip' }), name, counts: { mistakes: mistakes.length, images: images.length } };
}

/** 用备份替换本机数据（保留本机的 API Key） */
export async function importBackup(file: Blob): Promise<{ mistakes: number; images: number }> {
  const files = unzipSync(new Uint8Array(await file.arrayBuffer()));
  if (!files['data.json']) throw new Error('不是本工作台的备份文件（缺少 data.json）');
  const m = JSON.parse(strFromU8(files['data.json'])) as Manifest;
  if (m.format !== FORMAT) throw new Error('不是本工作台的备份文件');
  const images = m.images.map((im) => {
    const bytes = files[im.file];
    if (!bytes) throw new Error(`备份里缺少图片 ${im.file}`);
    return { id: im.id, mistakeId: im.mistakeId, createdAt: im.createdAt, blob: new Blob([bytes as BlobPart], { type: im.type }) };
  });
  const curSettings = (await db.kv.get('settings'))?.value as Settings | undefined;
  await db.transaction('rw', db.mistakes, db.images, db.kv, async () => {
    await db.mistakes.clear();
    await db.images.clear();
    await db.mistakes.bulkPut(m.mistakes);
    await db.images.bulkPut(images);
    for (const r of m.kv) {
      if (r.key === 'settings' && curSettings) {
        const s = r.value as Settings;
        const rp = Object.fromEntries(
          Object.entries(s.roleProviders || {}).map(([k, v]) => [k, v ? { ...v, apiKey: curSettings.roleProviders?.[k as keyof Settings['roleProviders']]?.apiKey || '' } : v]),
        );
        await db.kv.put({ key: 'settings', value: { ...s, apiKey: curSettings.apiKey, roleProviders: rp } });
      } else await db.kv.put(r);
    }
  });
  return { mistakes: m.mistakes.length, images: images.length };
}
