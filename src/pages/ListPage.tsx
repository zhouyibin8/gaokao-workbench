import { mistakeDue, mistakeReminder, showMistakeReminder, MISTAKE_REMINDER_KEY, MISTAKE_REMINDER_IGNORED, MISTAKE_REMINDER_MODES, type MistakeReminder } from '../lib/reviewPreferences';
import { useSettings } from '../lib/settings';
import { skipReflections } from '../lib/reflection';
import { getNoteVariants, isDueVariantReview } from '../lib/noteVariants';
import BrowseDates, { useBrowseDates, inBrowseDates } from '../ui/BrowseDates';
import {combine} from '../lib/study';
/** 错题列表与筛选（SPEC 4.7）、高频错因聚集、组卷打印、回收站入口。 */
import { mcqKindOf } from '../lib/answer';
import { useMemo, useState } from 'react';
import { Badge } from '../components';
import { db } from '../lib/db';
import { CAUSE_GROUPS, causeName } from '../lib/causes';
import { placeOf } from '../lib/kb';
import { alive, useLive } from '../lib/mistakes';
import { MISTAKE_SUBJECTS, OUTCOMES, SOURCE_KINDS, STATUSES, type Mistake } from '../lib/types';
import { nodePath } from '../ui/NodePicker';
import { coversOf, inKNode, subjectOfNode } from '../lib/curriculum/knowledge';
import type { Subject } from '../lib/curriculum';
import { STATUS_TONE } from './MistakePage';
import CauseClusters from '../ui/CauseClusters';
import { setPrintIds } from './PrintPage';

const PAGE = 50;

