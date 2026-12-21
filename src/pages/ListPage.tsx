/** 错题列表与筛选（SPEC 4.7）。组卷打印在 Phase 3。 */
import { useMemo, useState } from 'react';
import { Badge } from '../components';
import { db } from '../lib/db';
import { CAUSE_GROUPS, causeName } from '../lib/causes';
import { useLive } from '../lib/mistakes';
import { MISTAKE_SUBJECTS, OUTCOMES, SOURCE_KINDS, STATUSES, type Mistake } from '../lib/types';
import { nodePath } from '../ui/NodePicker';
import { STATUS_TONE } from './MistakePage';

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
}
const EMPTY: Filter = { subject: '', status: '', outcome: '', source: '', cause: '', q: '', from: '', to: '' };

export function matches(m: Mistake, f: Filter): boolean {
  if (f.subject && m.subject !== f.subject) return false;
  if (f.status && m.status !== f.status) return false;
  if (f.outcome && m.outcome !== f.outcome) return false;
  if (f.source && m.source.kind !== f.source) return false;
  if (f.cause && !(m.reflection?.causeCodes || []).concat(m.diagnosis?.causeCodes || []).includes(f.cause)) return false;
  if (f.from && m.source.date < f.from) return false;
  if (f.to && m.source.date > f.to) return false;
  if (f.q) {
    const k = f.q.toLowerCase();
    const hay = [m.stem.markdown, ...(m.stem.options || []), m.myAnswerText, m.core?.text, m.source.note, ...m.nodeIds.map((n) => nodePath(m.subject, n))].join(' ').toLowerCase();
    if (!hay.includes(k)) return false;
  }
  return true;
}

function Sel({ value, onChange, label, items }: { value: string; onChange: (v: string) => void; label: string; items: { v: string; t: string }[] }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} style={{ width: 'auto' }}>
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
  const all = useLive(() => db.mistakes.orderBy('createdAt').reverse().toArray(), []);
  const [f, setF] = useState<Filter>(() => ({ ...EMPTY, ...JSON.parse(sessionStorage.getItem('listFilter') || '{}') }));
  const [n, setN] = useState(PAGE);
  const set = (p: Partial<Filter>) => {
    const next = { ...f, ...p };
    setF(next);
    setN(PAGE);
    sessionStorage.setItem('listFilter', JSON.stringify(next));
  };
  const list = useMemo(() => (all || []).filter((m) => matches(m, f)), [all, f]);
  if (!all) return <p className="muted">加载中…</p>;
  return (
    <div className="page">
      <div className="row wrap" style={{ justifyContent: 'space-between' }}>
        <h1>
          错题库 <span className="muted small">{list.length} / {all.length}</span>
        </h1>
        <button className="primary" onClick={() => go('add')}>
          ＋ 录题
        </button>
      </div>
      <div className="filters row wrap">
        <input placeholder="搜索题干、核心句、课名…" value={f.q} onChange={(e) => set({ q: e.target.value })} style={{ flex: 1, minWidth: 200 }} />
        <Sel label="全部科目" value={f.subject} onChange={(v) => set({ subject: v })} items={opts(MISTAKE_SUBJECTS)} />
        <Sel label="全部状态" value={f.status} onChange={(v) => set({ status: v })} items={opts(STATUSES)} />
        <Sel label="全部结果" value={f.outcome} onChange={(v) => set({ outcome: v })} items={opts(OUTCOMES)} />
        <Sel label="全部来源" value={f.source} onChange={(v) => set({ source: v })} items={opts(SOURCE_KINDS)} />
        <Sel label="全部错因" value={f.cause} onChange={(v) => set({ cause: v })} items={CAUSE_GROUPS.flatMap((g) => g.items.map((i) => ({ v: i.code, t: `${g.name}·${i.name}` })))} />
        <input type="date" value={f.from} onChange={(e) => set({ from: e.target.value })} aria-label="从" />
        <input type="date" value={f.to} onChange={(e) => set({ to: e.target.value })} aria-label="到" />
        {JSON.stringify(f) !== JSON.stringify(EMPTY) && (
          <button className="ghost" onClick={() => set(EMPTY)}>
            清除筛选
          </button>
        )}
      </div>
      {list.length === 0 && <p className="muted">{all.length ? '没有符合条件的错题。' : '还没有错题，点「＋ 录题」开始。'}</p>}
      <ul className="mlist">
        {list.slice(0, n).map((m) => (
          <li key={m.id}>
            <button className="ghost mrow" onClick={() => go(`m/${m.id}`)}>
              <div className="row wrap small">
                <b>{m.subject}</b>
                <Badge tone={STATUS_TONE[m.status]}>{m.status}</Badge>
                {m.outcome !== '做错' && <Badge tone={m.outcome === '蒙对' ? 'warn' : 'neutral'}>{m.outcome}</Badge>}
                <span className="muted">
                  {m.source.kind} {m.source.date}
                </span>
                {m.core && m.core.status !== '已确认' && <Badge tone="warn">核心句待确认</Badge>}
              </div>
              <div className="mrow-stem">{plain(m.stem.markdown).slice(0, 120) || '（无题干文字）'}</div>
              {m.core?.status === '已确认' && <div className="mrow-core">💡 {plain(m.core.text)}</div>}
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
