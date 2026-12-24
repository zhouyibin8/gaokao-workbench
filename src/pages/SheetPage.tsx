import QuestionUnderstanding, { questionScopes } from '../ui/QuestionUnderstanding';
import type { Mistake } from '../lib/types';
import StudyExcerpt from '../ui/StudyExcerpt';
import { db } from '../lib/db';
import { useLive } from '../lib/mistakes';
/**
 * 📄 整页批改：拍一整页作业，AI 按题分开、判对错。
 * 批完一题一题看（专注）：先看做错、没写、拿不准的题，每道先出讲解（可以追问），看懂了再决定要不要加进错题本；
 * 每道题可以打开录题页核对，保存后返回原题。总结显示每题的录入状态。
 */
import { useEffect, useRef, useState } from 'react';
import { Badge, Card } from '../components';
import { compressImage } from '../lib/image';
import { explainError } from '../lib/llm';
import { explainSheetItem } from '../lib/ai';
import { getImageBlob, putImage, useImageURL } from '../lib/mistakes';
import { useSettings } from '../lib/settings';
import { explainMarkdown, saveSheetExplanation, sheetEntryId, discardSheet, gradePage, loadSheet, needsExplain, replaceCrop, saveSheet, SHEET_OWNER, type SheetChoice, type SheetDraft, type SheetItem } from '../lib/sheet';
import { MISTAKE_SUBJECTS, SOURCE_KINDS, type MistakeSubject, type SourceKind } from '../lib/types';
import PhotoCropper from '../ui/PhotoCropper';
import QuestionView, { FigMd } from '../ui/QuestionView';

const CHOICES: { v: SheetChoice; label: string }[] = [
  { v: '做错', label: '记成错题' },
  { v: '不会做', label: '不会做' },
  { v: '蒙对', label: '蒙对' },
  { v: '好题', label: '⭐ 好题' },
  { v: '跳过', label: '看懂了，不用加' },
];
const RIGHT_CHOICES: { v: SheetChoice; label: string }[] = [
  { v: '跳过', label: '不加' },
  { v: '蒙对', label: '其实是蒙对的' },
  { v: '好题', label: '⭐ 好题' },
  { v: '做错', label: 'AI 判错了，我是错的' },
];
const VERDICT_TONE = { 对: 'ok', 错: 'bad', 未作答: 'bad', 不确定: 'warn' } as const;
const LAST = 'sheetSubject';

/** 题目照片；AI 指出了「错在哪」就在照片上圈出来 */
function Shot({ id, alt, highlight, show = true }: { id?: string; alt: string; highlight?: [number, number, number, number] | null; show?: boolean }) {
  const url = useImageURL(id);
  if (!url) return <div className="sheet-crop empty" />;
  const b = show ? highlight : null;
  return (
    <div className="sheet-shot">
      <img className="sheet-crop" src={url} alt={alt} />
      {b && (
        <span
          className="sheet-hl"
          aria-hidden
          style={{
            left: `${b[0] / 10}%`,
            top: `${b[1] / 10}%`,
            width: `${(b[2] - b[0]) / 10}%`,
            height: `${(b[3] - b[1]) / 10}%`,
          }}
        />
      )}
    </div>
  );
}

interface ItemProps {
  it: SheetItem;
  /** 正在出讲解 / 回答追问 */
  working: boolean;
  onChange: (x: SheetItem) => void;
  onRecrop: () => void;
  excerpt: (text: string, onlyNotes: boolean) => Promise<unknown>;
  recorded?: Mistake;
  onExplain: (ask?: string) => Promise<void>;
}

