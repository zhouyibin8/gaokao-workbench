/**
 * 英语查词（SPEC 6.1）：
 *  - <LookupArea> 包住的英文，点一个单词就出查词卡片；
 *  - 长按拖选几个词，出现「查短语」按钮；
 *  - 卡片底部「加入单词本」，同时保存原句和出处。
 * 不给每个词包 span（会打乱公式和排版），而是点的时候用 caretRangeFromPoint 找到点中的词。
 */
import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from 'react';
import { db } from '../lib/db';
import { addToVocab, FORM_LABELS, lookup, normWord, speak, type LookupResult } from '../lib/dict';
import { explainError } from '../lib/llm';
import { useLive } from '../lib/mistakes';
import type { VocabEntry, VocabLevel } from '../lib/types';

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

export function LookupArea({ children, source, className = '' }: { children: ReactNode; source?: string; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const [q, setQ] = useState<Query | null>(null);
  const [sel, setSel] = useState<{ text: string; sentence: string; x: number; y: number } | null>(null);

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
    if (t.closest('button, a, input, textarea, .katex, .no-lookup, .mt-edit')) return;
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
    setQ({ word, sentence: sentenceAround(b.text, at) });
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
            setQ({ word: sel.text, sentence: sel.sentence });
            window.getSelection()?.removeAllRanges();
            setSel(null);
          }}
        >
          🔍 查「{sel.text.length > 24 ? sel.text.slice(0, 24) + '…' : sel.text}」
        </button>
      )}
      {q && <DictSheet key={`${q.word}|${q.sentence}`} word={q.word} sentence={q.sentence} source={source} onClose={() => setQ(null)} />}
    </div>
  );
}

export function DictSheet({ word, sentence, source, onClose }: { word: string; sentence: string; source?: string; onClose: () => void }) {
  const [r, setR] = useState<LookupResult | null>(null);
  const [err, setErr] = useState('');
  const [ms, setMs] = useState(0);
  const lemma = r?.card.lemma.toLowerCase();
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
            <div className="dict-head">
              <div>
                <b className="dict-word">{c.lemma}</b>
                {c.lemma.toLowerCase() !== word.toLowerCase() && <span className="muted small"> ← {word}</span>}
                <span className={`badge ${LEVEL_TONE[r.level]}`}>{r.level}</span>
              </div>
              <button className="ghost small" onClick={onClose} aria-label="关闭">
                ✕
              </button>
            </div>
            {(c.phonetic?.uk || c.phonetic?.us || !c.isPhrase) && (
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
            )}
            <ol className="dict-senses">
              {c.senses.map((s, i) => (
                <li key={i} className={r.sense === i && sentence ? 'hit' : ''}>
                  <span className="pos">{s.pos}</span> {s.zh}
                  {r.sense === i && sentence && <span className="hit-tag">本句</span>}
                </li>
              ))}
            </ol>
            {r.sense === undefined && sentence && <p className="muted small">判断本句用的是哪个意思…</p>}
            {Object.keys(c.forms).length > 0 && (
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
            {c.derivatives.length > 0 && (
              <div className="dict-sec">
                <span className="muted small">派生</span>
                <div className="row wrap">
                  {c.derivatives.map((d) => (
                    <span key={d.word} className="kv">
                      <b>{d.word}</b> <i>{d.pos}</i> {d.zh}
                    </span>
                  ))}
                </div>
              </div>
            )}
            {c.collocations.length > 0 && (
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
            {c.confusables.length > 0 && (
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
            {sentence && <blockquote className="dict-ctx">{highlight(sentence, word)}</blockquote>}
            <div className="row wrap" style={{ justifyContent: 'space-between' }}>
              <button
                className="primary"
                disabled={(!!inBook && (hasCtx || !sentence)) || added}
                onClick={async () => {
                  await addToVocab(c, r.level, sentence ? { sentence, form: word, source } : undefined);
                  setAdded(true);
                }}
              >
                {inBook ? (hasCtx || !sentence || added ? '✓ 已在单词本' : '＋ 把这句也存进单词本') : added ? '✓ 已加入' : '＋ 加入单词本'}
              </button>
              <span className="muted small">{r.cached ? '缓存 · 即时' : `${(ms / 1000).toFixed(1)} 秒`}</span>
            </div>
          </>
        )}
      </div>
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
