/**
 * 英语查词（SPEC 6.1）：
 *  - <LookupArea> 包住的英文，点一个单词就出查词卡片；
 *  - 长按拖选几个词，出现「查短语」按钮；
 *  - 卡片底部「加入单词本」，同时保存原句和出处。
 * 不给每个词包 span（会打乱公式和排版），而是点的时候用 caretRangeFromPoint 找到点中的词。
 */
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { db } from '../lib/db';
import { loadTbVocab, locLabel, pepLocs, tbInfo, type TbInfo, type TbVocab } from '../lib/tbvocab';
import { bookLabel, pageLabel, textbookExamples, type Example } from '../lib/textbook';
import TbPageSheet from './TbPageSheet';
import { addToVocab, dropSense, FORM_LABELS, isRareSense, lookup, normWord, sentenceForLookup, senseTracks, speak, wordFamily, type LookupResult } from '../lib/dict';
import { explainError } from '../lib/llm';
import { useLive } from '../lib/mistakes';
import { useClipContext } from '../lib/clip';
import type { DictCard, VocabEntry, VocabLevel } from '../lib/types';

const WORD = /[A-Za-z'’-]/;
const LEVEL_TONE: Record<VocabLevel, string> = { 初中: 'lv-junior', 必修: 'lv-required', 选必: 'lv-elective', 课标外: 'lv-out' };

function caretAt(x: number, y: number): { node: Node; offset: number } | null {
  const d = document as Document & { caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null };
  if (d.caretPositionFromPoint) {
    const p = d.caretPositionFromPoint(x, y);
    return p ? { node: p.offsetNode, offset: p.offset } : null;
  }
  const r = document.caretRangeFromPoint?.(x, y);
  return r ? { node: r.startContainer, offset: r.startOffset } : null;
}

/** 点到的那个块（段落、句子、列表项）里的全文，以及点中位置在全文里的偏移 */
function blockText(node: Node, offset: number, root: HTMLElement): { text: string; at: number } {
  let block = node.parentElement;
  while (block && block !== root && !/^(P|LI|TD|BLOCKQUOTE|H\d|DIV)$/.test(block.tagName) && !block.classList.contains('lk-block')) block = block.parentElement;
  const el = block || root;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => (n.parentElement?.closest('.katex, .no-lookup') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT),
  });
  let text = '';
  let at = -1;
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n === node) at = text.length + offset;
    text += n.textContent || '';
  }
  return { text, at: at < 0 ? 0 : at };
}