function Explain({ it, working, onExplain, excerpt, recorded }: Pick<ItemProps, 'it' | 'working' | 'onExplain' | 'excerpt' | 'recorded'>) {
  const [ask, setAsk] = useState('');
  const [scope, setScope] = useState('');
  const [err, setErr] = useState('');
  return (
    <div className="sheet-explain">
      {it.explainErr && <p role="alert">{it.explainErr}</p>}
      {it.explain && <div className="sheet-explain-h small">讲解</div>}
      <StudyExcerpt mistake={recorded} onSave={excerpt}>
      {it.explain && <FigMd text={it.explain} figures={it.figureIds} />}
      {(it.chat || []).map((t, i) => (
        <div key={i} className="sheet-qa">
          <p className="small">
            <b>我问：</b>
            {t.q}
          </p>
          <FigMd text={t.a} figures={it.figureIds} />
        </div>
      ))}
      </StudyExcerpt>
      <form
        className="row sheet-ask"
        onSubmit={async (e) => {
          e.preventDefault();
          const q = ask.trim();
          if (!q || working) return;
          setErr('');
          try {
            await onExplain(scope ? scope + '：' + q : q);
            setAsk('');
          } catch (x) {
            setErr(explainError(x));
          }
        }}
      >
        <select aria-label="追问范围" value={scope} onChange={e => setScope(e.target.value)}>
          <option value="">整题</option>
          {questionScopes(it.options).map(key => <option key={key}>{key}</option>)}
        </select>
        <input value={ask} onChange={(e) => setAsk(e.target.value)} placeholder="还有哪里不懂？问一句，比如「第二步为什么要平方」" aria-label={`追问第 ${it.no} 题`} style={{ flex: 1 }} />
        <button type="submit" disabled={!ask.trim() || working}>
          {working ? <span className="spinner" /> : '问'}
        </button>
      </form>
      {err && <p className="small warn-text">{err}</p>}
    </div>
  );
}

