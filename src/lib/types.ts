import type { Subject } from './curriculum/outline';
export type { Subject };

export type MistakeSubject = '数学' | '物理' | '化学' | '生物' | '语文' | '英语';
export const MISTAKE_SUBJECTS: MistakeSubject[] = ['数学', '物理', '化学', '生物', '语文', '英语'];
/** 语文、英语默认走轻量流程（SPEC 4.8）：不进复习闭环，可在设置里打开 */
export const LIGHT_SUBJECTS: MistakeSubject[] = ['语文', '英语'];

export type MistakeStatus = '待复盘' | '巩固中' | '待变式验证' | '已掌握';
export const STATUSES: MistakeStatus[] = ['待复盘', '巩固中', '待变式验证', '已掌握'];
export type SourceKind = '网课' | '作业' | '周测' | '月考' | '联考' | '模考' | '真题';
export const SOURCE_KINDS: SourceKind[] = ['网课', '作业', '周测', '月考', '联考', '模考', '真题'];
export type Outcome = '做错' | '不会做' | '蒙对' | '好题';
export const OUTCOMES: Outcome[] = ['做错', '不会做', '蒙对', '好题'];
export type ReviewKind = '知识检验' | '原题' | '变式' | '抽查';
export type SelfRating = '会' | '半会' | '不会';

/** 网页来源（生物联网搜索返回） */
export interface WebSource {
  url: string;
  title: string;
}

/**
 * 「核心一句话」：每道错题只留一句最核心的话，作为以后复习和出变式题的知识库。
 * AI 起草，学生确认或修改后才算数；生物还要对照课本核对出处。
 */
export interface CoreSentence {
  text: string;
  /** AI 起草的原文（用于显示「已修改」） */
  aiText?: string;
  /** 生物：课本出处，如【必修1 第3章第2节】 */
  citation?: string;
  sources?: WebSource[];
  status: '待确认' | '已确认';
  confirmedAt?: number;
}

export interface Diagnosis {
  errorStep: string;
  causeCodes: string[];
  agreesWithStudent: boolean;
  reason: string;
  hints: [string, string];
  fullSolution: string;
  suspectAnswerKey?: boolean;
  /** 生物：联网搜索到的来源 */
  sources?: WebSource[];
  /** 学生已对照课本核对诊断里的知识陈述（生物） */
  checkedByStudent?: boolean;
  /** 录题时就做的诊断（看做题痕迹） */
  atEntry?: boolean;
  /** 诊断时是否已有标准答案（没有时，录入答案后建议重新诊断） */
  hadAnswerKey?: boolean;
  /** AI 自己算的最终答案（未核对） */
  aiAnswer?: string;
  at: number;
}

export interface Variant {
  stem: string;
  options?: string[];
  answer: string;
  solution: string;
  changed: string;
  verified: boolean;
  createdAt: number;
}

export interface Review {
  at: number;
  kind: ReviewKind;
  selfRating?: SelfRating;
  correct: boolean;
  seconds?: number;
}

export interface Mistake {
  id: string;
  subject: MistakeSubject;
  createdAt: number;
  updatedAt: number;
  source: { kind: SourceKind; date: string; note?: string };
  outcome: Outcome;
  /** 图片 id（存在 images 表）。figures 依次对应题干里的 [图1]、[图2]… */
  images: { photos: string[]; stem?: string; figures: string[]; mine?: string; key?: string; originals?: string[] };
  stem: { markdown: string; options?: string[] };
  myAnswerText?: string;
  /** 选择题：我选的选项字母 */
  myChoice?: string[];
  answerKey: { choice?: string[]; markdown?: string; status: '已录入' | '稍后补' };
  /** 课程目录节点 id（网课的课次/题型/模型） */
  nodeIds: string[];
  questionTypeId?: string;
  difficulty?: number;
  /** nextTime：学生的一句话总结（可选，字段名沿用旧的） */
  reflection?: { causeCodes: string[]; nextTime: string; at: number };
  diagnosis?: Diagnosis;
  hintLevelViewed: 0 | 1 | 2 | 3;
  core?: CoreSentence;
  status: MistakeStatus;
  srs: { step: number; nextReviewAt: number; consecutiveCorrect: number };
  reviews: Review[];
  variants: Variant[];
  /** 学生在录题时亲手改过的字段（AI 诊断回来不覆盖） */
  touched?: ('outcome' | 'type' | 'nodes' | 'difficulty' | 'mine')[];
  /** 变式题多次校验不一致，暂不出变式 */
  variantSkipped?: boolean;
}

