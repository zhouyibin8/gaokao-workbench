import type { DraftStroke } from './noteInk';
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
export type ReviewKind = '知识检验' | '原题' | '变式' | '同类题' | '抽查' | '思路' | '补全';
export type SelfRating = '会' | '半会' | '不会';
export type VariantPlan = 'ai' | 'peer' | 'delay';
export type McqKind = '错选' | '漏选';
export interface GramCard {
  /** 句子，空的位置写 ___ */
  sentence: string;
  /** 括号里的提示词，如 vary */
  hint?: string;
  answer: string;
  /** 规则，如「非谓语：主动 → doing」 */
  rule?: string;
  /** 考点（时态 / 非谓语 / 词性转换…）；不填按 rule 自动判断 */
  cat?: string;
  cardId?: string;
}
export interface ReadingNote {
  /** 定位句：原文里答案所在的句子 */
  locator?: string;
  /** 证据定位：定位句在原文第几段（如「2」「第 3 段」） */
  para?: string;
  /** 证据定位：哪一题（题号，如「32」） */
  q?: string;
  /** 长难句拆解 */
  breakdown?: string;
  /** 同义替换：原文表述 ↔ 选项表述 */
  pairs?: { text: string; option: string }[];
}
export interface Triplet {
  macro: string;
  micro: string;
  symbol: string;
}
export interface FlowCard {
  cond: string;
  purpose: string;
  eq?: string;
  /** 生成的微卡片错题 id */
  cardId?: string;
}
export const ERROR_DIRS = ['偏大', '偏小', '无影响'] as const;
export interface ExperimentNote {
  /** 装置 / 电路模型（文字） */
  model?: string;
  /** 装置 / 电路草图（图片 id） */
  modelSketch?: string;
  /** 原理：依据的公式或规律 */
  principle?: string;
  /** 误差方向 */
  errorDir?: (typeof ERROR_DIRS)[number];
  /** 推导链：误差从哪来、怎么传到结果（一步一行） */
  chain?: string;
}
export interface AltSolution {
  /** 常规通法 / 我的解法要点 */
  normal: string;
  /** 考场快解：特殊值、极限、数形结合、二级结论… */
  quick: string;
  /** 快解省掉了哪一步 */
  saves: string;
  /** 什么条件下不能用 */
  limits: string;
  ai?: boolean;
}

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
  /** 计算大题：可选的「关键第一步」 */
  keyStep?: string;
  /** 草图（受力图、电路、过程示意，手写笔迹存成图片 id）：「草图 + 一句话」 */
  sketch?: string;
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
  /** 概念性错误的反驳文本：直觉 → 为什么不对 → 课本表述 */
  refute?: { intuition: string; why: string; textbook: string };
  at: number;
}

export interface Variant {
  receivedAt?: number;
  tutoring?: { question: string; text: string; at: number }[];
  stem: string;
  options?: string[];
  answer: string;
  solution: string;
  changed: string;
  verified: boolean;
  createdAt: number;
  /** 谁出的：AI（复习时自动出）/ 家长后台用 DeepSeek / Claude / 家长自己写。不填就是 AI */
  source?: VariantSource;
  /** 家长后台发来的题的 id（防止重复加） */
  pid?: string;
  /** 配图（images 表 id），题干里 [图1]、[图2]… 依次对应。家长后台插的图会传到私有仓库，iPad 收题时下载 */
  figures?: string[];
  /** 做过了（「变式待做」里主动做，或复习时做）：时间、对没对 */
  doneAt?: number;
  doneCorrect?: boolean;
  /** 她交的作答（照片 / 草稿板截图，images 表 id，挂在原题下） */
  work?: string[];
  workText?: string;
  /** 选择题她选的 */
  myChoice?: string[];
  /** AI 对照答案看她的过程 */
  aiCheck?: { correct: boolean; comment: string };
  /** 做错了另记成的新错题 id */
  spawned?: string;
  /** 做错了怎么记：和原题放一起（原题进今天复习）/ 另记新错题 / 两个都要 */
  filed?: '原题' | '新题' | '都要';
}
export type VariantSource = 'AI' | 'DeepSeek' | 'Claude' | 'ChatGPT' | '家长';

