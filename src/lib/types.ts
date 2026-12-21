import type { Subject } from './curriculum/outline';
export type { Subject };

export type MistakeSubject = '数学' | '物理' | '化学' | '生物';
export const MISTAKE_SUBJECTS: MistakeSubject[] = ['数学', '物理', '化学', '生物'];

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
  mistakeId: string;
  blob: Blob;
  createdAt: number;
}
