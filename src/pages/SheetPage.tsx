/**
 * 📄 整页批改：拍一整页作业，AI 按题分开、判对错，勾一勾一次性加入错题 / 好题。
 */
import { useEffect, useRef, useState } from 'react';
import { Badge, Card } from '../components';
import { compressImage } from '../lib/image';
import { explainError } from '../lib/llm';
import { getImageBlob, putImage, useImageURL } from '../lib/mistakes';
import { useSettings } from '../lib/settings';
import { commitSheet, discardSheet, gradePage, loadSheet, replaceCrop, saveSheet, SHEET_OWNER, type SheetChoice, type SheetDraft, type SheetItem } from '../lib/sheet';
import { MISTAKE_SUBJECTS, SOURCE_KINDS, type MistakeSubject, type SourceKind } from '../lib/types';
import PhotoCropper from '../ui/PhotoCropper';
import QuestionView, { FigMd } from '../ui/QuestionView';

const CHOICES: { v: SheetChoice; label: string }[] = [
  { v: '做错', label: '错题' },
  { v: '不会做', label: '不会做' },
  { v: '蒙对', label: '蒙对' },
  { v: '好题', label: '⭐ 好题' },
  { v: '跳过', label: '跳过' },
];
const VERDICT_TONE = { 对: 'ok', 错: 'bad', 未作答: 'bad', 不确定: 'warn' } as const;
const LAST = 'sheetSubject';

function Shot({ id, alt }: { id?: string; alt: string }) {
  const url = useImageURL(id);
  return url ? <img className="sheet-crop" src={url} alt={alt} /> : <div className="sheet-crop empty" />;
}

function ItemCard({ it, onChange, onRecrop }: { it: SheetItem; onChange: (x: SheetItem) => void; onRecrop: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Card className={`sheet-item ${it.choice === '跳过' ? 'skip' : ''}`}>
      <div className="row wrap" style={{ justifyContent: 'space-between' }}>
        <b>第 {it.no} 题</b>
        <span className="row">
          <Badge tone={VERDICT_TONE[it.verdict]}>AI：{it.verdict}</Badge>
          <button className="ghost small" onClick={onRecrop}>
            ✂️ 重新框
          </button>
        </span>
      </div>
      <Shot id={it.crop} alt={`第 ${it.no} 题`} />
      <p className="small sheet-ans">
        你的：<b>{it.mine ? <FigMd text={it.mine} inline /> : '（没写）'}</b> · 正确：<b>{it.answer ? <FigMd text={it.answer} inline /> : '?'}</b>
        <span className="muted">（{it.keySource === '答案页' ? '答案页' : 'AI 算的，未核对'}）</span>
      </p>
      {it.note && (
        <p className="small muted">
          <FigMd text={it.note} inline />
        </p>
      )}
      {it.verdict === '不确定' && <p className="small warn-text">AI 拿不准，自己看一眼再定。</p>}
      <div className="seg wrap sheet-choices" role="radiogroup" aria-label={`第 ${it.no} 题加入方式`}>
        {CHOICES.map((c) => (
          <button key={c.v} className={it.choice === c.v ? 'on' : ''} role="radio" aria-checked={it.choice === c.v} onClick={() => onChange({ ...it, choice: c.v })}>
            {c.label}
          </button>
        ))}
      </div>
      <details open={open} onToggle={(e) => setOpen((e.target as HTMLDetailsElement).open)}>
        <summary className="small">转写的题目</summary>
        {open && (
          <div className="paper small">
            <QuestionView stem={it.stem || '（没转写出来，加入后可以在错题页「编辑」里重新生成）'} options={it.options} figures={it.figureIds} />
          </div>
        )}
      </details>
    </Card>
  );
}