export interface Review {
  assisted?:boolean;
  at: number;
  kind: ReviewKind;
  /** 看答案前的把握度：会 = 有把握，半会 = 不太确定，不会 */
  selfRating?: SelfRating;
  correct: boolean;
  seconds?: number;
  /** 复习方式（解题 / 背诵） */
  track?: '解题' | '背诵';
  /** 重做过程（草稿板截图或照片，images 表 id） */
  workImage?: string;
  /** 「同类题」验证时做的是哪道历史错题 */
  peerId?: string;
  /** 看答案前回忆的核心一句话 */
  recall?: string;
  /** 逆向消退：这次自己写了最后几步 */
  faded?: number;
  /** AI 判卷的意见 */
  aiCheck?: { correct: boolean; comment: string };
}

export interface Mistake {
  corrected?: boolean;
  understanding?: Record<string, '懂' | '不懂' | '不确定'>;
  tutoring?: {question:string; text:string; at:number}[];
  studyGroup?: string;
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
  answerKey: { origin?: '照片转写'|'手动录入'|'AI 推算'; confirmed?:boolean; choice?: string[]; markdown?: string; status: '已录入' | '稍后补' };
  /** 课程目录节点 id（网课的课次/题型/模型） */
  nodeIds: string[];
  questionTypeId?: string;
  difficulty?: number;
  /** nextTime：学生的一句话总结（可选，字段名沿用旧的） */
  reflectionSkippedAt?: number;
  reflection?: { causeCodes: string[]; nextTime: string; at: number };
  diagnosis?: Diagnosis;
  hintLevelViewed: 0 | 1 | 2 | 3;
  core?: CoreSentence;
  status: MistakeStatus;
  srs: { step: number; nextReviewAt: number; consecutiveCorrect: number };
  reviews: Review[];
  variants: Variant[];
  /** 整页批改时看过的讲解和追问（Markdown） */
  sheetExplain?: string;
  /** 学生在录题时亲手改过的字段（AI 诊断回来不覆盖） */
  touched?: ('outcome' | 'type' | 'nodes' | 'difficulty' | 'mine')[];
  /** 变式题多次校验不一致，暂不出变式 */
  variantSkipped?: boolean;
  /** 复习方式；不填按科目和错因推断（srs.defaultTrack） */
  track?: '解题' | '背诵';
  /** 语文 / 英语轻量模式下，这道题仍加入每日复习（按背诵方式，不出变式） */
  inReview?: boolean;
  /** 由变式题做错另记的新错题：原题 id 和那道变式的 pid */
  keepOriginalCapture?: boolean;
  fromVariant?: { mistakeId?: string; pid: string; sources?: { kind: 'mistake' | 'note'; id: string; title: string }[] };
  /** 学生标记「题目疑有误」的变式题（题干开头） */
  variantFlags?: string[];
  /** 旧版：错题笔记原来存在这里，现在搬进 Notes（id mn_错题id），打开应用时自动搬，见 lib/kb.ts */
  note?: MistakeNote;
  /**
   * 掌握前的最后一关怎么验：ai = AI 出变式题；peer = 错题库里同知识点的另一道题；delay = 隔 14 天独立重做原题。
   * 不填按题目自动选：强依赖配图的题默认 peer（找不到就 delay），其他 ai。
   */
  variantPlan?: VariantPlan;
  /** 多选题：错选（选了错项，0 分）还是漏选（没选全，部分分）。不填按我的选择和答案自动判断 */
  mcqKind?: McqKind;
  /** 错选时记一个反例：错的那个选项为什么不成立（进「反例库」） */
  counterexample?: string;
  /** 「只写破题思路」快刷：解题类大题复习时，思路抽测和完整重做交替。不填按题目自动判断 */
  ideaDrill?: boolean;
  /** 语文选择题：错选项用了哪种设误陷阱 */
  traps?: string[];
  /** 语文主观题：漏掉的踩点维度 */
  dimMissed?: string[];
  /** 化学流程题拆出的微卡片（条件 → 目的 → 方程式），每张对应一道「微卡片」错题 */
  flowCards?: FlowCard[];
  /** 英语语法填空题拆出的卡片 */
  gramCards?: GramCard[];
  /** 英语阅读：定位句、长难句拆解、同义替换对 */
  reading?: ReadingNote;
  /** 这道题是哪道流程题拆出来的微卡片（背诵复习，不复盘、不出变式） */
  microOf?: string;
  /** 课本划线做的挖空卡：出自哪本书哪一页（复习时打字填空） */
  tbCloze?: { bookId: string; pdf: number; label: string };
  /** 实验题要点（物理、化学实验题） */
  experiment?: ExperimentNote;
  /** 化学三重表征（Johnstone）：宏观现象 / 微观粒子 / 符号表达 */
  triplet?: Triplet;
  /** 逆向消退：连续做错两次后，给出解析前面的步骤，只写最后 fade 步；做对一次多写一步，写满整题后恢复完整重做 */
  fade?: number;
  /** 一题多解：常规通法 vs 考场快解（数学、物理） */
  altSolution?: AltSolution;
  /** 复习聚焦：复习时只做这一部分（如「只重做第(3)问」「只列第一步方程」） */
  reviewFocus?: string;
  /** 大题分段复习：已经掌握的小问（如 ["1","2"]），以后复习只做还没掌握的 */
  partsDone?: string[];
  /** 生物：拆好的过程步骤（按正确顺序），复习时打乱了排回来 */
  steps?: string[];
  /** 回收站：删除时间（30 天后彻底删除） */
  deletedAt?: number;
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
export type VocabMode = '看词说义' | '看义拼写' | '原句挖空' | '搭配挖空';
export const VOCAB_MODES: VocabMode[] = ['看词说义', '看义拼写', '原句挖空', '搭配挖空'];
/** 单词自评多一档「慢」：认识，但反应慢、不够熟练 */
export type VocabRating = SelfRating | '慢';
/** 拼写错在哪：漏字母 / 多字母 / 字母顺序 / 双写 / 元音 / 写错字母 / 词形 / 其他 */
export type SpellErr = '漏字母' | '多字母' | '字母顺序' | '双写' | '元音' | '写错字母' | '词形' | '其他';
export interface SrsTrack {
  step: number;
  nextReviewAt: number;
}
export interface VocabContext {
  sentence: string;
  /** 句子里出现的那个词形（挖空用） */
  form: string;
  source?: string;
  /** 这句里用的是第几个义项（查词时 AI 判断的） */
  sense?: number;
  addedAt: number;
}
export interface VocabEntry {
  lemma: string;
  card: DictCard;
  level: VocabLevel;
  contexts: VocabContext[];
  addedAt: number;
  topic?: string;
  /** 自己加的标签，如「熟词生义」；「不是熟词生义」表示手动取消了自动判断 */
  tags?: string[];
  /** 整个词的复习时间（= 各义项里最早到期的那个） */
  srs: SrsTrack;
  /** 按词义收藏：每个收藏的义项（senses 的序号）单独记掌握状态。老数据没有，按 srs 算第一个义项 */
  senseSrs?: Record<string, SrsTrack>;
  reviews: { at: number; mode: VocabMode; correct: boolean; rating?: VocabRating; sense?: number; err?: SpellErr; typed?: string; answer?: string }[];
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
  /** 读后续写：阅读原文（拍照转写或粘贴） */
  passage?: string;
  /** 读后续写：两段的段首句 */
  openers?: string[];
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
  /** 学生针对这条批注改写了这句，AI 单句重批的结果 */
  rewrite?: { text: string; fixed: boolean; newIssue?: string; comment: string; better?: string; at: number };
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
  /** 读后续写各维度的一句话点评（分数在 scores 里，每项 5 分） */
  dimNotes?: Record<string, string>;
  /** 字数（语文）或词数（英语），前端统计 */
  length: number;
  at: number;
}
export interface EssayDraft {
  keepOriginalCapture?: boolean;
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
  /** 老师扣分 / 加分但 AI 没看准的地方（一两句，用来校准以后的批改） */
  teacherNote?: string;
  createdAt: number;
  updatedAt: number;
}

// ---------------- Phase 3：考试、笔记、报告 ----------------
export const EXAM_KINDS = ['周测', '月考', '联考', '期中', '期末', '模考', '其他'] as const;
export type ExamKind = (typeof EXAM_KINDS)[number];
export const EXAM_SUBJECTS = ['语文', '数学', '英语', '物理', '化学', '生物'] as const;
export type ExamSubject = (typeof EXAM_SUBJECTS)[number];
export interface ExamScore {
  score: number;
  full: number;
  /** 赋分（化学、生物等再选科目，可选） */
  assigned?: number;
  classRank?: number;
  gradeRank?: number;
}
export interface Exam {
  id: string;
  name: string;
  /** YYYY-MM-DD */
  date: string;
  kind: ExamKind;
  scores: Partial<Record<ExamSubject, ExamScore>>;
  /** 总分：不填就按各科（有赋分用赋分）加起来 */
  total?: number;
  totalFull?: number;
  classRank?: number;
  gradeRank?: number;
  classSize?: number;
  gradeSize?: number;
  note?: string;
  createdAt: number;
  updatedAt: number;
}

export type NoteSubject = '数学' | '物理' | '化学' | '生物' | '英语' | '语文';
export interface Note {
  extraNodeIds?: string[];
  archivedSources?: string[];
  mergedFrom?: {id:string; nodeId?:string; mistakeId?:string; virtual:boolean}[];
  studyGroup?: string;
  previousTitles?: string[];
  id: string;
  subject: NoteSubject;
  /** 生物：节；英语：话题词汇 / 语法专题 / 写作素材 / 高频错误；语文：文言 / 古诗鉴赏 / 默写易错字 / 作文素材 / 语言文字运用 */
  category: string;
  title: string;
  markdown: string;
  /** AI 草稿 → 学生改过后变成「已修改」 */
  status: 'AI 草稿' | '已修改';
  aiMarkdown?: string;
  /** 生成时用到的错题 id */
  fromMistakes?: string[];
  /** 生物：课本 / 联网来源 */
  sources?: WebSource[];
  /** 插入的图片、手写、文件页（images 表 id，markdown 里写 ![](img:id)） */
  images?: string[];
  /** 主动保存的复习草稿图片；独立于正文、正式推导。 */
  scratchImages?: string[];
  /** 保存在原文上的笔迹，按原文版式区分。 */
  annotations?: Record<string, DraftStroke[]>;
  /** 挂在知识树哪个节点 / 专题下（课表节点 id 或 tp: 专题 id） */
  nodeId?: string;
  /** 错题自己的笔记（id 固定是 mn_错题id）：标题是这道题的核心一句话、知识点跟着这道题，都不用自己填 */
  mistakeId?: string;
  /** 图片遮挡复习：图片 id → 遮挡框 [x, y, w, h]（占图片宽高的比例 0–1） */
  masks?: Record<string, MaskRect[]>;
  /** 间隔复习（自己点「加入复习」或第一次画遮挡时加入） */
  review?: NoteReview;
  /** AI 识别出的图片文字，只用来搜索（图片 id → 文字） */
  imageText?: Record<string, string>;
  createdAt: number;
  updatedAt: number;
}

export type MaskRect = [number, number, number, number];
export type NoteRating = '记得' | '模糊' | '忘了';
export interface NoteReview {
  step: number;
  nextReviewAt: number;
  history: { at: number; rating: NoteRating }[];
}

export interface ReportRow {
  /** '日报:2026-12-22' / '周报:2026-12-21'（周一） */
  key: string;
  kind: '日报' | '周报';
  markdown: string;
  advice?: string;
  createdAt: number;
  /** 上传到私有仓库（发邮件）的时间 */
  uploadedAt?: number;
  /** 学生看过 */
  seenAt?: number;
}

export interface MistakeNote {
  markdown: string;
  /** 笔记里引用的图片 id（存在 images 表，mistakeId 是这道题） */
  images: string[];
  updatedAt: number;
}

/**
 * 快拍收件箱：做完题连拍几张先扔进来，后台转写题目 + 预诊断，分类和复盘留到以后集中整理。
 * m 是一份录题草稿（照片在 images 表，mistakeId = m.id），整理时原样交给录题页。
 */
export interface InboxItem {
  id: string;
  createdAt: number;
  /** 新拍 → 转写中 → 待整理；失败可以重试 */
  state: '排队' | '处理中' | '待整理' | '失败';
  /** 进行到哪一步：转写题目 / AI 预诊断 */
  step?: string;
  error?: string;
  m: Mistake;
}
