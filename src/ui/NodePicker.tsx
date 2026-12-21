import { useMemo, useState } from 'react';
import { CURRICULA, pathOf } from '../lib/curriculum';
import type { Subject } from '../lib/types';

export function nodePath(subject: Subject, id: string): string {
  const nodes = CURRICULA.find((c) => c.subject === subject)?.nodes || [];
  return pathOf(nodes, id).join(' › ') || id;
}

/** 选课程目录节点（网课的课次 / 题型 / 模型），可搜索 */
export default function NodePicker({ subject, value, onChange }: { subject: Subject; value: string[]; onChange: (ids: string[]) => void }) {
  const [q, setQ] = useState('');
  const nodes = useMemo(() => CURRICULA.find((c) => c.subject === subject)?.nodes || [], [subject]);
  const hits = useMemo(() => {
    const k = q.trim().toLowerCase();
    if (!k) return [];
    return nodes
      .filter((n) => n.depth >= 2 && !value.includes(n.id))
      .map((n) => ({ n, p: pathOf(nodes, n.id).slice(1).join(' › ') }))
      .filter((x) => x.p.toLowerCase().includes(k) || String(x.n.meta?.code || '').includes(k))
      .slice(0, 12);
  }, [q, nodes, value]);
  return (
    <div>
      <div className="row wrap">
        {value.length === 0 && <span className="muted small">还没有选（可以搜索课名、章节、题型）</span>}
        {value.map((id) => (
          <span key={id} className="chip on">
            {pathOf(nodes, id).slice(1).join(' › ') || id}
            <button className="x" aria-label="移除" onClick={() => onChange(value.filter((v) => v !== id))}>
              ×
            </button>
          </span>
        ))}
      </div>
      <input placeholder="搜索课程目录…" value={q} onChange={(e) => setQ(e.target.value)} style={{ marginTop: 8 }} />
      {hits.length > 0 && (
        <ul className="picklist">
          {hits.map(({ n, p }) => (
            <li key={n.id}>
              <button
                className="ghost"
                onClick={() => {
                  onChange([...value, n.id]);
                  setQ('');
                }}
              >
                {p}
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
