import { cachedLayout, cleanPage, breaksFor } from '../lib/pageLayout';
import Tutor from './Tutor';
/** 看课本原文：一页文字，可以翻前后页，检索词 / 出处句子标黄 */
import { readingText } from '../lib/reading';
import { useEffect, useRef, useState } from 'react';
import { addTbCloze, clozeFromSelection } from '../lib/tbCloze';
import { db } from '../lib/db';
import { useLive } from '../lib/mistakes';
import { useClipContext } from '../lib/clip';
import type { NoteSubject } from '../lib/types';
import { bookLabel, markTerms, pageLabel, queryTerms, type TbPage } from '../lib/textbook';
import { splitQualifiers } from '../lib/qualifiers';

export default function TbPageSheet({
  bookId,
  pdf,
  terms = [],
  onClose,
}: {
  bookId: string;
  pdf: number;
  terms?: string[];
  onClose: () => void;
}) {
  const [raw, setRaw] = useState(false);
  const [cur, setCur] = useState(pdf);
  useEffect(() => setCur(pdf), [pdf]);
  const book = useLive(() => db.tbBooks.get(bookId), [bookId]);
  const page = useLive<TbPage | undefined | null>(async () => (await db.tbPages.get([bookId, cur])) || null, [bookId, cur]);
  const [cleaning, setCleaning] = useState(false);
  const [status, setStatus] = useState<{ id: string; message: string }>();
  const cache = page ? cachedLayout(page, book) : undefined;
  const pageId = bookId + '/' + cur;
  const max = book?.pages ?? 0;
  // 生物：标出限定词（主要 / 一定 / 仅 / 直接 / 通常…），可以关掉
  const [qualOn, setQualOn] = useState(() => localStorage.getItem('tbQual') !== '0');
  const qual = book?.subject === '生物' && qualOn;
  // 划选摘进 Note 时带上「生物必修1 P52」这样的出处，点出处回到这一页
  useClipContext(
    book && page
      ? {
          subject: book.subject as NoteSubject,
          source: { label: `${bookLabel(book)} ${pageLabel(page)}`, href: `#/tb/${encodeURIComponent(bookId)}/${page.pdf}` },
        }
      : null,
    [book?.id, page?.pdf],
  );
  // 划线做挖空卡：选中一个关键词 → 它所在的句子挖空
  const textRef = useRef<HTMLDivElement>(null);
  const [pick, setPick] = useState<{ stem: string; answer: string } | null>(null);
  const [made, setMade] = useState('');
  useEffect(() => {
    const onSel = () => {
      const sel = document.getSelection();
      if (!sel || sel.isCollapsed || !sel.rangeCount || !textRef.current) return setPick(null);
      const r = sel.getRangeAt(0);
      const pEl = (r.startContainer.nodeType === 1 ? (r.startContainer as Element) : r.startContainer.parentElement)?.closest(
        'p[data-i]',
      );
      if (!pEl || !textRef.current.contains(pEl) || !pEl.contains(r.endContainer)) return setPick(null);
      const pre = document.createRange();
      pre.setStart(pEl, 0);
      pre.setEnd(r.startContainer, r.startOffset);
      const start = pre.toString().length;
      const c = clozeFromSelection(pEl.textContent || '', start, start + r.toString().length);
      setPick(c);
      setMade('');
    };
    document.addEventListener('selectionchange', onSel);
    return () => document.removeEventListener('selectionchange', onSel);
  }, []);
  const make = async () => {
    if (!pick || !book || !page) return;
    const label = `${bookLabel(book)} ${pageLabel(page)}`;
    await addTbCloze(book.subject, pick, { bookId, pdf: page.pdf, label });
    setMade(`已做成挖空卡「${pick.answer}」，明天开始进背诵复习。`);
    setPick(null);
    document.getSelection()?.removeAllRanges();
  };
  return (
    <div className="sheet-backdrop" onClick={onClose}>
      <div className="sheet tb-sheet" onClick={(e) => e.stopPropagation()}>
        <div className="row wrap" style={{ justifyContent: 'space-between' }}>
          <b>
            {book ? `${bookLabel(book)} · ${book.book}` : '课本'} {page ? `· ${pageLabel(page)}` : ''}
            {page?.printed ? <span className="muted small">（PDF 第 {page.pdf} 页）</span> : null}
          </b>
          <div className="row">
            <button className="small" disabled={cur <= 1} onClick={() => setCur(cur - 1)}>
              ← 上一页
            </button>
            <button className="small" disabled={!!max && cur >= max + 20} onClick={() => setCur(cur + 1)}>
              下一页 →
            </button>
            <button className="ghost small" onClick={onClose} aria-label="关闭">
              ✕
            </button>
          </div>
        </div>
        {page === null && <p className="muted">这一页没有文字（可能是整页图片）。</p>}
        {page && (
          <>
            {' '}
            <Tutor key={page.pdf} context={page.text} />
            <button onClick={() => setRaw(!raw)}>{raw ? '阅读排版' : '查看提取原文'}</button>
            {book && book.id === page.bookId && page.pdf === cur && breaksFor(page).allowed.length > 0 && (
              <button
                disabled={cleaning}
                onClick={async () => {
                  if (!confirm('仅将当前页文字发给快速角色的 DeepSeek Flash 判断断行，会消耗用量。继续？')) return;
                  setCleaning(true);
                  try {
                    await cleanPage(page, book, true);
                    setRaw(false);
                    setStatus({ id: pageId, message: '已缓存，可对照原文' });
                  } catch (e) {
                    setStatus({ id: pageId, message: '未更改排版 · ' + String(e) });
                  } finally {
                    setCleaning(false);
                  }
                }}
              >
                {cleaning ? '排版中…' : cache !== undefined ? '重新排版本页' : 'Flash 整理本页断行'}
              </button>
            )}
            <small role="status">{status?.id === pageId ? status.message : cache !== undefined ? '本机排版缓存' : ''}</small>
            {page.text.includes('�') && <small>乱码需核对原书</small>}
            <div className="tb-text" ref={textRef}>
              {(raw ? page.text : (cache ?? readingText(page.text))).split('\n').map((para, i) => (
                <p key={i} data-i={i}>
                  {markTerms(para, terms).map(([t, hit], j) =>
                    hit ? (
                      <mark key={j}>{t}</mark>
                    ) : qual ? (
                      <span key={j}>
                        {splitQualifiers(t).map(([x, q], k) =>
                          q ? (
                            <em key={k} className="qual" title="限定词：改一个字判断就变">
                              {x}
                            </em>
                          ) : (
                            x
                          ),
                        )}
                      </span>
                    ) : (
                      <span key={j}>{t}</span>
                    ),
                  )}
                </p>
              ))}
            </div>
          </>
        )}
        {book?.subject === '生物' && page && (
          <label className="small row">
            <input
              type="checkbox"
              checked={qualOn}
              onChange={(e) => {
                localStorage.setItem('tbQual', e.target.checked ? '1' : '0');
                setQualOn(e.target.checked);
              }}
            />
            标出限定词（<em className="qual">主要</em>、<em className="qual">一定</em>、<em className="qual">仅</em>、
            <em className="qual">直接</em>、<em className="qual">通常</em>…：改一个字，判断就变）
          </label>
        )}
        {page && !pick && !made && (
          <p className="small muted">
            🖍 选中一个关键词（长按拖动选），可以把它所在的句子做成挖空卡；选一段话可以「📝 摘进 Note」（自动带出处）。
          </p>
        )}
        {pick && (
          <div className="tb-cloze-bar">
            <span className="small">
              挖空卡预览：<span className="tb-cloze-stem">{pick.stem.replace(/(\\_)+/, '______')}</span> → <b>{pick.answer}</b>
            </span>
            <button className="primary small" onClick={make}>
              🖍 做成挖空卡
            </button>
          </div>
        )}
        {made && <p className="small ok-text">{made}</p>}
        <p className="muted small">
          课本原文只存在这台 iPad 上。图里的标注文字可能混在段落里，表格会变成一格一行；有疑问以纸质课本为准。
        </p>
      </div>
    </div>
  );
}

/** 出处句子 → 用来标黄的检索词（只要汉字二元组） */
export function claimTerms(claim: string): string[] {
  return queryTerms(claim).filter((t) => /[\u4e00-\u9fff]/.test(t));
}
