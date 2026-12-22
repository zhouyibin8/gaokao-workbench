/**
 * 课本词表（公开数据，只有词、位置、次数）：8 个版本高中英语书后单词表合并 + 课本词频。
 * data/vocab/textbook-vocab.json 由 scripts/build_textbook_vocab.py 生成；查词时才加载。
 */
export interface TbLoc {
  v: number;
  b: number;
  /** 单元号；"W" = Welcome Unit；"" = 只在总词汇表里 */
  u: string;
}
export interface TbWord {
  w: string;
  /** 人教版课本里出现的次数（按词元） */
  pep: number;
  /** 全部版本课本里出现的次数 */
  all: number;
  /** 出现在几个版本的单词表里 */
  nv: number;
  locs: TbLoc[];
}
export interface TbVocab {
  versions: string[];
  books: string[];
  words: TbWord[];
  byWord: Map<string, TbWord>;
  /** 课本词频（词元）前 6000：[lemma, 人教版次数, 全部次数] */
  textTop: [string, number, number][];
  rank: Map<string, number>;
  tokens: Record<string, number>;
  bookCounts: Record<string, number>;
}

let loading: Promise<TbVocab> | null = null;

export function loadTbVocab(): Promise<TbVocab> {
  if (!loading)
    loading = import('../../data/vocab/textbook-vocab.json').then((m) => {
      const d = m.default as unknown as {
        versions: string[];
        books: string[];
        words: [string, number, number, number, string][];
        textTop: [string, number, number][];
        tokens: Record<string, number>;
        bookCounts: Record<string, number>;
      };
      const words: TbWord[] = d.words.map(([w, pep, all, nv, loc]) => ({
        w,
        pep,
        all,
        nv,
        locs: loc
          ? loc.split(';').map((s) => {
              const [v, b, u] = s.split('.');
              return { v: Number(v), b: Number(b), u: u || '' };
            })
          : [],
      }));
      return {
        versions: d.versions,
        books: d.books,
        words,
        byWord: new Map(words.map((x) => [x.w.toLowerCase(), x])),
        textTop: d.textTop,
        rank: new Map(d.textTop.map(([l], i) => [l, i + 1])),
        tokens: d.tokens,
        bookCounts: d.bookCounts,
      };
    });
  return loading;
}

export function locLabel(t: Pick<TbVocab, 'versions' | 'books'>, l: TbLoc, withVersion = true): string {
  const unit = l.u === 'W' ? ' Welcome' : l.u ? ` U${l.u}` : '';
  return `${withVersion ? t.versions[l.v].replace(/版$/, '') + ' ' : ''}${t.books[l.b]}${unit}`;
}

export interface TbInfo {
  entry?: TbWord;
  rank?: number;
  pep: number;
  all: number;
}

/** 查词卡片用：先按原形找，再按查的词形找 */
export async function tbInfo(lemma: string, word: string): Promise<TbInfo | null> {
  const t = await loadTbVocab();
  const l = lemma.toLowerCase();
  const entry = t.byWord.get(l) || t.byWord.get(word.toLowerCase());
  const top = t.textTop.find(([x]) => x === l);
  const rank = t.rank.get(l);
  if (!entry && !top) return null;
  return { entry, rank, pep: entry?.pep ?? top?.[1] ?? 0, all: entry?.all ?? top?.[2] ?? 0 };
}

/** 人教版单词表里的位置（如「必修1 U2」）；不在人教版单词表时为空 */
export function pepLocs(t: Pick<TbVocab, 'versions' | 'books'>, e: TbWord): string[] {
  return e.locs.filter((l) => l.v === 0).map((l) => locLabel(t, l, false));
}

/** 导出 CSV（Excel 能直接打开：带 BOM） */
export function toCSV(t: TbVocab, words: TbWord[]): string {
  const esc = (s: string | number) => (/[",\n]/.test(String(s)) ? `"${String(s).replace(/"/g, '""')}"` : String(s));
  const rows = [['单词/短语', '出现在几个版本的单词表', '人教版课本词频', '全部版本课本词频', '课本词频排名', '人教版位置', '其他版本位置']];
  for (const x of words)
    rows.push([
      x.w,
      String(x.nv),
      String(x.pep),
      String(x.all),
      String(t.rank.get(x.w.toLowerCase()) ?? ''),
      pepLocs(t, x).join(' '),
      x.locs
        .filter((l) => l.v !== 0)
        .map((l) => locLabel(t, l))
        .join(' '),
    ]);
  return '\ufeff' + rows.map((r) => r.map(esc).join(',')).join('\n');
}

/**
 * 课本高频词里默认隐藏的「没有意义的词」：冠词、代词、介词、连词、助动词、数词、缩写残片等。
 * 大部分本来就是初中词，这里补上初中词表里没有的残片（'s 拆出来的 s、ll、ve…）。数据本身不删。
 */
export const FUNCTION_WORDS = new Set(
  (
    'a an the this that these those i me my mine you your yours he him his she her hers it its we us our ours they them their theirs ' +
    'myself yourself himself herself itself ourselves themselves one ones who whom whose which what where when why how ' +
    'and or but nor so yet if then than because as while though although unless until since whether ' +
    'of in on at to for from by with about into onto over under up down out off through after before between among against during without within ' +
    'be am is are was were been being do does did done have has had having will would shall should can could may might must ' +
    'not no yes very too also just only there here all any some each every both either neither such own same other another more most much many ' +
    's t ll ve re d m o n x mr mrs ms dr st etc ok oh eh ah um ' +
    'zero one two three four five six seven eight nine ten first second third ' +
    // 课本里的语法术语和练习指令（Ex. / tick / blank…），不是要背的词
    'verb verb-ing verb-ed noun adjective adverb adverbial pronoun preposition conjunction clause phrase tense passive infinitive ' +
    'predicative attributive participle gerund structure base tip tips blank underline tick bracket workbook section para ex sb sth etc eg ie vs ing ed'
  ).split(/\s+/),
);
/**
 * 默认隐藏的「非词」：既不在课标词表、也不在任何版本书后单词表里的词元——
 * 多半是人名地名（Beijing、John）或词形还原的残片（thinke、playe），对背单词没有用。
 */
export function isNoiseWord(_w: string, inWordList: boolean, inCurriculum: boolean): boolean {
  return !inWordList && !inCurriculum;
}
export const TB_HIDDEN_KEY = 'tbHiddenWords';