export default function SheetPage({ go }: { go: (r: string) => void }) {
  const s = useSettings();
  const [d, setD] = useState<SheetDraft | null | undefined>(undefined);
  const [subject, setSubject] = useState<MistakeSubject>(() => (localStorage.getItem(LAST) as MistakeSubject) || '数学');
  const [kind, setKind] = useState<SourceKind>('作业');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [recrop, setRecrop] = useState<{ it: SheetItem; page: Blob } | null>(null);
  const live = useRef<SheetDraft | null>(null);
  const abort = useRef<AbortController | null>(null);

  useEffect(() => {
    loadSheet().then((x) => {
      live.current = x;
      setD(x);
    });
    return () => abort.current?.abort();
  }, []);
  /** 改草稿：同时存进本机，离开页面也不丢 */
  const update = async (fn: (x: SheetDraft) => SheetDraft) => {
    if (!live.current) return;
    const next = fn(live.current);
    live.current = next;
    setD(next);
    await saveSheet(next);
  };

  /** 依次批改还没批的页 */
  const run = async () => {
    abort.current = new AbortController();
    for (;;) {
      const cur = live.current;
      const i = cur?.pages.findIndex((p) => p.state === '排队' || p.state === '批改中') ?? -1;
      if (!cur || i < 0) break;
      await update((x) => ({ ...x, pages: x.pages.map((p, k) => (k === i ? { ...p, state: '批改中', error: undefined } : p)) }));
      setBusy(`AI 正在批改第 ${i + 1} 页（一页大概要半分钟到一分钟）…`);
      try {
        const items = await gradePage(live.current!, i, abort.current.signal);
        await update((x) => ({ ...x, items: [...x.items.filter((t) => t.page !== i), ...items], pages: x.pages.map((p, k) => (k === i ? { ...p, state: '好了' } : p)) }));
      } catch (e) {
        if (abort.current.signal.aborted) break;
        await update((x) => ({ ...x, pages: x.pages.map((p, k) => (k === i ? { ...p, state: '失败', error: explainError(e) } : p)) }));
      }
    }
    setBusy('');
  };

  const start = async (pages: File[], keys: File[]) => {
    setBusy('处理照片…');
    setMsg('');
    const pageIds: string[] = [];
    for (const f of pages) pageIds.push(await putImage(SHEET_OWNER, await compressImage(f, 2000, 0.85)));
    const keyIds: string[] = [];
    for (const f of keys) keyIds.push(await putImage(SHEET_OWNER, await compressImage(f, 2000, 0.85)));
    const next: SheetDraft = { subject, kind, pages: pageIds.map((image) => ({ image, state: '排队' })), keys: keyIds, items: [] };
    live.current = next;
    setD(next);
    await saveSheet(next);
    await run();
  };

  const add = async () => {
    if (!live.current) return;
    setBusy('加入中…');
    const ids = await commitSheet(live.current);
    live.current = null;
    setD(null);
    setBusy('');
    setMsg(ids.length ? `已加入 ${ids.length} 道题，都在错题库「待复盘」里；AI 诊断在后台一道道补上。` : '没有勾选要加入的题。');
  };

  if (d === undefined) return <p className="muted">加载中…</p>;
  const items = d ? [...d.items].sort((a, b) => a.page - b.page) : [];
  const chosen = items.filter((x) => x.choice !== '跳过');
  const count = (c: SheetChoice) => chosen.filter((x) => x.choice === c).length;
  const grading = d?.pages.some((p) => p.state === '排队' || p.state === '批改中');

  return (
    <>
      <h1>📄 整页批改</h1>
      {!d && (
        <NewSheet
          subject={subject}
          setSubject={(x) => {
            setSubject(x);
            localStorage.setItem(LAST, x);
          }}
          kind={kind}
          setKind={setKind}
          busy={busy}
          noKey={!!s && !s.apiKey}
          onStart={start}
        />
      )}
      {msg && (
        <Card>
          <p>{msg}</p>
          <div className="row">
            <button className="primary" onClick={() => go('list')}>
              去错题库复盘
            </button>
            <button onClick={() => setMsg('')}>再批一页</button>
          </div>
        </Card>
      )}
      {d && (
        <>
          <Card>
            <div className="row wrap" style={{ justifyContent: 'space-between' }}>
              <span>
                <Badge tone="info">{d.subject}</Badge> {d.kind} · {d.pages.length} 页{d.keys.length ? ` · 答案页 ${d.keys.length} 张` : ''}
              </span>
              <button
                className="ghost small danger"
                onClick={async () => {
                  if (!confirm('放弃这次整页批改？照片和批改结果都会删掉。')) return;
                  abort.current?.abort();
                  await discardSheet();
                  live.current = null;
                  setD(null);
                  setBusy('');
                }}
              >
                放弃
              </button>
            </div>
            {d.pages.map((p, i) => (
              <p key={i} className="small">
                第 {i + 1} 页：{p.state === '好了' ? `✓ 找到 ${items.filter((x) => x.page === i).length} 道题` : p.state}
                {p.error && <span className="warn-text"> {p.error}</span>}
                {p.state === '失败' && (
                  <button className="small" onClick={() => update((x) => ({ ...x, pages: x.pages.map((q, k) => (k === i ? { ...q, state: '排队' } : q)) })).then(run)}>
                    重试
                  </button>
                )}
              </p>
            ))}
            {busy && (
              <p className="small">
                <span className="spinner" /> {busy}
              </p>
            )}
            {!busy && grading && (
              <button className="small" onClick={run}>
                继续批改
              </button>
            )}
            {items.length > 0 && (
              <p className="small muted">
                AI 判的对错只是参考（尤其是大题），每道题下面可以改：错题 / 不会做 / 蒙对 / 好题 / 跳过。框得不准的点「重新框」。题里的图已经单独裁出来了。
              </p>
            )}
          </Card>
          <div className="sheet-grid">
            {items.map((it) => (
              <ItemCard
                key={it.id}
                it={it}
                onChange={(x) => update((dd) => ({ ...dd, items: dd.items.map((t) => (t.id === x.id ? x : t)) }))}
                onRecrop={async () => {
                  const page = await getImageBlob(d.pages[it.page].image);
                  if (page) setRecrop({ it, page });
                }}
              />
            ))}
          </div>
          {items.length > 0 && (
            <div className="sticky-actions">
              <button className="primary" disabled={!!busy || !chosen.length} onClick={add}>
                一次性加入 {chosen.length} 道
              </button>
              <span className="small muted">
                {(['做错', '不会做', '蒙对', '好题'] as const)
                  .filter((c) => count(c))
                  .map((c) => `${c === '做错' ? '错题' : c} ${count(c)}`)
                  .join(' · ') || '还没勾'}
                {' · '}跳过 {items.length - chosen.length}
              </span>
            </div>
          )}
        </>
      )}
      {recrop && (
        <PhotoCropper
          src={recrop.page}
          title={`重新框第 ${recrop.it.no} 题`}
          onCancel={() => setRecrop(null)}
          onDone={async (b) => {
            const x = await replaceCrop(recrop.it, b);
            setRecrop(null);
            await update((dd) => ({ ...dd, items: dd.items.map((t) => (t.id === x.id ? x : t)) }));
          }}
        />
      )}
    </>
  );
}