export interface StoredImage {
  id: string;
  /** 所属错题的 id；作文、作文题的图也挂在这里（用作文 / 题目的 id） */
  mistakeId: string;
  blob: Blob;
  createdAt: number;
}

// ---------------- Phase 2：英语查词、单词本 ----------------
export type VocabLevel = '初中' | '必修' | '选必' | '课标外';
export interface DictCard {
  /** 查的原词（可能是变形或短语） */
  word: string;
  /** 原形（短语就是短语本身） */
  lemma: string;
  isPhrase: boolean;
  phonetic?: { uk?: string; us?: string };
  senses: { pos: string; zh: string }[];
  /** 只放适用的：plural / third / past / pp / ing / comparative / superlative */
  forms: Record<string, string>;
  derivatives: { word: string; pos: string; zh: string }[];
  collocations: { phrase: string; zh: string }[];
  confusables: { word: string; diff: string }[];
}
export interface DictCacheRow {
  /** 小写的原词 */
  key: string;
  card: DictCard;
  /** 句子 → 当前句子里的义项序号 */
  senseByContext: Record<string, number>;
  at: number;
}
export type VocabMode = '看词说义' | '看义拼写' | '原句挖空';
export const VOCAB_MODES: VocabMode[] = ['看词说义', '看义拼写', '原句挖空'];
export interface VocabContext {
  sentence: string;
  /** 句子里出现的那个词形（挖空用） */
  form: string;
  source?: string;
  addedAt: number;
}
export interface VocabEntry {
  lemma: string;
  card: DictCard;
  level: VocabLevel;
  contexts: VocabContext[];
  addedAt: number;
  topic?: string;
  srs: { step: number; nextReviewAt: number };
  reviews: { at: number; mode: VocabMode; correct: boolean; rating?: SelfRating }[];
}

// ---------------- Phase 2：作文批改 ----------------
export type EssaySubject = '语文' | '英语';
export type EssayTask = '语文作文' | '应用文' | '读后续写';
export const ESSAY_TASKS: Record<EssaySubject, EssayTask[]> = { 语文: ['语文作文'], 英语: ['应用文', '读后续写'] };
export interface EssayPrompt {
  id: string;
  subject: EssaySubject;
  task: EssayTask;
  title: string;
  /** 材料、题干、要求 */
  text: string;
  images: string[];
  tags: string[];
  createdAt: number;
}
export type AnnType = '错别字' | '病句' | '标点' | '用词' | '表达提升' | '逻辑' | '偏题' | '亮点';
export const ANN_TYPES: AnnType[] = ['错别字', '病句', '标点', '用词', '表达提升', '逻辑', '偏题', '亮点'];
export interface EssaySentence {
  text: string;
  /** 第几段（从 0 开始） */
  para: number;
}
export interface Annotation {
  /** 句子编号 */
  i: number;
  type: AnnType;
  /** 句子里的原文片段 */
  original: string;
  /** 替换 original 的片段（可空） */
  suggestion?: string;
  comment: string;
  /** 英语：语法错误类型（时态、主谓一致、冠词、介词…） */
  grammar?: string;
}
export interface EssayGrade {
  /** 各维度分（语文：内容 / 表达 / 发展；英语：总分档次） */
  scores: Record<string, number>;
  deductions: { rule: string; points: number }[];
  total: number;
  max: number;
  band?: string;
  overall: string;
  upgrades: string[];
  best?: { i: number; why: string };
  /** 字数（语文）或词数（英语），前端统计 */
  length: number;
  at: number;
}
export interface EssayDraft {
  version: number;
  images: string[];
  title: string;
  transcript: string;
  /** 校对页确认过（批改的唯一依据） */
  confirmed: boolean;
  sentences?: EssaySentence[];
  annotations?: Annotation[];
  grade?: EssayGrade;
  createdAt: number;
}
export interface Essay {
  id: string;
  promptId: string;
  subject: EssaySubject;
  task: EssayTask;
  drafts: EssayDraft[];
  teacherScore?: number;
  createdAt: number;
  updatedAt: number;
}