function ItemCard({ it, working, onChange, onRecrop, onExplain, excerpt, recorded }: ItemProps) {
  const [open, setOpen] = useState(false);
  const [mark, setMark] = useState(true);
  const wrong = needsExplain(it);
  const choices = wrong ? CHOICES : RIGHT_CHOICES;
  return (
    <Card className={`sheet-item ${wrong ? 'wrong' : 'right'} ${it.choice === '跳过' ? 'skip' : ''}`}>
      <div className="row wrap" style={{ justifyContent: 'space-between' }}>
        <b>第 {it.no} 题</b>
        <span className="row">
          <Badge tone={VERDICT_TONE[it.verdict]}>AI：{it.verdict}</Badge>
          <button className="ghost small" onClick={onRecrop}>
            ✂️ 重新框
          </button>
        </span>
      </div>
      <Shot id={it.crop} alt={`第 ${it.no} 题`} highlight={it.highlight} show={mark} />
      {it.highlight && (
        <p className="small sheet-hl-bar">
          <span className="sheet-hl-tag">🔴 错在这里（照片上圈出来了）</span>
          <button className="ghost small" aria-pressed={mark} onClick={() => setMark(!mark)}>
            {mark ? '隐藏标记' : '显示标记'}
          </button>
        </p>
      )}
      <p className="small sheet-ans">
        你的：<b>{it.mine ? <FigMd text={it.mine} inline /> : '（没写）'}</b> · 正确：<b>{it.answer ? <FigMd text={it.answer} inline /> : '?'}</b>
        <span className="muted">（{it.keySource === '答案页' ? '答案页' : 'AI 算的，未核对'}）</span>
      </p>
      {it.note && (
        <p className="small muted">
          <FigMd text={it.note} inline />
        </p>
      )}
      {it.verdict === '不确定' && <p className="small warn-text">AI 拿不准，看完讲解自己定。</p>}
      <QuestionUnderstanding options={it.options} value={it.understanding} onChange={understanding => onChange({ ...it, understanding })} />
      <Explain it={it} working={working} onExplain={onExplain} excerpt={excerpt} recorded={recorded} />
      {!wrong && !it.explain && !working && (
        <button className="ghost small" onClick={() => onExplain()}>
          💡 有疑问？看讲解
        </button>
      )}
      <div className="small sheet-q">{wrong ? (it.choice === '待定' ? '看完讲解，要加进错题本吗？' : '加进错题本：') : '要加进来吗？'}</div>
      <div className="seg wrap sheet-choices" role="radiogroup" aria-label={`第 ${it.no} 题加入方式`}>
        {choices.map((c) => (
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

export default function SheetPage({ go, initialItem }: { initialItem?: string; go: (r: string) => void }) {
  const s = useSettings();
  const [d, setD] = useState<SheetDraft | null | undefined>(undefined);
  const [subject, setSubject] = useState<MistakeSubject>(() => (localStorage.getItem(LAST) as MistakeSubject) || '数学');
  const [kind, setKind] = useState<SourceKind>('作业');
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [noteEdit, setNoteEdit] = useState<{ id: string; body: string } | null>(null);
  const [recrop, setRecrop] = useState<{ it: SheetItem; page: Blob } | null>(null);
  const live = useRef<SheetDraft | null>(null);
  const abort = useRef<AbortController | null>(null);
  const explAbort = useRef<AbortController | null>(null);
  const [working, setWorking] = useState<Set<string>>(new Set());
  const explaining = useRef(false);
  const activeQuestions = useRef(new Set<string>());
  const recorded = useLive(async () => {
    const rows = await db.mistakes.bulkGet((d?.items || []).map(it => sheetEntryId(it.id)));
    return new Map(rows.flatMap(row => row ? [[row.id, row] as const] : []));
  }, [d]);
  /** 正在看哪道题（题目 id），'sum' 是最后的总结页；null = 自动（第一道还没决定的错题） */
  const saved = recorded;
  const [pos, setPos] = useState<string | null>(initialItem ?? null);
  const curRef = useRef<string | null>(null);
  const topRef = useRef<HTMLDivElement | null>(null);
  const swipe = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    loadSheet().then((x) => {
      live.current = x;
      setD(x);
    });
    return () => {
      abort.current?.abort();
      explAbort.current?.abort();
    };
  }, []);
  /** 改草稿：同时存进本机，离开页面也不丢 */
  const update = async (fn: (x: SheetDraft) => SheetDraft) => {
    if (!live.current) return;
    const next = fn(live.current);
    live.current = next;
    setD(next);
    await saveSheet(next);
  };

  /** 出一道题的讲解；ask 有值就是追问 */
  const explainOne = async (id: string, ask?: string) => {
    const it = live.current?.items.find((x) => x.id === id);
    if (!it || !live.current || activeQuestions.current.has(id)) return;
    activeQuestions.current.add(id);
    explAbort.current ||= new AbortController();
    setWorking((w) => new Set(w).add(id));
    try {
      const crop = it.crop ? await getImageBlob(it.crop) : null;
      const history = ask ? [...(it.explain ? [{ q: '', a: it.explain }] : []), ...(it.chat || [])] : [];
      const a = await explainSheetItem(
        live.current.subject,
        { stem: it.stem, options: it.options, mine: it.mine, answer: it.answer, keySource: it.keySource, note: it.note, figures: it.figureIds.length },
        crop || null,
        history,
        ask,
        explAbort.current.signal,
      );
      await update((x) => ({
        ...x,
        items: x.items.map((t) =>
          t.id !== id ? t : ask ? { ...t, chat: [...(t.chat || []), { q: ask, a: a.text }] } : { ...t, explain: a.text, highlight: a.highlight, explainErr: undefined },
        ),
      }));
    } catch (e) {
      if (explAbort.current?.signal.aborted) return;
      if (ask) throw e;
      await update((x) => ({ ...x, items: x.items.map((t) => (t.id === id ? { ...t, explainErr: explainError(e) } : t)) }));
    } finally {
      activeQuestions.current.delete(id);
      setWorking((w) => {
        const n = new Set(w);
        n.delete(id);
        return n;
      });
    }
  };
  /** 做错、没写、拿不准的题依次自动出讲解 */
  const explainAll = async () => {
    if (explaining.current) return;
    explaining.current = true;
    try {
      for (;;) {
        const todo = live.current?.items.filter((t) => needsExplain(t) && !t.explain && !t.explainErr && !activeQuestions.current.has(t.id)).sort((a, b) => a.page - b.page) || [];
        // 正在看的那道先讲
        const next = todo.find((t) => t.id === curRef.current) || todo[0];
        if (!next || explAbort.current?.signal.aborted) break;
        await explainOne(next.id);
      }
    } finally {
      explaining.current = false;
    }
  };
  const pendingExplain = !!d?.items.some((t) => needsExplain(t) && !t.explain && !t.explainErr && !activeQuestions.current.has(t.id));
  useEffect(() => {
    if (pendingExplain && s?.apiKey) explainAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingExplain, s?.apiKey]);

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

  const start = async (pages: Blob[], keys: Blob[]) => {
    setBusy('处理照片…');
    setMsg('');
    const pageIds: string[] = [];
    for (const b of pages) pageIds.push(await putImage(SHEET_OWNER, b));
    const keyIds: string[] = [];
    for (const b of keys) keyIds.push(await putImage(SHEET_OWNER, b));
    const next: SheetDraft = { subject, kind, pages: pageIds.map((image) => ({ image, state: '排队' })), keys: keyIds, items: [] };
    live.current = next;
    setD(next);
    await saveSheet(next);
    await run();
  };

  if (d === undefined) return <p className="muted">加载中…</p>;
  const items = d ? [...d.items].sort((a, b) => a.page - b.page) : [];
  const wrongs = items.filter(needsExplain);
  const rights = items.filter((x) => !needsExplain(x));
  const undecided = items.filter(it => !saved?.has(sheetEntryId(it.id))).length;
  const grading = d?.pages.some((p) => p.state === '排队' || p.state === '批改中');
  const card = (it: SheetItem) => (
    <>
    <ItemCard
      key={it.id}
      it={it}
      working={working.has(it.id)}
      onChange={decide}
      onRecrop={async () => {
        const page = d && (await getImageBlob(d.pages[it.page].image));
        if (page) setRecrop({ it, page });
      }}
      onExplain={(ask) => explainOne(it.id, ask)}
      recorded={recorded?.get(sheetEntryId(it.id))}
      excerpt={(text, onlyNotes) => saveSheetExplanation(d!, it, text, onlyNotes)}
    />
    <div className="row wrap">
      {saved?.has(sheetEntryId(it.id)) ? <button onClick={() => go('m/' + sheetEntryId(it.id))}>已录入 · 查看错题</button> :
        <button className="primary" disabled={!saved || !!busy || working.has(it.id)} onClick={() => go('sheet-entry/' + it.id)}>加入错题</button>}
      {explainMarkdown(it) && <button disabled={!!busy} onClick={() => setNoteEdit({ id: it.id, body: explainMarkdown(it) || '' })}>加入笔记</button>}
    </div>
    {noteEdit?.id === it.id && <Card>
      <textarea aria-label="核对解析" rows={8} value={noteEdit.body} onChange={event => setNoteEdit({ id: it.id, body: event.target.value })} style={{ width: '100%' }} />
      <div className="row wrap">
        <button className="primary" disabled={!noteEdit.body.trim() || !!busy} onClick={async () => {
          if (!d) return;
          setBusy('保存笔记…');
          try {
            await saveSheetExplanation(d, it, noteEdit.body);
            setNoteEdit(null);
            setMsg('解析已保存，可在 Notes 查看。');
          } catch (error) { setMsg(explainError(error)); }
          finally { setBusy(''); }
        }}>保存解析到笔记</button>
        <button onClick={() => setNoteEdit(null)}>取消摘录</button>
      </div>
    </Card>}
    </>
  );
  const order = [...wrongs, ...rights];
  const auto = wrongs.find((x) => x.choice === '待定') || wrongs[0];
  const curId = pos === 'sum' ? 'sum' : pos && order.some((x) => x.id === pos) ? pos : auto ? auto.id : 'sum';
  curRef.current = curId;
  const cur = order.find((x) => x.id === curId);
  const goTo = (id: string) => {
    setPos(id);
    requestAnimationFrame(() => topRef.current?.scrollIntoView({ block: 'start' }));
  };
  /** 同一组（错的 / 对的）里前后一道；组的两头是总结页 */
  const step = (dir: 1 | -1) => {
    if (curId === 'sum') {
      const last = dir === -1 ? wrongs[wrongs.length - 1] || rights[rights.length - 1] : wrongs[0] || rights[0];
      if (last) goTo(last.id);
      return;
    }
    const grp = cur && needsExplain(cur) ? wrongs : rights;
    const i = grp.findIndex((x) => x.id === curId);
    const nx = grp[i + dir];
    goTo(nx ? nx.id : 'sum');
  };
  /** 保存本题选择。录入由单独的按钮开始。 */
  const decide = (x: SheetItem) => {
    update((dd) => ({ ...dd, items: dd.items.map((t) => (t.id === x.id ? x : t)) }));
  };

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
            <button onClick={() => setMsg('')}>关闭提示</button>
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
                逐题看批改结果，点「加入错题」核对并录入这一题。左右滑可翻题。AI 判的对错供参考。
              </p>
            )}
          </Card>
          {items.length > 0 && (
            <div className="sheet-stepper" ref={topRef}>
              <div className="row wrap sheet-dots" role="tablist" aria-label="题目">
                {wrongs.length > 0 && <span className="small muted">错的</span>}
                {wrongs.map((it) => (
                  <button
                    key={it.id}
                    role="tab"
                    aria-selected={curId === it.id}
                    aria-label={`第 ${it.no} 题${it.choice === '待定' ? '（还没决定）' : ''}`}
                    className={`sheet-dot wrong ${curId === it.id ? 'cur' : ''} ${it.choice !== '待定' ? 'done' : ''}`}
                    onClick={() => goTo(it.id)}
                  >
                    {it.no}
                  </button>
                ))}
                {rights.length > 0 && <span className="small muted">对的</span>}
                {rights.map((it) => (
                  <button key={it.id} role="tab" aria-selected={curId === it.id} aria-label={`第 ${it.no} 题`} className={`sheet-dot right ${curId === it.id ? 'cur' : ''} ${saved?.has(sheetEntryId(it.id)) ? 'done' : ''}`} onClick={() => goTo(it.id)}>
                    {it.no}
                  </button>
                ))}
                <button role="tab" aria-selected={curId === 'sum'} className={`sheet-dot sum ${curId === 'sum' ? 'cur' : ''}`} onClick={() => goTo('sum')}>
                  总结
                </button>
              </div>
              <div className="small muted">
                {cur ? (needsExplain(cur) ? `错的第 ${wrongs.indexOf(cur) + 1} / ${wrongs.length} 道` : `做对的第 ${rights.indexOf(cur) + 1} / ${rights.length} 道`) : '总结'}
                {undecided > 0 ? ` · 还有 ${undecided} 道没决定` : wrongs.length ? ' · 错题都看完了' : ''}
              </div>
            </div>
          )}
          {cur && (
            <div
              className="sheet-one"
              onTouchStart={(e) => {
                const t = e.touches[0];
                swipe.current = e.touches.length === 1 && !(e.target as HTMLElement).closest('input, textarea, button, .katex-display') ? { x: t.clientX, y: t.clientY } : null;
              }}
              onTouchEnd={(e) => {
                const s0 = swipe.current;
                swipe.current = null;
                if (!s0) return;
                const t = e.changedTouches[0];
                const dx = t.clientX - s0.x;
                if (Math.abs(dx) > 90 && Math.abs(t.clientY - s0.y) < 50) step(dx < 0 ? 1 : -1);
              }}
            >
              {card(cur)}
              <div className="row sheet-nav">
                <button onClick={() => step(-1)}>← 上一题</button>
                <span style={{ flex: 1 }} />
                <button className={cur.choice === '待定' ? '' : 'primary'} onClick={() => step(1)}>
                  {(needsExplain(cur) ? wrongs : rights).indexOf(cur) === (needsExplain(cur) ? wrongs : rights).length - 1 ? '看总结 →' : '下一题 →'}
                </button>
              </div>
            </div>
          )}
          {curId === 'sum' && items.length > 0 && (
            <Card className="sheet-sum">
              <h2 className="sheet-h">总结</h2>
              {wrongs.length > 0 && (
                <>
                  <p className="small muted">做错 / 没写 / 拿不准的 {wrongs.length} 道（点一道回去看）</p>
                  <ul className="plain sheet-sum-list">
                    {wrongs.map((it) => (
                      <li key={it.id} className={it.choice === '待定' ? 'todo' : ''}>
                        <button className="linkish" onClick={() => goTo(it.id)}>
                          第 {it.no} 题
                        </button>{' '}
                        <Badge tone={VERDICT_TONE[it.verdict]}>{it.verdict}</Badge> {saved?.has(sheetEntryId(it.id)) ? '已录入' : '未录入'}
                      </li>
                    ))}
                  </ul>
                </>
              )}
              {rights.length > 0 && (
                <>
                  <p className="small muted">做对的 {rights.length} 道（默认不加；值得收藏的可以改成好题）</p>
                  <ul className="plain sheet-sum-list">
                    {rights.map((it) => (
                      <li key={it.id}>
                        <button className="linkish" onClick={() => goTo(it.id)}>
                          第 {it.no} 题
                        </button>{' '}
                        {saved?.has(sheetEntryId(it.id)) ? '已录入' : '未录入'}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </Card>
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
  onStart: (pages: Blob[], keys: Blob[]) => void;
}) {
  const [pages, setPages] = useState<Blob[]>([]);
  const [keys, setKeys] = useState<Blob[]>([]);
  /** 拍完先裁：和录题一样，可以旋转、切掉旁边不要的 */
  const [crop, setCrop] = useState<{ queue: Blob[]; target: 'pages' | 'keys' } | null>(null);
  const pick = async (files: File[], target: 'pages' | 'keys') => {
    const queue: Blob[] = [];
    for (const f of files) queue.push(await compressImage(f, 2000, 0.85));
    if (queue.length) setCrop({ queue, target });
  };
  const advance = () => {
    if (!crop) return;
    const rest = crop.queue.slice(1);
    setCrop(rest.length ? { queue: rest, target: crop.target } : null);
  };
  return (
    <>
      <Card>
        <p className="muted small">
          一张作业、一页试卷上有很多题时用这个：拍整页，AI 按题分开、判对错，你可以逐题核对并加入错题或好题。有答案页的话一起拍上，判得更准。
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
            <input type="file" accept="image/*" multiple hidden aria-label="作业页" onChange={(e) => (pick([...(e.target.files || [])], 'pages'), (e.target.value = ''))} />
          </label>
          <label className="btn">
            📗 拍答案页（选填）
            <input type="file" accept="image/*" multiple hidden aria-label="答案页" onChange={(e) => (pick([...(e.target.files || [])], 'keys'), (e.target.value = ''))} />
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
        <p className="small muted">拍完每张先裁一下（可以旋转），只留这一页；题太多（超过 25 道）的话分成两半拍。批改只看照片，不用自己框题。</p>
        <button className="primary" disabled={!pages.length || !!p.busy || p.noKey} onClick={() => p.onStart(pages, keys)}>
          开始批改
        </button>
        {p.noKey && <p className="small warn-text">整页批改要用 AI，先在设置里填 API Key。</p>}
        {p.busy && <p className="small muted">{p.busy}</p>}
      </Card>
      {crop && (
        <PhotoCropper
          key={crop.queue.length}
          src={crop.queue[0]}
          title={`${crop.target === 'keys' ? '裁答案页' : '裁作业页'}${crop.queue.length > 1 ? `（还有 ${crop.queue.length - 1} 张）` : ''}：只留这一页，可以旋转`}
          onCancel={advance}
          onDone={(b) => {
            (crop.target === 'pages' ? setPages : setKeys)((xs) => [...xs, b]);
            advance();
          }}
        />
      )}
    </>
  );
}
