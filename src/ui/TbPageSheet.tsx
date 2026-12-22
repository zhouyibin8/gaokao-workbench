/** 看课本原文：一页文字，可以翻前后页，检索词 / 出处句子标黄 */
import { useEffect, useState } from 'react';
import { db } from '../lib/db';
import { useLive } from '../lib/mistakes';
import { bookLabel, markTerms, pageLabel, queryTerms, type TbPage } from '../lib/textbook';

export default function TbPageSheet({ bookId, pdf, terms = [], onClose }: { bookId: string; pdf: number; terms?: string[]; onClose: () => void }) {
  const [cur, setCur] = useState(pdf);
  useEffect(() => setCur(pdf), [pdf]);
  const book = useLive(() => db.tbBooks.get(bookId), [bookId]);
  const page = useLive<TbPage | undefined | null>(async () => (await db.tbPages.get([bookId, cur])) || null, [bookId, cur]);
  const max = book?.pages ?? 0;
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
          <div className="tb-text">
            {page.text.split('\n').map((para, i) => (
              <p key={i}>
                {markTerms(para, terms).map(([t, hit], j) => (hit ? <mark key={j}>{t}</mark> : <span key={j}>{t}</span>))}
              </p>
            ))}
          </div>
        )}
        <p className="muted small">课本原文只存在这台 iPad 上。图里的标注文字可能混在段落里，表格会变成一格一行；有疑问以纸质课本为准。</p>
      </div>
    </div>
  );
}

/** 出处句子 → 用来标黄的检索词（只要汉字二元组） */
export function claimTerms(claim: string): string[] {
  return queryTerms(claim).filter((t) => /[\u4e00-\u9fff]/.test(t));
}