function NewSheet(p: {
  subject: MistakeSubject;
  setSubject: (x: MistakeSubject) => void;
  kind: SourceKind;
  setKind: (k: SourceKind) => void;
  busy: string;
  noKey: boolean;
  onStart: (pages: File[], keys: File[]) => void;
}) {
  const [pages, setPages] = useState<File[]>([]);
  const [keys, setKeys] = useState<File[]>([]);
  return (
    <Card>
      <p className="muted small">
        一张作业、一页试卷上有很多题时用这个：拍整页，AI 按题分开、判对错，你勾一勾就能一次性加入错题和好题。有答案页的话一起拍上，判得更准。
      </p>
      <div className="seg wrap">
        {MISTAKE_SUBJECTS.map((x) => (
          <button key={x} className={p.subject === x ? 'on' : ''} onClick={() => p.setSubject(x)}>
            {x}
          </button>
        ))}
      </div>
      <div className="row wrap" style={{ marginTop: 10 }}>
        <select value={p.kind} onChange={(e) => p.setKind(e.target.value as SourceKind)} aria-label="来源">
          {SOURCE_KINDS.map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <label className="btn primary">
          📷 拍作业页（可多张）
          <input type="file" accept="image/*" multiple hidden aria-label="作业页" onChange={(e) => (setPages([...pages, ...(e.target.files || [])]), (e.target.value = ''))} />
        </label>
        <label className="btn">
          📗 拍答案页（选填）
          <input type="file" accept="image/*" multiple hidden aria-label="答案页" onChange={(e) => (setKeys([...keys, ...(e.target.files || [])]), (e.target.value = ''))} />
        </label>
      </div>
      {(pages.length > 0 || keys.length > 0) && (
        <p className="small">
          作业页 {pages.length} 张{keys.length ? ` · 答案页 ${keys.length} 张` : ''}{' '}
          <button className="ghost small" onClick={() => (setPages([]), setKeys([]))}>
            清空
          </button>
        </p>
      )}
      <p className="small muted">拍的时候整页放平、光线均匀；题太多（超过 25 道）的话分成两半拍。批改只看照片，不需要先裁剪。</p>
      <button className="primary" disabled={!pages.length || !!p.busy || p.noKey} onClick={() => p.onStart(pages, keys)}>
        开始批改
      </button>
      {p.noKey && <p className="small warn-text">整页批改要用 AI，先在设置里填 API Key。</p>}
      {p.busy && <p className="small muted">{p.busy}</p>}
    </Card>
  );
}
