/**
 * 课本：导入课本包（只存在这台 iPad），搜索课本原文，看原文。
 * 生物诊断会自动用这里的课本；英语查词会显示课本原句。
 */
import { useEffect, useState } from 'react';
import { Badge, Card } from '../components';
import { db } from '../lib/db';
import { useLive } from '../lib/mistakes';
import { splitQualifiers } from '../lib/qualifiers';
import { bookLabel, DEFAULT_TB_REPO, deleteBooks, getTbSource, importPack, listRemotePacks, setTbSource, syncFromGitHub, type RemotePack, markTerms, pageLabel, searchTextbook, VERSION_ORDER, type Hit, type TbBook, type TbSubject } from '../lib/textbook';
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

/** initial：从 Note 里的出处链接（#/tb/书/页）点进来，直接打开那一页 */
export default function TextbookPage({ initial }: { initial?: { bookId: string; pdf: number } } = {}) {
  const books = useLive(() => db.tbBooks.toArray(), []);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [subject, setSubject] = useState<TbSubject>('生物');
  const [version, setVersion] = useState('');
  const [q, setQ] = useState('');
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [open, setOpen] = useState<Hit | null>(null);
  const [direct, setDirect] = useState(initial || null);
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

      <GitHubCard busy={busy} setBusy={setBusy} setMsg={setMsg} />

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
        {!books.length && <p className="muted">还没有导入课本。可以在上面「从 GitHub 更新」一键下载；也可以把「课本包-生物.zip」「课本包-英语.zip」存到「文件」里，点右上角导入。</p>}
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
                      {markTerms(snippet(h), h.terms).map(([t, hit], j) =>
                        hit ? (
                          <mark key={j}>{t}</mark>
                        ) : h.book.subject === '生物' ? (
                          <span key={j}>{splitQualifiers(t).map(([x, q], k) => (q ? <em key={k} className="qual">{x}</em> : x))}</span>
                        ) : (
                          <span key={j}>{t}</span>
                        ),
                      )}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}
      {direct && !open && <TbPageSheet bookId={direct.bookId} pdf={direct.pdf} onClose={() => setDirect(null)} />}
      {open && <TbPageSheet bookId={open.chunk.bookId} pdf={open.chunk.pdf} terms={open.terms} onClose={() => setOpen(null)} />}
    </div>
  );
}

/** 从私有 GitHub 仓库下载课本包：填一次只读 token，以后一键更新 */
function GitHubCard({ busy, setBusy, setMsg }: { busy: string; setBusy: (s: string) => void; setMsg: (s: string) => void }) {
  const [repo, setRepo] = useState(DEFAULT_TB_REPO);
  const [token, setToken] = useState('');
  const [hasToken, setHasToken] = useState(false);
  const [editing, setEditing] = useState(false);
  const [packs, setPacks] = useState<RemotePack[] | null>(null);
  const [err, setErr] = useState('');

  const check = async () => {
    setErr('');
    try {
      setPacks(await listRemotePacks(await getTbSource()));
    } catch (e) {
      setErr((e as Error).message);
    }
  };
  useEffect(() => {
    getTbSource().then((s) => {
      setRepo(s.repo);
      setHasToken(!!s.token);
      setEditing(!s.token);
      if (s.token) check();
    });
  }, []);

  const sync = async (force = false) => {
    setErr('');
    setMsg('');
    setBusy('检查 GitHub…');
    try {
      const r = await syncFromGitHub(setBusy, { force });
      setMsg(r.imported.length ? `已从 GitHub 更新：${r.imported.join('、')}` : '课本包都是最新的，不用更新。');
      await check();
      return true;
    } catch (e) {
      setErr((e as Error).message);
      return false;
    } finally {
      setBusy('');
    }
  };
  const outdated = packs?.filter((p) => p.outdated) || [];

  return (
    <Card
      title="从 GitHub 更新"
      actions={
        hasToken && !editing ? (
          <>
            <button className="ghost small" onClick={() => setEditing(true)}>
              改 token
            </button>
            <button className="primary" disabled={!!busy} onClick={() => sync(false)}>
              {outdated.length ? `更新课本包（${outdated.length}）` : '检查更新'}
            </button>
          </>
        ) : null
      }
    >
      {hasToken && !editing && packs && (
        <ul className="plain small">
          {packs.map((p) => (
            <li key={p.name}>
              {p.outdated ? <Badge tone="warn">有更新</Badge> : <Badge tone="ok">已是最新</Badge>} {p.name} <span className="muted">{(p.size / 1048576).toFixed(1)} MB</span>
            </li>
          ))}
        </ul>
      )}
      {hasToken && !editing && packs && !outdated.length && (
        <button className="ghost small" disabled={!!busy} onClick={() => sync(true)}>
          全部重新下载
        </button>
      )}
      {editing && (
        <form
          className="stack"
          onSubmit={async (e) => {
            e.preventDefault();
            const s = await setTbSource({ repo: repo.trim(), ...(token.trim() ? { token: token.trim() } : {}) });
            setToken('');
            setHasToken(!!s.token);
            if (s.token) setEditing(!(await sync(false))); // 失败（比如 token 填错）时表单不收起
          }}
        >
          <p className="muted small">
            课本包放在 Berry 的<b>私有</b> GitHub 仓库里（只有有 token 的人能下载）。token 只存在这台 iPad 上，不会进备份文件。
          </p>
          <label>
            仓库
            <input value={repo} onChange={(e) => setRepo(e.target.value)} placeholder={DEFAULT_TB_REPO} autoCapitalize="off" spellCheck={false} />
          </label>
          <label>
            只读 token
            <input type="password" value={token} onChange={(e) => setToken(e.target.value)} placeholder={hasToken ? '已保存（不改就留空）' : 'github_pat_…'} autoComplete="off" autoCapitalize="off" spellCheck={false} />
          </label>
          <details className="small">
            <summary>怎么拿 token（Berry 做一次）</summary>
            <ol>
              <li>GitHub 网页 → 右上角头像 → Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token。</li>
              <li>Expiration 选长一点（比如 1 年）；Repository access 选 Only select repositories，只勾课本仓库。</li>
              <li>Permissions → Repository permissions → Contents 选 Read-only，其他都不要。</li>
              <li>生成后复制 github_pat_ 开头的那串，粘到上面。</li>
            </ol>
          </details>
          <div className="row">
            <button type="submit" className="primary" disabled={!repo.trim() || (!token.trim() && !hasToken)}>
              保存并下载
            </button>
            {hasToken && (
              <button type="button" className="ghost" onClick={() => setEditing(false)}>
                取消
              </button>
            )}
          </div>
        </form>
      )}
      {err && <p className="err">{err}</p>}
    </Card>
  );
}
