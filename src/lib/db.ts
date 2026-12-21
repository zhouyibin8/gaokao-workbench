import Dexie, { type Table } from 'dexie';
import type { Mistake, StoredImage } from './types';

export interface KV { key: string; value: unknown }
export interface UsageLog {
  id?: number;
  at: number;
  role: string;
  model: string;
  inTokens: number;
  outTokens: number;
  cacheHitTokens?: number;
  purpose: string;
  transport: string;
  ok: boolean;
}
/** Phase 0 测试结果（只用于生成验证报告） */
export interface P0Result {
  id?: number;
  at: number;
  kind: 'conn' | 'vision' | 'pdf' | 'deploy';
  data: Record<string, unknown>;
}

class WorkbenchDB extends Dexie {
  kv!: Table<KV, string>;
  usage!: Table<UsageLog, number>;
  p0!: Table<P0Result, number>;
  mistakes!: Table<Mistake, string>;
  images!: Table<StoredImage, string>;
  constructor() {
    super('gaokao-workbench');
    this.version(1).stores({
      kv: 'key',
      usage: '++id, at, role, purpose',
      p0: '++id, at, kind',
    });
    this.version(2).stores({
      mistakes: 'id, subject, status, createdAt, srs.nextReviewAt, *nodeIds',
      images: 'id, mistakeId',
    });
  }
}

export const db = new WorkbenchDB();

export async function requestPersist(): Promise<boolean | null> {
  try {
    if (!navigator.storage?.persist) return null;
    if (await navigator.storage.persisted()) return true;
    return await navigator.storage.persist();
  } catch {
    return null;
  }
}