/** 包含位置 at 的那一句（按 . ! ? 和换行切） */
export function sentenceAround(text: string, at: number): string {
  const isEnd = (i: number) => /[.!?\n]/.test(text[i]) && (i + 1 >= text.length || /[\s"”’)]/.test(text[i + 1]));
  let s = at;
  while (s > 0 && !isEnd(s - 1)) s--;
  let e = at;
  while (e < text.length && !isEnd(e)) e++;
  return text.slice(s, Math.min(text.length, e + 1)).replace(/\s+/g, ' ').trim();
}

/** 单词在 text 里 at 位置：向两边扩展成整个词 */
export function wordAround(text: string, at: number): string {
  let s = at;
  let e = at;
  while (s > 0 && WORD.test(text[s - 1])) s--;
  while (e < text.length && WORD.test(text[e])) e++;
  return normWord(text.slice(s, e));
}

interface Query {
  word: string;
  sentence: string;
}

/**
 * 包住的英文：点单词 / 拖选短语就查词。
 * 给了 onPick 就不自己开卡片，而是交给调用方（查词卡里再用它继续查词，往上叠一层）。
 */
export function LookupArea({
  children,
  source,
  className = '',
  onPick,
}: {
  children: ReactNode;
  source?: string;
  className?: string;
  onPick?: (word: string, sentence: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState<Query | null>(null);
  const [sel, setSel] = useState<{ text: string; sentence: string; x: number; y: number } | null>(null);
  const open = (word: string, sentence: string) => {
    if (onPick) onPick(word, sentence);
    else setQ({ word, sentence });
  };

  // 拖选短语：选区落在本区域内、是 1–6 个英文词时，出「查短语」按钮
  useEffect(() => {
    const onSel = () => {
      const s = window.getSelection();
      const root = ref.current;
      if (!s || s.isCollapsed || !root || !s.anchorNode || !root.contains(s.anchorNode)) return setSel(null);
      const text = normWord(s.toString());
      const words = text.split(' ').filter(Boolean);
      if (!text || words.length > 6 || !/^[A-Za-z][A-Za-z' -]*$/.test(text)) return setSel(null);
      const r = s.getRangeAt(0).getBoundingClientRect();
      const b = blockText(s.anchorNode, s.anchorOffset, root);
      setSel({ text, sentence: sentenceAround(b.text, b.at), x: r.left + r.width / 2, y: r.bottom });
    };
    document.addEventListener('selectionchange', onSel);
    return () => document.removeEventListener('selectionchange', onSel);
  }, []);

  const onClick = (e: MouseEvent) => {
    const t = e.target as HTMLElement;
    if (t.closest('button, a, input, textarea, canvas, .katex, .no-lookup, .mt-edit')) return;
    const s = window.getSelection();
    if (s && !s.isCollapsed) return;
    const c = caretAt(e.clientX, e.clientY);
    const root = ref.current;
    if (!c || !root || c.node.nodeType !== Node.TEXT_NODE || !root.contains(c.node)) return;
    const b = blockText(c.node, c.offset, root);
    // 点在词尾后面一点也算这个词
    let at = b.at;
    if (!WORD.test(b.text[at] || '') && WORD.test(b.text[at - 1] || '')) at -= 1;
    if (!WORD.test(b.text[at] || '')) return;
    const word = wordAround(b.text, at);
    if (!word || !/[A-Za-z]{2,}/.test(word)) return;
    open(word, sentenceAround(b.text, at));
  };

  return (
    <div ref={ref} className={`lookup-area ${className}`} onClick={onClick}>
      {children}
      {sel && (
        <button
          className="lk-sel-btn"
          style={{ left: Math.max(8, Math.min(window.innerWidth - 180, sel.x - 80)), top: Math.min(window.innerHeight - 60, sel.y + 10) }}
          onMouseDown={(e) => e.preventDefault()}
          onClick={(e) => {
            e.stopPropagation();
            open(sel.text, sel.sentence);
            window.getSelection()?.removeAllRanges();
            setSel(null);
          }}
        >
          🔍 查「{sel.text.length > 24 ? sel.text.slice(0, 24) + '…' : sel.text}」
        </button>
      )}
      {!onPick && q && <DictSheet key={`${q.word}|${q.sentence}`} word={q.word} sentence={q.sentence} source={source} onClose={() => setQ(null)} />}
    </div>
  );
}

export function DictSheet({ word, sentence, source, onClose, depth = 0 }: { word: string; sentence: string; source?: string; onClose: () => void; depth?: number }) {
  const [r, setR] = useState<LookupResult | null>(null);
  const [err, setErr] = useState('');
  const [ms, setMs] = useState(0);
  const lemma = r?.card.lemma.toLowerCase();
  // 在查词卡里划选（搭配、例句）摘进 Note：默认英语「话题词汇」
  useClipContext({ subject: '英语', hint: '话题词汇', source: { label: `查词 · ${word}` } }, [word]);
  const inBook = useLive<VocabEntry | undefined>(() => (lemma ? db.vocab.get(lemma) : undefined), [lemma]);
  const [added, setAdded] = useState(false);

  useEffect(() => {
    let alive = true;
    const t0 = performance.now();
    lookup(word, sentence, (n) => alive && setR((cur) => (cur ? { ...cur, sense: n } : cur)))
      .then((x) => {
        if (!alive) return;
        setR(x);
        setMs(Math.round(performance.now() - t0));
      })
      .catch((e) => alive && setErr(explainError(e)));
    return () => {
      alive = false;
    };
  }, [word, sentence]);

  const hasCtx = !!inBook?.contexts.some((c) => c.sentence === sentence);
  const saved = new Set(inBook ? senseTracks(inBook).map((t) => t.sense) : []);
  // 卡里还有不认识的词：点它再查一张，往上叠一层（✕ 或点空白处关掉这一层，回到上一张卡）
  const [stack, setStack] = useState<Query[]>([]);
  const push = (w: string, sent: string) => {
    const word2 = w.trim();
    if (!word2) return;
    setStack((s) => [...s, { word: word2, sentence: sentenceForLookup(sent) }]);
  };
  const c = r?.card;
  return (
    <div className="sheet-backdrop dict-backdrop" onClick={onClose}>
      <div className="sheet dict" onClick={(e) => e.stopPropagation()}>
        {!r && !err && (
          <p className="muted">
            <span className="spinner" /> 查「{word}」…
          </p>
        )}
        {err && <p className="err">{err}</p>}
        {c && r && (
          <>
            <LookupArea className="dict-body" source={source} onPick={push}>
              <div className="dict-head">
                <div>
                  <b className="dict-word no-lookup">{c.lemma}</b>
                  {c.lemma.toLowerCase() !== word.toLowerCase() && <span className="muted small"> ← {word}</span>}
                  <span className={`badge ${LEVEL_TONE[r.level]}`}>{r.level}</span>
                  {sentence && isRareSense(r.level, r.sense) && (
                    <span className="badge rare-sense" title="常见词，但这句里用的不是最常见的意思">
                      熟词生义
                    </span>
                  )}
                </div>
                <button className="ghost small" onClick={onClose} aria-label="关闭">
                  ✕
                </button>
              </div>
              <DictPhonetics card={c} />
              <ol className="dict-senses">
                {c.senses.map((s, i) => (
                  <li key={i} className={r.sense === i && sentence ? 'hit' : ''}>
                    <span className="pos">{s.pos}</span> {s.zh}
                    {r.sense === i && sentence && <span className="hit-tag">本句</span>}
                    {c.senses.length > 1 && (
                      <button
                        className={`ghost small sense-star ${saved.has(i) ? 'on' : ''}`}
                        aria-label={saved.has(i) ? `取消收藏第 ${i + 1} 个意思` : `收藏第 ${i + 1} 个意思`}
                        title={saved.has(i) ? '已收藏这个意思（单独复习）。点一下取消' : '只收藏这个意思，单独记掌握状态'}
                        onClick={async () => {
                          if (saved.has(i)) {
                            if (inBook && saved.size > 1) await db.vocab.put(dropSense(inBook, i));
                            return;
                          }
                          await addToVocab(c, r.level, r.sense === i && sentence ? { sentence, form: word, source, sense: i } : { sense: i, source });
                        }}
                      >
                        {saved.has(i) ? '★' : '☆'}
                      </button>
                    )}
                  </li>
                ))}
              </ol>
              {c.senses.length > 1 && <p className="muted small" style={{ margin: '-4px 0 6px' }}>☆ 按词义收藏：一个词的几个意思分开记、分开复习。{inBook ? `已收 ${saved.size} 个意思` : ''}</p>}
              {r.sense === undefined && sentence && <p className="muted small">判断本句用的是哪个意思…</p>}
              <DictExtras card={c} word={word} onPick={(w) => push(w, '')} />
              {sentence && <blockquote className="dict-ctx">{highlight(sentence, word)}</blockquote>}
              <div className="row wrap" style={{ justifyContent: 'space-between' }}>
                <button
                  className="primary"
                  disabled={(!!inBook && (hasCtx || !sentence)) || added}
                  onClick={async () => {
                    await addToVocab(c, r.level, sentence ? { sentence, form: word, source, sense: r.sense } : undefined);
                    setAdded(true);
                  }}
                >
                  {inBook ? (hasCtx || !sentence || added ? '✓ 已在单词本' : '＋ 把这句也存进单词本') : added ? '✓ 已加入' : '＋ 加入单词本'}
                </button>
                <span className="muted small">{r.cached ? '缓存 · 即时' : `${(ms / 1000).toFixed(1)} 秒`}</span>
              </div>
            </LookupArea>
            {depth === 0 && (
              <p className="muted small" style={{ margin: 0 }}>
                词卡里不认识的词，点一下就能接着查。
              </p>
            )}
          </>
        )}
        {stack.map((q, i) => (
          <DictSheet key={`${q.word}|${i}`} word={q.word} sentence={q.sentence} source={source} depth={depth + 1} onClose={() => setStack((s) => s.slice(0, i))} />
        ))}
      </div>
    </div>
  );
}

/** 音标 + 发音（查词卡和单词本共用） */
export function DictPhonetics({ card: c }: { card: DictCard }) {
  if (!(c.phonetic?.uk || c.phonetic?.us || !c.isPhrase)) return null;
  return (
    <div className="row wrap dict-ph">
      {c.phonetic?.uk && <span>英 /{c.phonetic.uk}/</span>}
      <button className="chip" onClick={() => speak(c.lemma, 'uk')}>
        🔊 英
      </button>
      {c.phonetic?.us && <span>美 /{c.phonetic.us}/</span>}
      <button className="chip" onClick={() => speak(c.lemma, 'us')}>
        🔊 美
      </button>
    </div>
  );
}

/** 词义下面的部分：词形、词族、搭配、易混、课本例句（查词卡和单词本共用，内容完全一样） */
export function DictExtras({ card: c, word, onPick }: { card: DictCard; word?: string; onPick: (w: string) => void }) {
  const w = word || c.lemma;
  return (
    <>
      {Object.keys(c.forms || {}).length > 0 && (
        <div className="dict-sec">
          <span className="muted small">词形</span>
          <div className="row wrap">
            {Object.entries(c.forms).map(([k, v]) => (
              <span key={k} className="kv">
                <i>{FORM_LABELS[k] || k}</i> {v}
              </span>
            ))}
          </div>
        </div>
      )}
      {(c.derivatives?.length || 0) > 0 && <FamilySection card={c} onPick={onPick} />}
      {(c.collocations?.length || 0) > 0 && (
        <div className="dict-sec">
          <span className="muted small">搭配</span>
          <ul className="plain">
            {c.collocations.map((x) => (
              <li key={x.phrase}>
                <b>{x.phrase}</b> {x.zh}
              </li>
            ))}
          </ul>
        </div>
      )}
      {(c.confusables?.length || 0) > 0 && (
        <div className="dict-sec">
          <span className="muted small">易混</span>
          <ul className="plain">
            {c.confusables.map((x) => (
              <li key={x.word}>
                <b>{x.word}</b> {x.diff}
              </li>
            ))}
          </ul>
        </div>
      )}
      <TextbookSection lemma={c.lemma} word={w} forms={[c.lemma, w, ...Object.values(c.forms || {})]} phrase={c.isPhrase} />
    </>
  );
}

/** 词族：原词和派生词按名词 / 动词 / 形容词 / 副词排在一起；单词本里有的打 ✓，点词查它 */
function FamilySection({ card, onPick }: { card: DictCard; onPick: (w: string) => void }) {
  const fam = wordFamily(card);
  const words = fam.flatMap((g) => g.words.map((w) => w.word.toLowerCase()));
  const have = useLive(() => db.vocab.bulkGet(words), [words.join('|')]);
  const inBook = new Set((have || []).filter(Boolean).map((v) => v!.lemma));
  return (
    <div className="dict-sec family">
      <span className="muted small">词族（同一个词根的名词、动词、形容词放在一起记）</span>
      <table className="family-t">
        <tbody>
          {fam.map((g) => (
            <tr key={g.pos}>
              <th>{g.pos}</th>
              <td>
                {g.words.map((w) => (
                  <span key={w.word} className={`kv fam-w ${w.self ? 'self' : ''}`}>
                    {w.self ? (
                      <b>{w.word}</b>
                    ) : (
                      <button className="linkish no-lookup" onClick={() => onPick(w.word)} title={`查 ${w.word}`}>
                        <b>{w.word}</b>
                      </button>
                    )}{' '}
                    {w.zh}
                    {!w.self && inBook.has(w.word.toLowerCase()) && <span className="ok-text small"> ✓已在单词本</span>}
                  </span>
                ))}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function highlight(sentence: string, word: string): ReactNode {
  const i = sentence.toLowerCase().indexOf(word.toLowerCase());
  if (i < 0) return sentence;
  return (
    <>
      {sentence.slice(0, i)}
      <mark>{sentence.slice(i, i + word.length)}</mark>
      {sentence.slice(i + word.length)}
    </>
  );
}

/** 课本：各版本单词表里的位置、课本词频、课本原句（导入了英语课本包时） */
function TextbookSection({ lemma, word, forms, phrase }: { lemma: string; word: string; forms: string[]; phrase: boolean }) {
  const [info, setInfo] = useState<{ t: TbVocab; i: TbInfo | null } | null>(null);
  const [ex, setEx] = useState<Example[] | null>(null);
  const [open, setOpen] = useState<Example | null>(null);
  const formsKey = forms.join('|');
  useEffect(() => {
    let alive = true;
    loadTbVocab()
      .then(async (t) => alive && setInfo({ t, i: await tbInfo(lemma, word) }))
      .catch(() => alive && setInfo(null));
    textbookExamples(phrase ? [lemma] : forms, 3)
      .then((x) => alive && setEx(x))
      .catch(() => alive && setEx([]));
    return () => {
      alive = false;
    };
  }, [lemma, word, formsKey, phrase]); // eslint-disable-line react-hooks/exhaustive-deps
  const e = info?.i?.entry;
  if (!info?.i && !ex?.length) return null;
  return (
    <div className="dict-sec tb-sec">
      <span className="muted small">课本</span>
      {info?.i && (
        <p className="small" style={{ margin: '2px 0' }}>
          {e ? (
            <>
              <b>{e.nv}</b>/{info.t.versions.length} 个版本的单词表有 ·{' '}
              {pepLocs(info.t, e).length ? <>人教版 <b>{pepLocs(info.t, e).join('、')}</b></> : <span className="muted">不在人教版单词表</span>}
            </>
          ) : (
            <span className="muted">不在高中各版本单词表（多是初中词）</span>
          )}
          {' · '}课本里出现：人教 {info.i.pep} 次 / 全部 {info.i.all} 次{info.i.rank ? `（第 ${info.i.rank} 位）` : ''}
        </p>
      )}
      {e && e.locs.some((l) => l.v !== 0) && (
        <details className="small">
          <summary className="muted">其他版本</summary>
          {e.locs
            .filter((l) => l.v !== 0)
            .map((l) => locLabel(info!.t, l))
            .join(' · ')}
        </details>
      )}
      {ex && ex.length > 0 && (
        <ul className="plain tb-ex">
          {ex.map((x, i) => (
            <li key={i}>
              {highlight(x.sentence, forms.find((f) => x.sentence.toLowerCase().includes(f.toLowerCase())) || word)}{' '}
              <button className="linkish small no-lookup" onClick={() => setOpen(x)}>
                {bookLabel(x.book)} {pageLabel(x.page)}
              </button>
            </li>
          ))}
        </ul>
      )}
      {open && <TbPageSheet bookId={open.book.id} pdf={open.page.pdf} terms={forms.map((f) => f.toLowerCase())} onClose={() => setOpen(null)} />}
    </div>
  );
}
