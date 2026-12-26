import { mistakeDue } from '../lib/reviewPreferences';
import { submissionImages } from '../lib/noteVariants';
import BrowseDates, { useBrowseDates, inBrowseDates } from '../ui/BrowseDates';
import { PrintWordPicker } from '../ui/VocabPrint';
import { loadVocabPrint, selectPrintWords } from '../lib/vocabPrint';
import { getNoteVariants } from '../lib/noteVariants';
import RemoteCleanup from '../ui/RemoteCleanup';
import {localDay,sourceLabel} from '../lib/variantDisplay';
import Worksheet from "../ui/Worksheet";
/**
 * 家长后台（Berry 用）：统一看妹妹的全部错题和 Notes → 出变式（DeepSeek / ChatGPT / 自己写）→ 看过改过 → 打印 / 发到 iPad。
 * 数据流见 lib/parent.ts。家长设备只读：在这里不改妹妹的错题，只出题。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Card } from '../components';
import {assignment,pack,queueRequest,receive,requestSources} from '../lib/assignments';
import { makeVariant } from '../lib/ai';
import { db } from '../lib/db';
import { isParentDevice, setParentDevice } from '../lib/device';
import { mistakeNoteId, mistakeTitle, placeOf } from '../lib/kb';
import { fetchRemoteImage, IMAGE_SYNC_KEY, type ImageSyncState } from '../lib/imageSync';
import { explainError } from '../lib/llm';
import { alive, putImage, useImageURL, useLive } from '../lib/mistakes';
import {
  addDrafts,
  getDrafts,
  getParentState,
  importFromRepo,
  parseVariants,
  patchDraft,
  pullMirror,
  PARENT_IMG,
  retractSent,
  saveDrafts,
  sendDrafts,
  type VariantDraft,
} from '../lib/parent';
import { DEFAULT_SETTINGS, loadSettings, type Settings } from '../lib/settings';
import { compressImage } from '../lib/image';
import { dayStart } from '../lib/srs';
import { getTbSource, setTbSource } from '../lib/textbook';
import type { Mistake, MistakeStatus, Note } from '../lib/types';
import { NoteView } from '../ui/MistakeNote';
import QuestionView, { FigMd } from '../ui/QuestionView';
import { AnswerKey } from './MistakePage';
import { setPrintIds } from './PrintPage';

type Tab = '总览' | '错题' | '变式' | 'ChatGPT';
const SUBS = ['数学', '物理', '化学', '生物', '英语', '语文'] as const;
const STATUSES: MistakeStatus[] = ['待复盘', '巩固中', '待变式验证', '已掌握'];
const fmt = (t?: number) => (t ? new Date(t).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false }) : '—');

function download(name: string, text: string) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
async function copy(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

export default function ParentPage({ go }: { go: (r: string) => void }) {
  const parent = isParentDevice();
  const data = useLive(async () => {
    const [ms, ns, drafts, st, src, img] = await Promise.all([db.mistakes.toArray(), db.notes.toArray(), getDrafts(), getParentState(), getTbSource(), db.kv.get(IMAGE_SYNC_KEY)]);
    return { ms: ms.filter(alive), ns, drafts, st, hasToken: !!src.token, img: img?.value as ImageSyncState | undefined };
  }, []);
  const [tab, setTab] = useState<Tab>('总览');
  const [sel, setSel] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState('');
  const papers=useLive(()=>db.kv.where('key').startsWith('paper:').reverse().limit(30).toArray(),[])||[]
  const [printing,setPrinting]=useState<false|VariantDraft[]|'daily'>(false);
  const words = useLive(loadVocabPrint, [])?.recommended || [];
  const [auto,setAuto]=useState(()=>localStorage.getItem('parentAutoPull')!=='0');
  const activePull = useRef(false);
  const lastPullAttempt = useRef(0);
  useEffect(() => {
    if (printing || !parent || !data?.hasToken || !auto) return;
    const refresh = () => {
      if (document.visibilityState !== 'visible' || !navigator.onLine || Date.now() - lastPullAttempt.current < 15000) return;
      void pull();
    };
    const first = setTimeout(refresh, 350);
    const timer = setInterval(refresh, 60000);
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('online', refresh);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('online', refresh);
    };
  }, [parent, data?.hasToken, auto, !!printing]);
  if (!data) return <p className="muted">加载中…</p>;
  const { ms, ns, drafts, st, hasToken } = data;

  if (!parent || !hasToken) return <Setup parent={parent} hasToken={hasToken} localCount={ms.length} />;
  const printable=drafts.filter(d=>d.stem.trim()&&d.answer.trim());
  if (printing) return <DraftPrint daily={printing==='daily'} drafts={printing==='daily'?printable:printing} ms={ms} onBack={() => setPrinting(false)} />;

  async function pull() {
    if (activePull.current) return;
    activePull.current = true;
    lastPullAttempt.current = Date.now();
    setBusy('正在拉取…');
    setMsg('');
    try {
      const r = await pullMirror();
      setMsg(`拉取好了，清除失效缓存 ${r.cleared} 张：${r.mistakes} 道错题、${r.notes} 篇 Notes、${r.vocab} 条单词本记录（iPad 在 ${fmt(r.savedAt)} 同步的）`);
    } catch (e) {
      setMsg('拉取失败：' + explainError(e));
    } finally {
      activePull.current = false;
      setBusy('');
    }
  };
  const waiting = drafts.filter((d) => !d.sentAt).length;
  const img = data.img;
  return (
    <div className="page parent">
      <div className="row wrap" style={{ justifyContent: 'space-between' }}>
        <h1>家长后台</h1>
        <div className="row">
          <span className="muted small">
            数据：iPad {fmt(st.savedAt)} 同步 · 本机 {fmt(st.pulledAt)} 拉取
          </span>
          <button disabled={!!busy || !st.pulledAt} onClick={() => go('vocab')}>单词本 / 打印词表</button>
          <label className="small"><input type="checkbox" checked={auto} onChange={e=>{setAuto(e.target.checked);localStorage.setItem('parentAutoPull',e.target.checked?'1':'0')}}/>打开或前台时自动拉取</label>
          <button className="primary" disabled={!!busy} onClick={pull}>
            {busy || '拉取最新'}
          </button>
        </div>
      </div>
      {msg && <p className="small">{msg}</p>}
      {st.pulledAt && <Card title="今日待办 · 以最近上传为准">
        {(!st.savedAt||new Date(st.savedAt).toDateString()!==new Date().toDateString()) && <p className="warn-text">快照非今日，请先拉取，以下仅为历史进度</p>}
        {words.length>0 && <button onClick={()=>go('vocab')}>推荐打印词汇 {words.length} · 查看打印</button>}
        <button onClick={()=>setTab('错题')}>选择出题 · 待变式且无题 {ms.filter(m=>m.status==='待变式验证'&&!m.variants.length&&!drafts.some(d=>d.mistakeId===m.id)).length}</button>
        <button onClick={()=>setTab('变式')}>审核 / 下发 {waiting}</button>
        <button onClick={()=>setTab('ChatGPT')}>导入结果</button>
        <button disabled={!words.length&&!printable.length} onClick={()=>setPrinting('daily')}>纸笔预览 · 自选变式与词汇</button>
        {!!papers.length&&<details><summary>纸笔记录 · 仅家长核对，不计复习</summary>{papers.map(({key,value})=>{
          const p=value as {title:string;at:number;variants:string[][];words:[string,number][];checked?:boolean}
          return <p key={key}>{fmt(p.at)} · {p.title} · {p.variants?.length || 0} 题 / {p.words?.length || 0} 词
          {(p.variants || []).map(([id,mid])=><span key={id}> · {ms.find(m=>m.id===mid)?.subject} {id.slice(-5)} {ms.find(m=>m.id===mid)?.variants.find(v=>v.pid===id)?.doneAt?'已回传':'待核对'}</span>)}
          <button onClick={()=>db.kv.put({key,value:{...p,checked:!p.checked}})}>{p.checked?'已人工核对 · 撤回':'确认已人工核对'}</button></p>
        })}</details>}
        <Worksheet ms={ms} ns={ns} savedAt={st.savedAt}/>
      </Card>}
      {st.pulledAt && <ImageStatus img={img} />}
      {st.pulledAt&&<RemoteCleanup/>}
      {!st.pulledAt && <p className="pwarn small">第一次用：先点右上角「拉取最新」，把妹妹 iPad 同步上来的错题、Notes 和单词本 拉到这台设备。</p>}
      <div className="seg wrap" role="tablist">
        {(['总览', '错题', '变式', 'ChatGPT'] as Tab[]).map((t) => (
          <button key={t} role="tab" aria-selected={tab === t} className={tab === t ? 'on' : ''} onClick={() => setTab(t)}>
            {t === '变式' ? `变式题${drafts.length ? `（${waiting} 待发 / 共 ${drafts.length}）` : ''}` : t === 'ChatGPT' ? 'ChatGPT 导入' : t}
          </button>
        ))}
      </div>
      {tab === '总览' && <Overview ms={ms} ns={ns} drafts={drafts} onPick={(sub) => { setTab('错题'); setSel(new Set()); setFilterSub(sub); }} />}
      {tab === '错题' && <MistakeList ms={ms} ns={ns} drafts={drafts} sel={sel} setSel={setSel} go={go} onMade={() => setTab('变式')} />}
      {tab === '变式' && <Drafts drafts={drafts} ms={ms} onPrint={setPrinting} />}
      {tab === 'ChatGPT' && <ChatGPTTab ms={ms} ns={ns} st={st} onImported={() => setTab('变式')} />}
      <hr />
      <p className="muted small">
        这台是家长的设备：只从仓库拉数据来看，不上传。在这里打开错题、做复习改动的只是这台的副本，不会回到她的 iPad；要改题目请在她的 iPad 上改。
        图片：她的 iPad 打开时会把错题和 Notes 用到的图传上来（每批 20 张）；进度看页面上方的 📷 那一行。{' '}
        <button
          className="ghost link small"
          onClick={async () => {
            if (!confirm('这台不再作为家长的设备？会清掉这台上的副本数据、草稿和 token（不影响她的 iPad 和仓库）。')) return;
            await db.delete();
            setParentDevice(false);
            location.reload();
          }}
        >
          这台不再作为家长设备
        </button>
      </p>
    </div>
  );
}
// 总览点科目 → 错题页按这一科筛（跨组件传一下，免得再引入状态库）
let pendingSub = '';
function setFilterSub(s: string) {
  pendingSub = s;
}

// ---------------- 第一次设置 ----------------
function Setup({ parent, hasToken, localCount }: { parent: boolean; hasToken: boolean; localCount: number }) {
  const [token, setToken] = useState('');
  const [msg, setMsg] = useState('');
  return (
    <div className="page">
      <h1>家长后台</h1>
      <p>
        在<b>你自己的</b>手机 / 电脑 / 平板上打开这个网址，就能看到妹妹的全部错题和 Notes，出变式题、打印给她，或者发到她的 iPad 上复习。
      </p>
      <Card title="怎么连到妹妹的数据">
        <ol className="small">
          <li>妹妹的 iPad 已经在自动同步文字数据到你的私有仓库（「用量与备份」里的「自动同步」）；图片也会跟着传（每次最多 20 张，慢慢传完）。</li>
          <li>这台设备填一个 token：和 iPad 上那个一样的 fine-grained token 就行，权限要 <b>Contents: Read and write</b>（发题给 iPad 要写入）。token 只存在这台设备上。</li>
          <li>标记「这台是家长的设备」：这台以后只从仓库<b>拉</b>数据来看，不会往回传，不会覆盖她 iPad 上的东西。</li>
          <li>想用 DeepSeek 出题：在这台设备的「设置」里填 API Key（Key 也只存在本机）。用 ChatGPT 出题不需要。</li>
        </ol>
      </Card>
      {!hasToken && (
        <div className="row wrap">
          <input type="password" aria-label="GitHub token" value={token} onChange={(e) => setToken(e.target.value)} placeholder="github_pat_…" autoComplete="off" style={{ flex: 1, minWidth: 260 }} />
          <button
            disabled={!token.trim()}
            onClick={async () => {
              await setTbSource({ token: token.trim() });
              setMsg('token 存好了');
            }}
          >
            保存 token
          </button>
        </div>
      )}
      {hasToken && <p className="small">✓ token 已经填好了</p>}
      {!parent && (
        <>
          {localCount > 0 && (
            <p className="pwarn small">
              ⚠️ 这台设备上已经有 {localCount} 道错题。<b>如果这是妹妹自己的 iPad，千万不要标记</b>：标记以后这台不再上传，而且「拉取」会用仓库里的数据替换本机的。
            </p>
          )}
          <button
            className="primary"
            onClick={() => {
              if (localCount > 0 && !confirm(`这台设备上有 ${localCount} 道错题。确定这是你（家长）的设备，不是妹妹的 iPad？`)) return;
              setParentDevice(true);
              location.reload();
            }}
          >
            这台是家长的设备
          </button>
        </>
      )}
      {msg && <p className="small">{msg}</p>}
    </div>
  );
}

// ---------------- 总览 ----------------
function Overview({ ms, ns, drafts, onPick }: { ms: Mistake[]; ns: Note[]; drafts: VariantDraft[]; onPick: (s: string) => void }) {
  const now = Date.now();
  const week = dayStart(now, -6);
  const noteIds = new Set(ns.filter((n) => n.mistakeId && n.markdown.trim()).map((n) => n.mistakeId!));
  const rows = SUBS.map((s) => {
    const xs = ms.filter((m) => m.subject === s);
    return {
      s,
      n: xs.length,
      week: xs.filter((m) => m.createdAt >= week).length,
      due: xs.filter((m) => m.status !== '待复盘' && m.status !== '已掌握' && m.srs.nextReviewAt < dayStart(now, 1)).length,
      todo: xs.filter((m) => m.status === '待复盘').length,
      done: xs.filter((m) => m.status === '已掌握').length,
      core: xs.filter((m) => m.core?.status === '待确认' || !m.core?.text).length,
      note: xs.filter((m) => noteIds.has(m.id)).length,
      v: xs.filter((m) => m.variants.length || drafts.some((d) => d.mistakeId === m.id)).length,
    };
  }).filter((r) => r.n);
  const recent = [...ms].filter((m) => !m.microOf).sort((a, b) => b.createdAt - a.createdAt).slice(0, 8);
  const own = ns.filter((n) => !n.mistakeId).length;
  if (!ms.length) return <p className="muted">还没有数据：点右上角「拉取最新」。</p>;
  return (
    <>
      <div className="table-wrap">
        <table className="ptable">
          <thead>
            <tr>
              <th>科目</th>
              <th>错题</th>
              <th>近 7 天新增</th>
              <th>没复盘</th>
              <th>今天该复习</th>
              <th>已掌握</th>
              <th>一句话没写 / 待确认</th>
              <th>写了笔记</th>
              <th>有变式</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.s}>
                <td>
                  <button className="ghost link" onClick={() => onPick(r.s)}>
                    {r.s}
                  </button>
                </td>
                <td>{r.n}</td>
                <td>{r.week}</td>
                <td>{r.todo}</td>
                <td>{r.due}</td>
                <td>{r.done}</td>
                <td>{r.core}</td>
                <td>{r.note}</td>
                <td>{r.v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">另外还有 {own} 篇她自己整理的 Notes（不对应错题）。点科目名看这一科的错题。</p>
      <h3>最近录的题</h3>
      <ul className="plain">
        {recent.map((m) => (
          <li key={m.id} className="small">
            <span className="muted">{new Date(m.createdAt).toLocaleDateString('zh-CN')} · {m.subject} · </span>
            <FigMd text={mistakeTitle(m)} inline />
          </li>
        ))}
      </ul>
    </>
  );
}

// ---------------- 错题：筛选、勾选、出变式 ----------------
function MistakeList({ ms, ns, drafts, sel, setSel, go, onMade }: { ms: Mistake[]; ns: Note[]; drafts: VariantDraft[]; sel: Set<string>; setSel: (s: Set<string>) => void; go: (r: string) => void; onMade: () => void }) {
  const [sub, setSub] = useState(() => {
    const s = pendingSub;
    pendingSub = '';
    return s;
  });
  const [status, setStatus] = useState('');
  const [q, setQ] = useState('');
  const [noV, setNoV] = useState(false);
  const [dueOnly, setDueOnly] = useState(false);
  const reviewSettings = useLive(async () => ({ fullLoop: ((await db.kv.get('settings'))?.value as Partial<Settings> | undefined)?.fullLoop || DEFAULT_SETTINGS.fullLoop }), []);
  const [open, setOpen] = useState<string | null>(null);
  const [notePick, setNotePick] = useState<string[]>([]);
  const [shared, setShared] = useState<string[]>([]);
  const [combine, setCombine] = useState(true);
  const dates = useBrowseDates('parent-mistakes');
  const noteDates = useBrowseDates('parent-notes');
  const ownNotes = ns.filter(n => !n.mistakeId && n.markdown.trim());
  const chosenNotes = ownNotes.filter(n => notePick.includes(n.id));
  const noteGroups = new Map<string, Note[]>();
  for (const note of ownNotes) {
    if ((sub && note.subject !== sub) || !inBrowseDates(note.updatedAt || note.createdAt, noteDates)) continue;
    const key = note.subject + ' · ' + placeOf(note.subject, note.nodeId).title;
    const group = noteGroups.get(key);
    if (group) group.push(note);
    else noteGroups.set(key, [note]);
  }
  const [perQ, setPerQ] = useState(1);
  const [ask, setAsk] = useState('');
  const [limits,setLimits]=useState('每日总量优先于每题建议，不必凑数。数学最多5（4简洁选择+1建模大题），物理最多3选择+1情境建模大题，可只选一科出大题。化学、生物各2–3选择，不出大题。其余简洁，考逻辑、原理、条件和概念辨析。');
  const [perItem,setPerItem]=useState<Record<string,string>>({});
  const [stars,setStars]=useState(-1);
  const [onlyFollowing, setOnlyFollowing] = useState(false);
  type Mark={stars:number;hidden:boolean};
  const marks=useLive(async()=>Object.fromEntries((await db.kv.where('key').startsWith('attention:').toArray()).map(r=>[r.key.slice(10),r.value as Mark])),[])||{};
  const mark=(id:string,p:Partial<Mark>)=>db.kv.put({key:'attention:'+id,value:{...marks[id],...p}});
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  const [stop, setStop] = useState<AbortController | null>(null);
  const noteOf = useMemo(() => new Map(ns.map((n) => [n.id, n])), [ns]);
  const allMatchingMistakes = useMemo(() => {
    const k = q.trim().toLowerCase();
    return ms
      .filter((m) => (!sub || m.subject === sub) && (!status || m.status === status))
      .filter(m=>(!onlyFollowing || !marks[m.id]?.hidden)&&(stars<0||(marks[m.id]?.stars||0)===stars))
      .filter((m) => !noV || (!m.variants.length && !drafts.some((d) => d.mistakeId === m.id)))
      .filter((m) => !k || [m.stem.markdown, m.core?.text, noteOf.get(mistakeNoteId(m.id))?.markdown, placeOf(m.subject, m.nodeIds[0]).title,placeOf(m.subject,m.nodeIds[0]).detail].join(' ').toLowerCase().includes(k))
      .sort((a, b) => (b.source.date || '').localeCompare(a.source.date || '') || b.createdAt - a.createdAt);
  }, [stars,marks,onlyFollowing,ms, sub, status, q, noV, drafts, noteOf]);
  const dueIds = new Set(ms.filter(m => mistakeDue(m, reviewSettings || DEFAULT_SETTINGS, dates.start)).map(m => m.id));
  const list = allMatchingMistakes.filter(m => dueOnly ? dueIds.has(m.id) : inBrowseDates(m.createdAt, dates));
  const [chapters,setChapters]=useState(false);
  const sections=new Map<string,Mistake[]>();
  for(const m of list){
    const p=placeOf(m.subject,m.nodeIds[0]);
    const key=chapters?[m.subject,p.title,p.detail].filter(Boolean).join(' › '):'';
    if(!sections.has(key)) sections.set(key,[]);
    sections.get(key)!.push(m);
  }
  const picked = ms.filter((m) => sel.has(m.id));
  const toggle = (id: string) => {
    const s = new Set(sel);
    if (s.has(id)) s.delete(id);
    else s.add(id);
    setSel(s);
  };
  const deepseek = async () => {
    if (!(await loadSettings()).apiKey) return setMsg('这台设备还没填 DeepSeek 的 API Key：到「设置」里填（只存在本机）。或者用「用 ChatGPT 出变式」。');
    const ac = new AbortController();
    setStop(ac);
    setMsg('');
    let ok = 0;
    const fail: string[] = [];
    try {
      for (const [i, m] of picked.entries()) {
        const avoid = [...m.variants.map((v) => v.stem), ...drafts.filter((d) => d.mistakeId === m.id).map((d) => d.stem)];
        for (let k = 0; k < perQ; k++) {
          if (ac.signal.aborted) break;
          setBusy(`第 ${i + 1}/${picked.length} 题${perQ > 1 ? ` 第 ${k + 1} 道` : ''}：出题、独立校验中…`);
          const v = await makeVariant(m, { signal: ac.signal, note: shared.includes(mistakeNoteId(m.id)) ? noteOf.get(mistakeNoteId(m.id))?.markdown : undefined, ask: [ask, dueIds.has(m.id) ? '错题复习已到期，换情境或条件检验迁移' : ''].filter(Boolean).join('\n'), avoid }).catch((e) => {
            if (!ac.signal.aborted) fail.push(`${mistakeTitle(m).slice(0, 16)}（${explainError(e)}）`);
            return null;
          });
          if (v) {
            await addDrafts([{ mistakeId: m.id, stem: v.stem, options: v.options, answer: v.answer, solution: v.solution, changed: v.changed, source: 'DeepSeek', checked: true, ask: ask.trim() || undefined }]);
            avoid.push(v.stem);
            ok++;
          } else if (!ac.signal.aborted && !fail.some((f) => f.startsWith(mistakeTitle(m).slice(0, 16)))) fail.push(`${mistakeTitle(m).slice(0, 16)}（两次解出来答案对不上，没出）`);
        }
      }
    } finally {
      setBusy('');
      setStop(null);
    }
    setMsg(`出好 ${ok} 道，放在「变式题」里等你看。${fail.length ? `没出成：${fail.join('；')}` : ''}`);
    if (ok && !fail.length) onMade();
  };
  const subs = SUBS.filter((s) => ms.some((m) => m.subject === s));
  return (
    <>
      <div className="row wrap">
        <div className="seg wrap">
          <button className={!sub ? 'on' : ''} onClick={() => setSub('')}>
            全部
          </button>
          {subs.map((s) => (
            <button key={s} className={sub === s ? 'on' : ''} onClick={() => setSub(s)}>
              {s}
            </button>
          ))}
        </div>
        <select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="状态">
          <option value="">全部状态</option>
          {STATUSES.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        <label className="check small">
          <input type="checkbox" checked={noV} onChange={(e) => setNoV(e.target.checked)} /> 只看还没出过变式的
        </label>
      </div>
      <input type="search" aria-label="搜错题" placeholder="搜题目、一句话、笔记、专题" value={q} onChange={(e) => setQ(e.target.value)} style={{ width: '100%' }} />
      <div className="row wrap small" style={{ margin: '8px 0' }}>
        <label className="check"><input type="checkbox" checked={dueOnly} onChange={e => setDueOnly(e.target.checked)} />到期错题</label>
        {dueOnly ? <span>含逾期，不限录入日期</span> : <BrowseDates range={dates} />}
        <span>{!dueOnly && dates.today && !list.length ? '今天没有符合条件的错题，可切换到全部。' : list.length + ' 道 · 日期从新到旧'}</span>
        <button className="ghost" onClick={() => setSel(new Set([...sel, ...list.map((m) => m.id)]))}>
          全选这些
        </button>
        <details className="card">
        <summary>选择独立 Notes{chosenNotes.length ? ' · 已选 ' + chosenNotes.length + ' 篇' : ''}</summary>
        <BrowseDates range={noteDates} />
        {[...noteGroups].map(([chapter, notes]) => <section key={chapter}>
          <h4>{chapter}</h4>
          {notes.map(note => <label key={note.id} className="row small">
            <input type="checkbox" checked={notePick.includes(note.id)} onChange={e =>
              setNotePick(current => e.target.checked ? [...current, note.id] : current.filter(id => id !== note.id))} />
            {note.title}
          </label>)}
        </section>)}
        {!noteGroups.size && <p className="muted">当前科目没有独立 Notes</p>}
      </details>
      {sel.size > 0 && (
          <button className="ghost" onClick={() => setSel(new Set())}>
            清空（已选 {sel.size}）
          </button>
        )}
      </div>
      <label>关注优先 <select value={stars} onChange={e=>setStars(+e.target.value)}>{['全部','未标','★ 基本 OK','★★ 观察','★★★ 跟进'].map((x,i)=><option key={x} value={i-1}>{x}</option>)}</select></label>
      <label><input type="checkbox" checked={onlyFollowing} onChange={e=>setOnlyFollowing(e.target.checked)}/>只看仍关注的错题</label>
      <details><summary>ChatGPT 每日上限和题型（可改）</summary><textarea rows={4} style={{width:'100%'}} value={limits} onChange={e=>setLimits(e.target.value)}/></details>
      <button onClick={()=>setChapters(!chapters)}>{chapters?'返回列表':'按章节分组'}</button>
      {[...sections].map(([name,items])=><section key={name}>
      {name&&<h3>{name} · {items.length}</h3>}
      <ul className="plist">
        {items.map((m) => {
          const p = placeOf(m.subject, m.nodeIds[0]);
          const n = noteOf.get(mistakeNoteId(m.id));
          const dn = drafts.filter((d) => d.mistakeId === m.id).length;
          return (
            <li key={m.id} className={sel.has(m.id) ? 'on' : ''}>
              <input type="checkbox" className="pick" aria-label="选这题" checked={sel.has(m.id)} onChange={() => toggle(m.id)} />
              <div className="pmain">
                {sel.has(m.id) && n?.markdown.trim() && <label className="small">
                  <input type="checkbox" checked={shared.includes(n.id)} onChange={e =>
                    setShared(current => e.target.checked ? [...current, n.id] : current.filter(id => id !== n.id))} />
                  附上这道错题的笔记
                </label>}
                {sel.has(m.id)&&<input aria-label="逐题要求" placeholder="本题要求（可选）" value={perItem[m.id]||''} onChange={e=>setPerItem({...perItem,[m.id]:e.target.value})}/>}
                <div>{[1,2,3].map(n=><button key={n} aria-label={n+'星'} onClick={()=>mark(m.id,{stars:marks[m.id]?.stars===n?0:n})}>{n<=(marks[m.id]?.stars||0)?'★':'☆'}</button>)}
                <button onClick={()=>mark(m.id,{hidden:!marks[m.id]?.hidden})}>{marks[m.id]?.hidden?'恢复关注':'已放心'}</button>
                {m.microOf && <Badge>微卡片</Badge>} {m.studyGroup} {dn?'有草稿或已发':m.status==='待变式验证'&&!m.variants.length?'待出题':''}</div>
                <button className="ghost prow"  onClick={() => setOpen(open === m.id ? null : m.id)}>
                  <span className="kb-where">
                    {m.subject} · {[p.title, p.detail].filter(Boolean).join(' › ') || '没挂知识点'}
                  </span>
                  <span className="kb-title">
                    <FigMd text={mistakeTitle(m)} inline />
                  </span>
                  <span className="pmeta">
                    {m.source.kind} {m.source.date} · {m.status}{dueIds.has(m.id) ? ' · 到期' : ''}
                    {n?.markdown.trim() ? ' · 📝 有笔记' : ''}
                    {m.variants.length ? ` · 已有变式 ${m.variants.length}` : ''}
                    {dn ? ` · 草稿 ${dn}` : ''}
                  </span>
                </button>
                {open === m.id && (
                  <div className="pdetail">
                    <div className="pimgs">
                      {(m.images.stem ? [m.images.stem] : m.images.photos).map((id) => (
                        <RemoteImg key={id} id={id} label="原题照片" />
                      ))}
                      {m.images.mine && <RemoteImg id={m.images.mine} label="她的作答" />}
                      {m.images.key && <RemoteImg id={m.images.key} label="答案图" />}
                    </div>
                    <QuestionView stem={m.stem.markdown} options={m.stem.options} figures={m.images.figures} />
                    <div className="small">
                      <b>答案：</b>
                      <AnswerKey m={m} />
                    </div>
                    {m.core?.text && <p className="small">💡 {m.core.text}</p>}
                    {n?.markdown.trim() && (
                      <div className="small">
                        <b>📝 她的笔记</b>
                        <NoteView markdown={n.markdown} />
                      </div>
                    )}
                    <div className="row small">
                      <button
                        onClick={async () => {
                          await addDrafts([{ mistakeId: m.id, stem: '', answer: '', solution: '', source: '家长', checked: false }]);
                          onMade();
                        }}
                      >
                        ✍️ 自己出一道
                      </button>
                      <a href={`#/m/${m.id}`}>↗ 在应用里打开这题</a>
                    </div>
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul></section>)}
      {(picked.length > 0 || chosenNotes.length > 0) && (
        <div className="pbar">
          <b>已选 {picked.length} 道错题 · {chosenNotes.length} 篇 Notes</b>
          <label><input type="checkbox" checked={combine} onChange={e => setCombine(e.target.checked)} /> 合成 1 道题</label>
          <details><summary>{combine ? "当前组合" : "分组出题来源"} · {picked.length + chosenNotes.length} 项</summary>
            {picked.map(m => <button key={m.id} onClick={() => toggle(m.id)}>{mistakeTitle(m)} ×</button>)}
            {chosenNotes.map(n => <button key={'note-'+n.id} onClick={() => setNotePick(ids => ids.filter(id => id !== n.id))}>{n.title} ×</button>)}
          </details>
          <label className="small">
            每题
            <select value={combine ? 1 : perQ} disabled={combine} onChange={(e) => setPerQ(+e.target.value)} aria-label="每题几道">
              {[1, 2, 3].map((x) => (
                <option key={x} value={x}>
                  {x}
                </option>
              ))}
            </select>
            道
          </label>
          <input aria-label="出题要求" placeholder="要求（可不填）：难一点 / 换成大题 / 考易错点…" value={ask} onChange={(e) => setAsk(e.target.value)} style={{ flex: 1, minWidth: 200 }} />
          <button className="primary" onClick={async()=>{try{
            const p=await pack(assignment(picked,ns.filter(n=>shared.includes(n.id)),combine ? 1 : perQ,[limits,ask,...picked.filter(m=>perItem[m.id]).map(m=>m.id+' '+perItem[m.id])].join('\n'),chosenNotes,chosenNotes.length || picked.length > 1 ? combine : undefined,dueIds));
            if(!confirm('核对选题与资料\n'+p.questions.map(q=>q.material.slice(0,160)).join('\n')))return;
            if(confirm('确定：写入私有仓库请求队列。取消：仅下载本地请求包。')){
              await queueRequest(p);
              const instruction='处理出题请求 '+p.requestId;
              setMsg(await copy(instruction)?'已复制指令，请发给已授权的小周。':'请求已保存，请到 ChatGPT 导入页复制指令。');
            }else{
              const key='parentRequest:'+p.requestId;
              if(!await db.kv.get(key))await db.kv.put({key,value:{...requestSources(p),ask:p.ask,state:'本地导出'}});
              download(p.requestId+'.json',JSON.stringify(p,null,2));
            }
          }catch(e){setMsg(String(e))}}}>用 ChatGPT 出变式</button>
          {stop ? (
            <button onClick={() => stop.abort()}>停</button>
          ) : (
            <button disabled={!!chosenNotes.length || (combine && picked.length > 1)} onClick={deepseek}>
              DeepSeek 出变式
            </button>
          )}

          <button
            onClick={() => {
              setPrintIds(picked.map((m) => m.id));
              go('print');
            }}
          >
            打印原题
          </button>
          {busy && <span className="small">{busy}</span>}
        </div>
      )}
      {msg && <p className="small">{msg}</p>}
    </>
  );
}

// ---------------- 变式题：看、改、打印、发到 iPad ----------------
function Drafts({ drafts, ms, onPrint }: { drafts: VariantDraft[]; ms: Mistake[]; onPrint: (rows:VariantDraft[]) => void }) {
  // 「自己出一道」新建的空题直接打开编辑
  const [edit, setEdit] = useState<string | null>(null);
  const blank = [...drafts].sort((a, b) => b.createdAt - a.createdAt).find((d) => !d.stem.trim())?.id;
  useEffect(() => {
    if (blank) setEdit(blank);
  }, [blank]);
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [show, setShow] = useState<'待发' | '已发' | '全部'>('待发');
  const byId = new Map(ms.map((m) => [m.id, m]));
  const variantDates = useBrowseDates('parent-variants');
  const [day,setDay]=useState('');
  const sent=drafts.filter(d=>d.sentAt&&(day ? localDay(d.sentAt)===day : inBrowseDates(d.sentAt, variantDates)));
  const list = (show==='已发'?sent:drafts.filter(d=>(show==='全部'||!d.sentAt) && inBrowseDates(d.sentAt || d.createdAt, variantDates))).sort((a,b)=>show==='已发'?b.sentAt!-a.sentAt!:b.createdAt-a.createdAt);
  const picked = list.filter((d) => d.pick && d.stem.trim() && d.answer.trim());
  /** 删掉：发过的同时从她的 iPad 上拿掉 */
  const remove = async (ds: VariantDraft[]) => {
    const sent = ds.filter((d) => d.sentAt || byId.get(d.mistakeId || '')?.variants.some((v) => v.pid === d.id));
    const q = sent.length ? `删掉这 ${ds.length} 道？其中 ${sent.length} 道已经发到她的 iPad，会一起从她 iPad 上拿掉（她下次打开时）。` : `删掉这 ${ds.length} 道变式题？`;
    if (!confirm(q)) return;
    setBusy(true);
    setMsg('');
    try {
      await retractSent(sent.map((d) => d.id));
      const del = new Set(ds.map((d) => d.id));
      await saveDrafts((await getDrafts()).filter((d) => !del.has(d.id)));
      setMsg(sent.length ? `删好了。她的 iPad 下次打开会拿掉那 ${sent.length} 道。` : '删好了。');
    } catch (e) {
      setMsg('删除失败：' + explainError(e));
    } finally {
      setBusy(false);
    }
  };
  /** 她那边的情况（按最近一次拉取的数据） */
  const practice = useLive(getNoteVariants, []) || [];
  const theirs = (d: VariantDraft) => practice.find(v => v.pid === d.id) ||
    byId.get(d.mistakeId || '')?.variants.find(v => v.pid === d.id);
  const setAll = (on: boolean) => saveDrafts(drafts.map((d) => (list.includes(d) ? { ...d, pick: on } : d)));
  if (!drafts.length) return <p className="muted">还没有变式题。到「错题」勾题，用 ChatGPT 出变式，再导入结果。</p>;
  return (
    <>
      <div className="row wrap">
        <div className="seg">
          {(['待发', '已发', '全部'] as const).map((s) => (
            <button key={s} className={show === s ? 'on' : ''} onClick={() => {setShow(s)}}>
              {s === '待发' ? `还没发（${drafts.filter((d) => !d.sentAt).length}）` : s === '已发' ? `已发（${sent.length}）` : `全部（${drafts.length}）`}
            </button>
          ))}
        </div>
        <BrowseDates range={{ ...variantDates, change(value) { setDay(''); variantDates.change(value); } }} />
        {variantDates.today && !day && !list.length && <span>今天没有符合条件的变式，可切换到全部。</span>}
        {show==='已发'&&<>
          <input type="date" aria-label="发送日期" value={day} onChange={e=>setDay(e.target.value)}/>
          {!sent.length&&<span>{day||'全部日期'} 暂无已发题目</span>}
        </>}
        <button className="ghost" onClick={() => setAll(!list.every((d) => d.pick))}>
          {list.length && list.every((d) => d.pick) ? '取消全选' : '全选'}
        </button>
        <button className="primary" disabled={!picked.length} onClick={()=>onPrint(picked)}>
          打印所选（{picked.length}）
        </button>
        <button disabled={!picked.length || busy} onClick={() => remove(picked)}>
          删除所选（{picked.length}）
        </button>
        <button
          disabled={!picked.length || busy}
          onClick={async () => {
            setBusy(true);
            setMsg('');
            try {
              if(!confirm('已逐题核对关联、题图和解析，并独立验算答案？确认发送 '+picked.length+' 题'))return;
              const n = await sendDrafts(picked);
              setMsg(`发好了 ${n} 道。妹妹的 iPad 下次打开（联网）会收到，可以在「变式待做」里查看。`);
            } catch (e) {
              setMsg('发送失败：' + explainError(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          发到她的 iPad（{picked.length}）
        </button>
      </div>
      {msg && <p className="small">{msg}</p>}
      <p className="muted small">DeepSeek 出的题出完会另开一次独立解一遍，答案对得上才留下（标「已校验」）；ChatGPT 及人工修改的题须独立验算后再发。</p>
      <ol className="plist drafts">
        {list.map((d) => {
          const m = byId.get(d.mistakeId || '');
          return (
            <li key={d.id} className={d.pick ? 'on' : ''}>
              <input type="checkbox" className="pick" aria-label="选这道" checked={!!d.pick} onChange={(e) => patchDraft(d.id, { pick: e.target.checked })} />
              <div className="pmain">
                <div className="kb-where">
                  {d.sources ? <>来源：{d.sources.map(source => source.subject + ' · ' + source.title).join(' ＋ ')}</> : <>原题：{m ? <FigMd text={`${m.subject} · ${mistakeTitle(m)}`} inline /> : '（原题不在了）'}</>}
                </div>
                <div className="row wrap small">
                  <Badge>{sourceLabel(d.source)}</Badge>{d.requestId&&<details><summary>请求详情</summary>编号 {d.requestId.slice(0,8)}</details>}
                  {theirs(d)?.doneAt ? '已完成' : theirs(d)?.work?.length ? '待批改' : ''}
                  {d.checked && <Badge tone="ok">已校验</Badge>}
                  {(() => {
                    const v = theirs(d);
                    if (v?.doneAt) return <Badge tone={v.doneCorrect ? 'ok' : 'bad'}>她做了 · {v.doneCorrect ? '✓ 对' : '✗ 错'} · {fmt(v.doneAt)}</Badge>;
                    if (v) return <Badge tone="info">她已收到，还没做</Badge>;
                    if (d.sentAt) return <Badge>已发 {fmt(d.sentAt)} · 她下次打开 iPad 收到</Badge>;
                    return null;
                  })()}

                </div>
                {edit === d.id ? (
                  <DraftEditor d={d} m={m} onDone={() => setEdit(null)} />
                ) : (
                  <>
                    <QuestionView stem={d.stem || '（还没写题目，点「改」）'} options={d.options} figures={d.figures} />
                    <details>
                      <summary className="small">答案和解析</summary>
                      <div>
                        <b>答案：</b>
                        <FigMd text={d.answer} inline />
                      </div>
                      <FigMd text={d.solution} />
                      {d.changed && <p className="muted small">改了什么：{d.changed}</p>}
                    </details>
                    {(() => {
                      const v = theirs(d);
                      const pending = practice.find(row => row.pid === d.id)?.submission;
                      const workText = pending ? pending.workText : v?.workText;
                      const work = pending ? submissionImages(pending) : v?.work || [];
                      if (!v || !(workText || work.length || v.aiCheck || v.myChoice?.length)) return null;
                      return (
                        <details className="small" open={v.doneCorrect === false}>
                          <summary>她的作答{v.myChoice?.length ? `（选 ${v.myChoice.join('')}）` : ''}</summary>
                          <div className="pimgs">
                            {work.map((id, i) => (
                              <RemoteImg key={id} id={id} label={`作答 ${i + 1}`} />
                            ))}
                          </div>
                          {workText && <FigMd text={workText} />}
                          {v.aiCheck && (
                            <p>
                              🤖 {v.aiCheck.correct ? '过程没问题' : '过程有问题'}：<FigMd text={v.aiCheck.comment} inline />
                            </p>
                          )}
                          {v.filed && <p className="muted">她记成了：{v.filed === '原题' ? '和原题放一起' : v.filed === '新题' ? '一道新错题' : '和原题放一起，也另记了新错题'}</p>}
                        </details>
                      );
                    })()}
                    <div className="row small">
                      <button className="ghost" onClick={() => setEdit(d.id)}>
                        改
                      </button>
                      <button className="ghost" disabled={busy} onClick={() => remove([d])}>
                        删
                      </button>
                    </div>
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ol>
    </>
  );
}
function DraftEditor({ d, m, onDone }: { d: VariantDraft; m?: Mistake; onDone: () => void }) {
  const [stem, setStem] = useState(d.stem);
  const [opts, setOpts] = useState((d.options || []).join('\n'));
  const [answer, setAnswer] = useState(d.answer);
  const [solution, setSolution] = useState(d.solution);
  const [figs, setFigs] = useState<string[]>(d.figures || []);
  const [pickOrig, setPickOrig] = useState(false);
  const [uploading, setUploading] = useState(false);
  const origImgs = m ? [...new Set([...m.images.figures, ...(m.images.stem ? [m.images.stem] : m.images.photos)])] : [];
  /** 加一张图：题干里还没写 [图N] 就接在最后 */
  const addFigures = (ids: string[]) => {
    const added = ids.filter(id => !figs.includes(id));
    setFigs([...figs, ...added]);
    setStem(previous => {
      const tags = added.map((_, index) => `[图${figs.length + index + 1}]`).filter(tag => !previous.includes(tag));
      return [previous.trimEnd(), ...tags].filter(Boolean).join('\n\n');
    });
  };
  const removeFig = (index: number) => {
    const renumber = (text: string) => text.replace(/\[图\s*(\d+)\]/g, (mark, n) =>
      Number(n) === index + 1 ? '' : Number(n) > index + 1 ? `[图${Number(n) - 1}]` : mark);
    setFigs(previous => previous.filter((_, i) => i !== index));
    setStem(renumber);
    setOpts(renumber);
    setAnswer(renumber);
    setSolution(renumber);
  };
  return (
    <div className="pedit">
      <label className="small">
        题干（Markdown，公式 $…$；配图写 [图1]、[图2]）
        <textarea rows={5} value={stem} onChange={(e) => setStem(e.target.value)} />
      </label>
      <div className="small">
        <b>配图</b>
        <div className="pimgs">
          {figs.map((id, i) => (
            <figure key={id} className="pimg pfig">
              <Thumb id={id} />
              <figcaption>
                图{i + 1}{' '}
                <button className="ghost link" disabled={uploading} aria-label={`移除图 ${i + 1}`} onClick={() => removeFig(i)}>
                  移除
                </button>
              </figcaption>
            </figure>
          ))}
        </div>
        <div className="row wrap">
          <label className="btn-like">
            ＋ 上传图片
            <input
              type="file"
              accept="image/*"
              hidden
              aria-label="上传配图"
              multiple
              disabled={uploading}
              onChange={async (e) => {
                const files = [...(e.target.files || [])];
                e.target.value = '';
                if (!files.length) return;
                setUploading(true);
                try {
                  const ids: string[] = [];
                  for (const file of files) ids.push(await putImage(PARENT_IMG, await compressImage(file, 1600)));
                  addFigures(ids);
                } catch (error) {
                  alert('配图上传失败：' + explainError(error));
                } finally { setUploading(false); }
              }}
            />
          </label>
          {origImgs.length > 0 && <button onClick={() => setPickOrig(!pickOrig)}>{pickOrig ? '收起' : '＋ 用原题的图'}</button>}
        </div>
        {pickOrig && (
          <div className="pimgs">
            {origImgs.map((id) => (
              <button key={id} className="ghost pfig-pick" disabled={uploading || figs.includes(id)} onClick={() => addFigures([id])} aria-label="用这张图">
                <Thumb id={id} />
              </button>
            ))}
          </div>
        )}
      </div>
      <label className="small">
        选项（一行一个，不是选择题就空着）
        <textarea rows={4} value={opts} onChange={(e) => setOpts(e.target.value)} />
      </label>
      <label className="small">
        答案
        <input value={answer} onChange={(e) => setAnswer(e.target.value)} />
      </label>
      <label className="small">
        解析
        <textarea rows={5} value={solution} onChange={(e) => setSolution(e.target.value)} />
      </label>
      <div className="row">
        <button
          className="primary"
          disabled={uploading || !stem.trim() || !answer.trim()}
          onClick={async () => {
            const o = opts.split('\n').map((x) => x.trim()).filter(Boolean);
            const changedText = stem !== d.stem || answer !== d.answer;
            // 改了题干或答案：DeepSeek 的校验就不算数了
            const figsChanged = figs.join() !== (d.figures || []).join();
            if (d.sentAt && !confirm('这道题已发给学生。保存会建立待重发版本，重新发送后才更新学生端。请核对题面和剩余配图。')) return;
            await patchDraft(d.id, { stem, options: o.length ? o : undefined, figures: figs.length ? figs : undefined, answer, solution, checked: d.checked && !changedText && !figsChanged, sentAt: undefined });
            onDone();
          }}
        >
          保存
        </button>
        <button onClick={onDone}>取消</button>
      </div>
      <p className="muted small">改好的题如果已经发过，再点一次「发到她的 iPad」，会替换她 iPad 上的那道（她要重新做）。</p>
    </div>
  );
}

// ---------------- 打印 ----------------
function DraftPrint({ drafts, ms, onBack, daily }: { daily:boolean; drafts: VariantDraft[]; ms: Mistake[]; onBack: () => void }) {
  const [title, setTitle] = useState(`变式练习 · ${new Date().toLocaleDateString('zh-CN')}`);
  const [space, setSpace] = useState(true);
  const [answers, setAnswers] = useState(false);
  const [reverse,setReverse]=useState(false);
  const [wordOverrides, setWordOverrides] = useState<Record<string, boolean>>({});
  const [includeWords,setIncludeWords]=useState(daily);
  const today = localDay(Date.now());
  const dateOf = (draft: VariantDraft) => localDay(draft.sentAt ?? draft.createdAt);
  const [history, setHistory] = useState(false);
  const [selected, setSelected] = useState(() => new Set(drafts.filter(draft =>
    !daily || (dateOf(draft) === today && !draft.options?.length &&
      !ms.find(m => m.id === draft.mistakeId)?.variants.some(v => v.pid === draft.id && v.doneAt))
  ).map(draft => draft.id)));
  const wordPlan = useLive(loadVocabPrint, []);
  const kept = includeWords && wordPlan ? selectPrintWords(wordPlan, wordOverrides) : [];
  const [pageBreaks, setPageBreaks] = useState<Set<string>>(() => new Set());
  function breakButton(id: string) {
    const active = pageBreaks.has(id);
    return (
      <button type="button" className="no-print" aria-pressed={active} onClick={() => {
        setPageBreaks(previous => {
          const next = new Set(previous);
          if (next.has(id)) next.delete(id);
          else next.add(id);
          return next;
        });
      }}>
        {active ? '取消在此分页' : '从这里另起一页'}
      </button>
    );
  }
  const paper=drafts.filter(d=>selected.has(d.id));
  const empty=!paper.length&&!kept.length;
  const [origin, setOrigin] = useState(true);
  const byId = new Map(ms.map((m) => [m.id, m]));
  const visibleDrafts = drafts.filter(draft => (dateOf(draft) !== today) === history)
    .sort((a, b) => (b.sentAt ?? b.createdAt) - (a.sentAt ?? a.createdAt));
  const bySubject = new Map<string, VariantDraft[]>();
  for (const draft of visibleDrafts) {
    const subject = draft.sources?.[0]?.subject || byId.get(draft.mistakeId || '')?.subject || '未分类';
    const group = bySubject.get(subject);
    if (group) group.push(draft);
    else bySubject.set(subject, [draft]);
  }
  function selectVisible(largeOnly: boolean) {
    setSelected(previous => {
      const next = new Set(previous);
      for (const draft of visibleDrafts) {
        if (!largeOnly || !draft.options?.length) next.add(draft.id);
        else next.delete(draft.id);
      }
      return next;
    });
  }
  return (
    <div className="page print-paper">
      <div className="no-print">
        <div className="row wrap" style={{ justifyContent: 'space-between' }}>
          <h1>打印变式题 <span className="muted small">已选 {paper.length} 道 · {kept.length} 个词</span></h1>
          <div className="row">
            <button onClick={onBack}>回家长后台</button>
            <button className="primary" disabled={empty} onClick={() => window.print()}>
              打印 / 存 PDF
            </button>
          </div>
        </div>
        <div className="row wrap small">
          <div className="paper-picker">
            <div className="row wrap">
              <div className="seg" aria-label="选题日期">
                <button className={!history ? 'on' : ''} aria-pressed={!history} onClick={() => setHistory(false)}>今天</button>
                <button className={history ? 'on' : ''} aria-pressed={history} onClick={() => setHistory(true)}>历史</button>
              </div>
              <button disabled={!visibleDrafts.length} onClick={() => selectVisible(false)}>全选当前</button>
              <button disabled={!visibleDrafts.length} onClick={() => selectVisible(true)}>只选大题</button>
              <button disabled={!selected.size} onClick={() => setSelected(new Set())}>清空变式</button>
            </div>
            {!visibleDrafts.length && <p className="muted">{history ? '没有历史变式' : '今天没有变式，可以从历史选题'}</p>}
            {Array.from(bySubject, ([subject, group]) => (
              <section key={subject} className="paper-picker-group">
                <h2>{subject} <span className="muted small">{group.filter(draft => selected.has(draft.id)).length}/{group.length}</span></h2>
                {group.map(draft => (
                  <label key={draft.id} className="paper-picker-item">
                    <input type="checkbox" checked={selected.has(draft.id)} onChange={event => {
                      const checked = event.target.checked;
                      setSelected(previous => {
                        const next = new Set(previous);
                        if (checked) next.add(draft.id);
                        else next.delete(draft.id);
                        return next;
                      });
                    }} />
                    <span><span className="muted">{history ? dateOf(draft) + ' · ' : ''}{draft.options?.length ? '选择题' : '大题'} · </span>
                      <FigMd inline text={draft.stem.slice(0, 100)} />{draft.stem.length > 100 ? '…' : ''}
                    </span>
                  </label>
                ))}
              </section>
            ))}
          </div>
          {!!wordPlan?.all.length && <label><input type="checkbox" checked={includeWords} onChange={e=>setIncludeWords(e.target.checked)}/>附上词汇</label>}
          {includeWords && wordPlan && <PrintWordPicker plan={wordPlan} overrides={wordOverrides}
            onChange={(lemma, checked) => setWordOverrides(current => ({ ...current, [lemma]: checked }))} />}
          {empty&&<span>请先选择变式或词汇</span>}
          <label><input type="checkbox" checked={reverse} onChange={()=>setReverse(!reverse)}/>中译英</label>
          <button disabled={empty} onClick={()=>db.kv.put({key:'paper:'+new Date().toLocaleDateString('sv-SE')+':'+JSON.stringify([paper.map(d=>d.id),kept.map(w=>[w.lemma,w.printSense]),reverse]),value:{title,at:Date.now(),variants:paper.map(d=>[d.id,d.mistakeId]),words:kept.map(w=>[w.lemma,w.printSense])}}).then(()=>{setWordOverrides({});alert('已记录打印，不计作答')})}>确认已打印</button>
          <input value={title} onChange={(e) => setTitle(e.target.value)} aria-label="卷子标题" style={{ flex: 1, minWidth: 240 }} />
          <label className="check">
            <input type="checkbox" checked={space} onChange={(e) => setSpace(e.target.checked)} /> 每题后留作答空白
          </label>
          <label className="check">
            <input type="checkbox" checked={answers} onChange={(e) => setAnswers(e.target.checked)} /> 最后附答案页
          </label>
          <label className="check">
            <input type="checkbox" checked={origin} onChange={(e) => setOrigin(e.target.checked)} /> 答案页写上对应哪道错题
          </label>
        </div>
        <hr />
      </div>
      <h2 className="print-title">{title}</h2>
      <ol className="print-qs">
        {paper.map((d, i) => (
          <li key={d.id} className="print-q" style={{ breakBefore: pageBreaks.has(d.id) ? 'page' : undefined }}>
            {breakButton(d.id)}
            <div className="small muted">{d.sources?.[0]?.subject || byId.get(d.mistakeId || '')?.subject}</div>
            <QuestionView number={i + 1} stem={d.stem} options={d.options} figures={d.figures} />
            {space && <div className="print-space" />}
          </li>
        ))}
      </ol>
      {kept.map(w=><p key={w.lemma} style={{ breakBefore: pageBreaks.has('word:'+w.lemma) ? 'page' : undefined }}>{breakButton('word:'+w.lemma)} {reverse?w.card.senses[w.printSense]?.zh:w.lemma} <small>（{w.printKind}）</small> __________________</p>)}
      {answers && (
        <section className="print-answers">
          <h2>家长版 · 答案与解析</h2>
          {kept.map(w=><p key={w.lemma}>{w.lemma} · {w.card.senses[w.printSense]?.zh}</p>)}
          {paper.map((d, i) => {
            const m = byId.get(d.mistakeId || '');
            return (
              <div key={d.id} className="print-ans">
                <b>{i + 1}.</b> <b><FigMd text={d.answer} inline /></b>
                <FigMd text={d.solution} />
                {origin && d.sources && <div className="small muted">来源 {d.sources.map(source => source.title).join(' ＋ ')}</div>}
                {origin && m && (
                  <div className="small muted">
                    对应错题：<FigMd text={mistakeTitle(m)} inline />（{m.source.kind} {m.source.date}）
                  </div>
                )}
              </div>
            );
          })}
        </section>
      )}
    </div>
  );
}

// ---------------- 用 ChatGPT 出题 ----------------
function ChatGPTTab({ ms, ns, st, onImported }: { ms: Mistake[]; ns: Note[]; st: { kbAt?: number }; onImported: () => void }) {
  const [paste, setPaste] = useState('');
  const [msg, setMsg] = useState('');
  const [busy, setBusy] = useState('');
  const requests=useLive(()=>db.kv.where('key').startsWith('parentRequest:').toArray(),[])||[];
  const known = new Set(ms.map((m) => m.id));

  const run = async (label: string, fn: () => Promise<string>) => {
    setBusy(label);
    setMsg('');
    try {
      setMsg(await fn());
    } catch (e) {
      setMsg(`${label}失败：${explainError(e)}`);
    } finally {
      setBusy('');
    }
  };
  const history=requests.filter(r=>(r.value as {state?:string})?.state==='已导入');
  const rows=(items:typeof requests)=>items.map(({key,value})=>{
    const id=key.slice(14);
    const row=value as {state:string;repo?:string;ids?:string[]};
    const first=ms.find(m=>m.id===row.ids?.[0]);
    return <div className="row wrap" key={id}>
      <span>{row.state} · {row.ids?.length||0} 题 {first&&mistakeTitle(first).slice(0,30)}</span>
      {row.repo&&row.state!=='已导入'&&<>
        <button onClick={async()=>setMsg(await copy('处理出题请求 '+id)?'已复制，请发给小周':'复制失败，请允许剪贴板访问')}>复制指令</button>
        <button disabled={!!busy} onClick={()=>run('导入',async()=> '新增草稿 '+await receive(id)+' 道')}>刷新结果</button>
      </>}
      <details><summary>请求详情</summary>编号 {id.slice(0,8)}</details>
    </div>
  });
  return (
    <>
      <Card title="ChatGPT 出题请求">
        <p>在「错题」勾题后，把指令或下载的请求包发给小周。刷新结果或粘贴回答，导入后请先审核。</p>
        {requests.length===history.length?'暂无待处理请求':rows(requests.filter(r=>!history.includes(r)))}
        {!!history.length&&<details><summary>已导入历史（{history.length}）</summary>{rows(history)}</details>}
        <button onClick={()=>run('导入 ChatGPT',async()=>{
          const id=prompt('请求编号（64 位）')?.trim();if(!id)return '取消';
          return '新增待审核草稿 '+await receive(id)+' 道（已跳过重复）';
        })}>从私人仓库按编号导入 ChatGPT 结果</button>
        <textarea rows={6} aria-label="贴 ChatGPT 的回答" placeholder="把含 requestId 的 ChatGPT 结果贴在这里（里面要有 ```json 那一段）" value={paste} onChange={(e) => setPaste(e.target.value)} style={{ width: '100%' }} />
        <button
          className="primary"
          disabled={!paste.trim()}
          onClick={async () => {
            if(paste.includes('"requestId"')){
              try{const j=JSON.parse(paste.slice(paste.indexOf('{'),paste.lastIndexOf('}')+1));
              setMsg('待审核新增 '+await receive(j.requestId,j)+' 道');setPaste('');onImported()}catch(e){setMsg(String(e))}
              return;
            }
            const r = parseVariants(paste, known);
            if (r.ok.length) await addDrafts(r.ok);
            setMsg(r.ok.length ? `导入了 ${r.ok.length} 道，在「变式题」里。${r.bad.length ? `有 ${r.bad.length} 道没认出来：${r.bad.join('；')}` : ''}` : `没认出题目。${r.bad.join('；') || '要有 ```json 那一段（用 ChatGPT 出变式 的内容里写了格式）。'}`);
            if (r.ok.length) {
              setPaste('');
              if (!r.bad.length) onImported();
            }
          }}
        >
          导入这段
        </button>
      </Card>
      <details><summary>历史外部题</summary>
        <button disabled={!!busy} onClick={()=>run('导入',async()=>{
          const r=await importFromRepo();
          return '新增 '+r.added+' 道，未识别 '+r.bad.length+' 道';
        })}>从仓库导入历史文件</button>
      </details>
      {msg && <p className="small">{msg}</p>}

    </>
  );
}

// ---------------- 图片 ----------------
/** 她的 iPad 传图的进度（随同步数据一起过来） */
function ImageStatus({ img }: { img?: ImageSyncState }) {
  if (!img) return <p className="pwarn small">📷 她的 iPad 还没开始传图片：在她的 iPad 上打开一次工作台（联网），等十几秒会自动更新到新版，再关掉重新打开一次。传完之后这里点「拉取最新」。</p>;
  if (img.lastError) return <p className="pwarn small">📷 她的 iPad 传图片失败：{img.lastError}（已传 {img.done.length} 张{img.left ? `，还有 ${img.left} 张` : ''}）</p>;
  if (img.left) return <p className="muted small">📷 她的 iPad 已传 {img.done.length} 张图片，还有 {img.left} 张，下次打开会接着传。</p>;
  return <p className="muted small">📷 图片已全部同步（{img.done.length} 张，{fmt(img.lastAt)}）。</p>;
}
/** 显示一张图：本机没有就去仓库下载，仓库里也没有就说明原因 */
function RemoteImg({ id, label }: { id: string; label: string }) {
  const url = useImageURL(id);
  const [missing, setMissing] = useState(false);
  // 每次「拉取最新」后再试一次（iPad 可能刚传上来）
  const pulledAt = useLive(async () => (await getParentState()).pulledAt, []);
  useEffect(() => {
    let alive = true;
    setMissing(false);
    db.images.get(id).then((x) => {
      if (!x) fetchRemoteImage(id).then((b) => alive && setMissing(!b));
    });
    return () => {
      alive = false;
    };
  }, [id, pulledAt]);
  return (
    <figure className="pimg">
      {url ? (
        <a href={url} target="_blank" rel="noreferrer">
          <img src={url} alt={label} />
        </a>
      ) : (
        <div className="pimg-none small muted">{missing ? '这张图还没传上来' : '加载中…'}</div>
      )}
      <figcaption className="small muted">{label}</figcaption>
    </figure>
  );
}
/** 编辑时的小图（本机没有就从仓库下载） */
function Thumb({ id }: { id: string }) {
  const url = useImageURL(id);
  return url ? <img src={url} alt="" /> : <div className="pimg-none small muted">加载中…</div>;
}

