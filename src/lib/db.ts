import Dexie, { type Table } from 'dexie';
import type { TbBook, TbPage, TbTerm } from './textbook';
import type { DictCacheRow, Essay, EssayPrompt, Exam, InboxItem, Mistake, Note, ReportRow, StoredImage, VocabEntry } from './types';

export interface KV { key: string; value: unknown }
export interface UsageLog {
  id?: number;
  at: number;
  role: string;
  model: string;
  inTokens: number;
  outTokens: number;
  reasoningTokens?: number;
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
  vocab!: Table<VocabEntry, string>;
  dict!: Table<DictCacheRow, string>;
  essayPrompts!: Table<EssayPrompt, string>;
  essays!: Table<Essay, string>;
  tbBooks!: Table<TbBook, string>;
  tbPages!: Table<TbPage, [string, number]>;
  tbTerms!: Table<TbTerm, string>;
  exams!: Table<Exam, string>;
  notes!: Table<Note, string>;
  reports!: Table<ReportRow, string>;
  inbox!: Table<InboxItem, string>;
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
    // Phase 2：单词本、查词缓存、作文。images.mistakeId 也用来挂作文和作文题的图
    this.version(3).stores({
      vocab: 'lemma, addedAt, srs.nextReviewAt, level, topic',
      dict: 'key',
      essayPrompts: 'id, subject, createdAt',
      essays: 'id, promptId, subject, updatedAt',
    });
    // 课本包（只在本机）：书、页、英语倒排索引
    this.version(4).stores({
      tbBooks: 'id, subject',
      tbPages: '[bookId+pdf], bookId',
      tbTerms: 'term',
    });
    // Phase 3：考试成绩、笔记、日报 / 周报
    this.version(5).stores({
      exams: 'id, date',
      notes: 'id, subject, category, updatedAt',
      reports: 'key, kind, createdAt',
    });
    // 快拍收件箱
    this.version(6).stores({
      inbox: 'id, createdAt, state',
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
