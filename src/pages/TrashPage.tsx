/** 回收站：删除的错题保留 30 天，可以恢复；过期自动彻底删除 */
import { useEffect } from 'react';
import { db } from '../lib/db';
import { deleteMistake, purgeTrash, restoreMistake, TRASH_DAYS, useLive } from '../lib/mistakes';
import { DAY } from '../lib/srs';

export default function TrashPage({ go }: { go: (r: string) => void }) {
  useEffect(() => {
    purgeTrash().catch(() => {});
  }, []);
  const xs = useLive(() => db.mistakes.filter((m) => !!m.deletedAt).toArray(), []);
  if (!xs) return <p className="muted">加载中…</p>;
  return (
    <div className="page">
      <div className="row wrap" style={{ justifyContent: 'space-between' }}>
        <h1>回收站 <span className="muted small">{xs.length}</span></h1>
        <button onClick={() => go('list')}>回错题库</button>
      </div>
      <p className="muted small">删除的错题在这里保留 {TRASH_DAYS} 天，之后彻底删除（连同图片）。</p>
      {!xs.length && <p className="muted">回收站是空的。</p>}
      <ul className="mlist">
        {xs
          .sort((a, b) => b.deletedAt! - a.deletedAt!)
          .map((m) => {
            const left = Math.max(0, TRASH_DAYS - Math.floor((Date.now() - m.deletedAt!) / DAY));
            return (
              <li key={m.id} className="row wrap trash-row">
                <div style={{ flex: 1, minWidth: 200 }}>
                  <b>{m.subject}</b> <span className="muted small">{m.source.kind} {m.source.date} · 还剩 {left} 天</span>
                  <div className="mrow-stem">{m.stem.markdown.replace(/\s+/g, ' ').slice(0, 100) || '（无题干文字）'}</div>
                </div>
                <button onClick={() => restoreMistake(m.id)}>恢复</button>
                <button
                  className="ghost danger"
                  onClick={async () => {
                    if (confirm('彻底删除？不能恢复。')) await deleteMistake(m.id);
                  }}
                >
                  彻底删除
                </button>
              </li>
            );
          })}
      </ul>
    </div>
  );
}
