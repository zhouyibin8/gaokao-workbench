/**
 * 课本：导入课本包（只存在这台 iPad），搜索课本原文，看原文。
 * 生物诊断会自动用这里的课本；英语查词会显示课本原句。
 */
import { useState } from 'react';
import { Badge, Card } from '../components';
import { db } from '../lib/db';
import { useLive } from '../lib/mistakes';
import { bookLabel, deleteBooks, importPack, markTerms, pageLabel, searchTextbook, VERSION_ORDER, type Hit, type TbBook, type TbSubject } from '../lib/textbook';
import TbPageSheet from '../ui/TbPageSheet';

function snippet(h: Hit, len = 150): string {
  const t = h.chunk.text.replace(/\n+/g, ' ');
  if (t.length <= len) return t;
  // 以命中最多的位置为中心截一段
  let best = 0;
  let bestN = -1;
  for (let i = 0; i < t.length; i += 20) {
    const w = t.slice(i, i + len).toLowerCase();
    const n = h.terms.reduce((a, x) => a + (w.includes(x) ? 1 : 0), 0);
    if (n > bestN) {
      bestN = n;
      best = i;
    }
  }
  return (best > 0 ? '…' : '') + t.slice(best, best + len) + (best + len < t.length ? '…' : '');
}

export default function TextbookPage() {
  const books = useLive(() => db.tbBooks.toArray(), []);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [subject, setSubject] = useState<TbSubject>('生物');
  const [version, setVersion] = useState('');
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [open, setOpen] = useState<Hit | null>(null);
  if (!books) return <p className="muted">加载中…</p>;

  const grouped = new Map<string, TbBook[]>();
  for (const b of [...books].sort((a, b) => a.subject.localeCompare(b.subject) || VERSION_ORDER.indexOf(a.version) - VERSION_ORDER.indexOf(b.version) || a.id.localeCompare(b.id))) {
    const k = `${b.subject} · ${b.version}`;
    grouped.set(k, [...(grouped.get(k) || []), b]);
  }
  const has = (s: TbSubject) => books.some((b) => b.subject === s);
  const versions = VERSION_ORDER.filter((v) => books.some((b) => b.subject === '英语' && b.version === v));

  const search = async () => {
    if (!q.trim()) return;
    setBusy('搜索中…');
    try {
      setHits(await searchTextbook(subject, q, { k: 20, version: version || undefined }));
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="page">
      <h1>课本</h1>
      <p className="muted small">
        课本原文只导入到这台 iPad，不会上传。导入后：生物 AI 诊断改查本机课本（出处写到书页，能一键看原文核对）；英语查词显示课本原句。
        教材版权归出版社，只供自己学习，不要外传。
      </p>

      <Card
        title="课本包"
        actions={
          <label className={`btn ${busy ? 'disabled' : ''}`}>
            导入课本包（zip）
            <input
              type="file"
              accept=".zip,application/zip"
              hidden
              disabled={!!busy}
              onChange={async (e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (!f) return;
                setMsg('');
                setBusy('读取课本包…');
                try {
                  const r = await importPack(f, setBusy);
                  setMsg(`已导入 ${r.books} 本、${r.pages} 页。`);
                } catch (err) {
                  setMsg(`导入失败：${(err as Error).message}`);
                } finally {
                  setBusy('');
                }
              }}
            />
          </label>
        }
      >
        {busy && (
          <p className="muted">
            <span className="spinner" /> {busy}
          </p>
        )}
        {msg && <p className={msg.startsWith('导入失败') ? 'err' : 'okbox'}>{msg}</p>}
        {!books.length && <p className="muted">还没有导入课本。Berry 会给你「课本包-生物.zip」「课本包-英语.zip」，存到「文件」里，再点右上角导入。</p>}
        {[...grouped.entries()].map(([k, bs]) => (
          <div key={k} className="tb-group">
            <div className="row wrap" style={{ justifyContent: 'space-between' }}>
              <b>{k}</b>
              <button
                className="ghost small danger"
                onClick={async () => {
                  if (!confirm(`删除「${k}」的 ${bs.length} 本？`)) return;
                  setBusy('删除中…');
                  await deleteBooks(bs.map((b) => b.id));
                  setBusy('');
                }}
              >
                删除
              </button>
            </div>
            <div className="row wrap small">
              {bs.map((b) => (
                <span key={b.id} className="chip" title={b.book}>
                  {b.short} <span className="muted">{b.pages} 页</span>
                  {b.ocr && <Badge tone="warn">扫描识别</Badge>}
                </span>
              ))}
            </div>
          </div>
        ))}
      </Card>

      {books.length > 0 && (
        <Card title="搜索课本">
          <form
            className="row wrap"
            onSubmit={(e) => {
              e.preventDefault();
              search();
            }}
          >
            <div className="seg">
              {(['生物', '英语'] as TbSubject[]).map((s) => (
                <button
                  type="button"
                  key={s}
                  className={subject === s ? 'on' : ''}
                  disabled={!has(s)}
                  onClick={() => {
                    setSubject(s);
                    setHits(null);
                  }}
                >
                  {s}
                </button>
              ))}
            </div>
            {subject === '英语' && versions.length > 1 && (
              <select value={version} onChange={(e) => setVersion(e.target.value)} aria-label="版本">
                <option value="">全部版本</option>
                {versions.map((v) => (
                  <option key={v}>{v}</option>
                ))}
              </select>
            )}
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={subject === '生物' ? '如：分泌蛋白 高尔基体' : '如：make the most of'} style={{ flex: 1, minWidth: 200 }} />
            <button type="submit" className="primary" disabled={!q.trim() || !!busy || !has(subject)}>
              搜索
            </button>
          </form>
          {hits && !hits.length && <p className="muted">没找到。换几个关键词试试。</p>}
          {hits && hits.length > 0 && (
            <ul className="plain tb-hits">
              {hits.map((h, i) => (
                <li key={i}>
                  <button className="tb-hit" onClick={() => setOpen(h)}>
                    <span className="tb-hit-h">
                      <Badge tone="info">{bookLabel(h.book)}</Badge> <b>{pageLabel(h.chunk)}</b>
                    </span>
                    <span className="tb-hit-t">
                      {markTerms(snippet(h), h.terms).map(([t, hit], j) => (hit ? <mark key={j}>{t}</mark> : <span key={j}>{t}</span>))}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
      {open && <TbPageSheet bookId={open.chunk.bookId} pdf={open.chunk.pdf} terms={open.terms} onClose={() => setOpen(null)} />}
    </div>
  );
}
