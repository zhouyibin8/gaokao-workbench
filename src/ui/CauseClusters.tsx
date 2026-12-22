/** 高频错因聚集：近 30 天每科占比最高的 3 个错因，直接关联代表题 */
import { useMemo } from 'react';
import { causeClusters } from '../lib/stats';
import type { Mistake } from '../lib/types';

function plain(md: string) {
  return md.replace(/\$+([^$]*)\$+/g, '$1').replace(/\\[a-zA-Z]+/g, '').replace(/[{}#*_>`]/g, '').replace(/\s+/g, ' ').trim();
}

export default function CauseClusters({ all, go, onCause, days = 30 }: { all: Mistake[]; go: (r: string) => void; onCause?: (code: string, subject: string) => void; days?: number }) {
  const groups = useMemo(() => causeClusters(all, Date.now(), days), [all, days]);
  const byId = useMemo(() => new Map(all.map((m) => [m.id, m])), [all]);
  if (!groups.length) return <p className="muted small">近 {days} 天还没有带错因的错题。</p>;
  return (
    <div className="clusters">
      {groups.map((g) => (
        <div key={g.subject} className="cluster">
          <div className="cluster-h">
            <b>{g.subject}</b> <span className="muted small">近 {days} 天 {g.total} 题</span>
          </div>
          {g.items.length === 0 && <p className="muted small">还没选错因</p>}
          {g.items.map((c) => (
            <div key={c.code} className="cluster-row">
              <button className="ghost cluster-name" onClick={() => onCause?.(c.code, g.subject)} title="在错题库里筛出这个错因">
                {c.name}
              </button>
              <div className="bar" aria-hidden>
                <span style={{ width: `${Math.round(c.share * 100)}%` }} />
              </div>
              <span className="num small">
                {c.n} 题 · {Math.round(c.share * 100)}%
              </span>
              <div className="cluster-ex">
                {c.examples.map((id) => {
                  const m = byId.get(id);
                  return (
                    <button key={id} className="chip" onClick={() => go(`m/${id}`)}>
                      {m ? plain(m.core?.text || m.stem.markdown).slice(0, 18) || '（无文字）' : id}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