function plain(md: string): string {
  return md
    .replace(/\$+([^$]*)\$+/g, '$1')
    .replace(/\\ce\{([^}]*)\}/g, '$1')
    .replace(/\\[a-zA-Z]+/g, '')
    .replace(/[{}#*_>`]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

interface Filter {
  subject: string;
  status: string;
  outcome: string;
  source: string;
  cause: string;
  q: string;
  from: string;
  to: string;
  /** 知识点（课程目录节点 id），包含它下面的所有子节点；看板热力图点进来时用 */
  node?: string;
}
const EMPTY: Filter = { subject: '数学', status: '', outcome: '', source: '', cause: '', q: '', from: '', to: '' };

/** noteText：这道题的笔记（错题 Note 的正文），搜索用 */
export function matches(m: Mistake, f: Filter, noteText = ''): boolean {
  if (f.subject && m.subject !== f.subject) return false;
  if (f.status && m.status !== f.status) return false;
  if (f.outcome && m.outcome !== f.outcome) return false;
  if (f.source && m.source.kind !== f.source) return false;
  if (f.cause && !(m.reflection?.causeCodes || []).concat(m.diagnosis?.causeCodes || []).includes(f.cause)) return false;
  if (f.from && m.source.date < f.from) return false;
  if (f.to && m.source.date > f.to) return false;
  // 知识点：课表节点（含下面的），或知识结构里的专题（如「数列」= 重点册 + 创新册的数列）
  if (f.node && !inKNode(m.nodeIds, coversOf(f.node))) return false;
  if (f.q) {
    const k = f.q.toLowerCase();
    const hay = [m.studyGroup,m.stem.markdown, ...(m.stem.options || []), m.myAnswerText, m.core?.text, noteText, m.source.note, ...m.nodeIds.map((n) => nodePath(m.subject, n))].join(' ').toLowerCase();
    if (!hay.includes(k)) return false;
  }
  return true;
}

function Sel({ value, onChange, label, items }: { value: string; onChange: (v: string) => void; label: string; items: { v: string; t: string }[] }) {
  return (
    <select aria-label={label} value={value} onChange={(e) => onChange(e.target.value)} style={{ width: 'auto' }}>
      <option value="">{label}</option>
      {items.map((i) => (
        <option key={i.v} value={i.v}>
          {i.t}
        </option>
      ))}
    </select>
  );
}
const opts = (xs: readonly string[]) => xs.map((x) => ({ v: x, t: x }));

export default function ListPage({ go }: { go: (r: string) => void }) {
  const all = useLive(() => db.mistakes.orderBy('createdAt').reverse().filter(alive).toArray(), []);
  const [f, setF] = useState<Filter>(() => {
    const saved = JSON.parse(sessionStorage.getItem('listFilter') || '{}') as Partial<Filter>;
    return { ...EMPTY, ...saved, subject: saved.subject || EMPTY.subject };
  });
  const [n, setN] = useState(PAGE);
  const [pick, setPick] = useState<Set<string> | null>(null);
  const [skipping, setSkipping] = useState(false);
  const [showClusters, setShowClusters] = useState(() => false);
  const trashN = useLive(() => db.mistakes.filter((m) => !!m.deletedAt).count(), []);
  const set = (p: Partial<Filter>) => {
    const next = { ...f, ...p };
    setF(next);
    setN(PAGE);
    sessionStorage.setItem('listFilter', JSON.stringify(next));
  };
  // 错题笔记在 Notes 里（mn_错题id），搜索时也搜
  const noteText = useLive(async () => new Map((await db.notes.filter((n) => !!n.mistakeId).toArray()).map((n) => [n.mistakeId!, n.markdown])), []);
  const subjectRows = useMemo(() => (all || []).filter(m => m.subject === f.subject), [all, f.subject]);
  const chapters = useMemo(() => {
    const items = new Map<string, string>();
    for (const row of subjectRows) {
      for (const id of row.nodeIds) {
        const chapter = placeOf(row.subject, id);
        const key = chapter.key.startsWith('tp:') ? chapter.key : id;
        items.set(key, chapter.key.startsWith('tp:') ? chapter.title : nodePath(row.subject, id));
      }
    }
    return [...items].map(([v, t]) => ({ v, t })).sort((a, b) => a.t.localeCompare(b.t, 'zh'));
  }, [subjectRows]);
  const chapterOptions = f.node && !chapters.some(item => item.v === f.node)
    ? [{ v: f.node, t: nodePath((subjectOfNode(f.node) || f.subject) as Subject, f.node) }, ...chapters]
    : chapters;
  const dates = useBrowseDates('student-mistakes');
  const variants = useLive(getNoteVariants, []);
  const dueVariants = (variants || []).filter(v => isDueVariantReview(v)).length;
  const [ignoredReviewDay, setIgnoredReviewDay] = useState(() => localStorage.getItem(MISTAKE_REMINDER_IGNORED));
  const [reminderMode, setReminderMode] = useState(mistakeReminder);
  const settings = useSettings();
  const dueMistakes = settings ? (all || []).filter(m => mistakeDue(m, settings, Date.now())).length : 0;
  const remind = !!(dueMistakes || dueVariants) && ignoredReviewDay !== String(dates.start) && showMistakeReminder(reminderMode, dates.start);


  const list = useMemo(() => subjectRows.filter(m => matches(m, f, noteText?.get(m.id)))
    .sort((a, b) => b.source.date.localeCompare(a.source.date) || b.createdAt - a.createdAt), [subjectRows, f, noteText]).filter(m => inBrowseDates(m.createdAt, dates));
  if (!all) return <p className="muted">加载中…</p>;
  const selectedPending = all.filter(m => pick?.has(m.id) && m.status === '待复盘' && !m.microOf && !m.tbCloze);
  return (
    <div className="page">
      <details open={remind}>
        <summary>复习（可选）</summary>
        <div className="row wrap small">
          <button onClick={() => go('review')}>查看到期错题（{dueMistakes}）</button>
          <button onClick={() => go('variants/review')}>查看旧变式（{dueVariants}）</button>
          <label>提醒 <select value={reminderMode} onChange={event => {
            const mode = event.target.value as MistakeReminder;
            localStorage.setItem(MISTAKE_REMINDER_KEY, mode);
            setReminderMode(mode);
          }}>
            {MISTAKE_REMINDER_MODES.map(mode => <option key={mode}>{mode}</option>)}
          </select></label>
          {remind && <button className="ghost" onClick={() => {
            const today = String(dates.start);
            localStorage.setItem(MISTAKE_REMINDER_IGNORED, today);
            setIgnoredReviewDay(today);
          }}>今天忽略</button>}
        </div>
      </details>
      <BrowseDates range={dates} />
      {dates.today && !list.length && <p className="muted">今天没有符合条件的错题，可切换到全部。</p>}
      <div className="row wrap" style={{ justifyContent: 'space-between' }}>
        <h1>
          错题库 <span className="muted small">{list.length} / {subjectRows.length}</span>
        </h1>
        <div className="row wrap">
          {pick ? (
            <>
              {!!selectedPending.length && <button disabled={skipping} onClick={async () => {
                setSkipping(true);
                try { await skipReflections(selectedPending.map(m => m.id)); }
                finally { setSkipping(false); }
              }}>跳过所选 {selectedPending.length} 道复盘</button>}
              <button disabled={pick.size<2} onClick={()=>combine(all.filter(m=>pick.has(m.id)))}>合并同类项</button>
              <button disabled={!pick.size} onClick={()=>combine(all.filter(m=>pick.has(m.id)),true)}>解除关联</button>
              <button onClick={() => setPick(new Set(list.map((m) => m.id)))}>全选当前 {list.length} 题</button>
              <button
                className="primary"
                disabled={!pick.size}
                onClick={() => {
                  setPrintIds(list.filter((m) => pick.has(m.id)).map((m) => m.id));
                  go('print');
                }}
              >
                打印所选（{pick.size}）
              </button>
              <button className="ghost" onClick={() => setPick(null)}>
                取消
              </button>
            </>
          ) : (
            <>
              <button onClick={() => setPick(new Set())}>多选 · 合并 / 组卷</button>
              <button className="ghost" onClick={() => go('trash')}>
                🗑 回收站{trashN ? `（${trashN}）` : ''}
              </button>
              <button className="primary" onClick={() => go('add')}>
                ＋ 录题
              </button>
            </>
          )}
        </div>
      </div>
      <div className="seg wrap" aria-label="错题科目">
        {MISTAKE_SUBJECTS.map(subject => (
          <button key={subject} className={f.subject === subject ? 'on' : ''} aria-pressed={f.subject === subject}
            onClick={() => {
              if (f.subject === subject) return;
              setPick(null);
              set({ ...EMPTY, subject, node: undefined, q: f.q });
            }}>
            {subject}
          </button>
        ))}
      </div>
      <div className="filters row wrap">
        <input placeholder="搜索本学科错题…" value={f.q} onChange={(e) => set({ q: e.target.value })} style={{ flex: 1, minWidth: 180 }} />
        <Sel label="全部章节" value={f.node || ''} onChange={node => set({ node: node || undefined })} items={chapterOptions} />
      </div>
      <details>
        <summary>更多筛选{(f.status || f.outcome || f.source || f.cause || f.from || f.to) && ' · 已启用'}</summary>
        <div className="filters row wrap">
        <Sel label="全部状态" value={f.status} onChange={(v) => set({ status: v })} items={opts(STATUSES)} />
        <Sel label="全部结果" value={f.outcome} onChange={(v) => set({ outcome: v })} items={opts(OUTCOMES)} />
        <Sel label="全部来源" value={f.source} onChange={(v) => set({ source: v })} items={opts(SOURCE_KINDS)} />
        <Sel label="全部错因" value={f.cause} onChange={(v) => set({ cause: v })} items={CAUSE_GROUPS.flatMap((g) => g.items.map((i) => ({ v: i.code, t: `${g.name}·${i.name}` })))} />
        <input type="date" value={f.from} onChange={(e) => set({ from: e.target.value })} aria-label="从" />
        <input type="date" value={f.to} onChange={(e) => set({ to: e.target.value })} aria-label="到" />
          <button className="ghost" onClick={() => set({ ...EMPTY, subject: f.subject, node: undefined })}>清除筛选</button>
        </div>
      <details
        className="card clusters-card"
        open={showClusters}
        onToggle={(e) => {
          const o = (e.target as HTMLDetailsElement).open;
          setShowClusters(o);
        }}
      >
        <summary>
          <b>高频错因</b> <span className="muted small">近 30 天每科最常见的 3 个错因，点错因筛选，点题目打开</span>
        </summary>
        <CauseClusters all={all} go={go} onCause={(code, subject) => set({ ...EMPTY, cause: code, subject, node: undefined })} />
      </details>
      </details>
      {list.length === 0 && <p className="muted">{all.length ? '本学科没有符合条件的错题。' : '还没有错题，点「＋ 录题」开始。'}</p>}
      <ul className="mlist">
        {list.slice(0, n).map((m) => (
          <li key={m.id} className={pick ? 'picking' : ''}>
            {pick && (
              <input
                type="checkbox"
                className="pick"
                aria-label="选这题"
                checked={pick.has(m.id)}
                onChange={(e) => {
                  const s2 = new Set(pick);
                  if (e.target.checked) s2.add(m.id);
                  else s2.delete(m.id);
                  setPick(s2);
                }}
              />
            )}
            <button className="ghost mrow" onClick={() => (pick ? setPick((p) => { const s2 = new Set(p); if (s2.has(m.id)) s2.delete(m.id); else s2.add(m.id); return s2; }) : go(`m/${m.id}`))}>
              <div className="row wrap small">
                <b>{m.subject}</b>{m.studyGroup&&<Badge>同类 · {m.studyGroup}</Badge>}
                <Badge tone={STATUS_TONE[m.status]}>{m.status === '巩固中' && m.srs.nextReviewAt === Number.MAX_SAFE_INTEGER ? '已归档' : m.status}</Badge>
                {m.corrected === false && <span className="muted small">待订正</span>}
                {m.outcome !== '做错' && <Badge tone={m.outcome === '蒙对' ? 'warn' : 'neutral'}>{m.outcome}</Badge>}
                {m.microOf && <Badge tone="info">微卡片</Badge>}
                {m.tbCloze && <Badge tone="info">课本挖空</Badge>}
                {mcqKindOf(m) && <Badge tone={mcqKindOf(m) === '错选' ? 'bad' : 'warn'}>{mcqKindOf(m)}</Badge>}
                <span className="muted">
                  {m.source.kind} {m.source.date}
                </span>
                {m.core && m.core.status !== '已确认' && <Badge tone="warn">核心句待确认</Badge>}
              </div>
              <div className="mrow-stem">{plain(m.stem.markdown).slice(0, 120) || '（无题干文字）'}</div>
              {m.core?.status === '已确认' && <div className="mrow-core">💡 {m.nodeIds.length ? nodePath(m.subject,m.nodeIds[0]).split(" › ").pop() : "查看核心句 →"}</div>}
              <div className="small muted">
                {m.nodeIds.map((id) => nodePath(m.subject, id).split(' › ').slice(-1)[0]).join('、')}
                {m.reflection?.causeCodes.length ? ` · ${m.reflection.causeCodes.map(causeName).join('、')}` : ''}
              </div>
            </button>
          </li>
        ))}
      </ul>
      {list.length > n && (
        <button onClick={() => setN(n + PAGE)} style={{ width: '100%' }}>
          再显示 {Math.min(PAGE, list.length - n)} 题
        </button>
      )}
    </div>
  );
}
