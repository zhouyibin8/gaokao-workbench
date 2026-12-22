import { useMemo, useState } from 'react';
import { CURRICULA } from '../lib/curriculum';
import { displayPath, findKNode, knowledgeTree } from '../lib/curriculum/knowledge';
import type { Subject } from '../lib/types';
import KnowledgeTree, { filterTree } from './KnowledgeTree';

/** 给人看的知识点路径：专题 › 来源（哪本册 / 哪节课）› 题型，如「数列 › 创新拔高册 › 题型一：…」 */
export function nodePath(subject: Subject, id: string): string {
  if (id.startsWith('tp:')) return findKNode(subject, id)?.name || id;
  return displayPath(subject, id).join(' › ') || id;
}

/** 选知识点（网课的课次 / 题型 / 模型）：可以搜索，也可以按知识结构一层层点开选 */
export default function NodePicker({ subject, value, onChange }: { subject: Subject; value: string[]; onChange: (ids: string[]) => void }) {
  const [q, setQ] = useState('');
  const [browse, setBrowse] = useState(false);
  const nodes = useMemo(() => CURRICULA.find((c) => c.subject === subject)?.nodes || [], [subject]);
  const roots = useMemo(() => knowledgeTree(subject), [subject]);
  const hits = useMemo(() => {
    const k = q.trim().toLowerCase();
    if (!k || browse) return [];
    return nodes
      .filter((n) => n.depth >= 2 && !value.includes(n.id))
      .map((n) => ({ n, p: nodePath(subject, n.id) }))
      .filter((x) => x.p.toLowerCase().includes(k) || String(x.n.meta?.code || '').includes(k))
      .slice(0, 12);
  }, [q, nodes, value, subject, browse]);
  const match = useMemo(() => (browse ? filterTree(roots, q) : null), [browse, roots, q]);
  return (
    <div>
      <div className="row wrap">
        {value.length === 0 && <span className="muted small">还没有选（可以搜索专题、课名、题型，或者按知识结构点开选）</span>}
        {value.map((id) => (
          <span key={id} className="chip on">
            {nodePath(subject, id)}
            <button className="x" aria-label="移除" onClick={() => onChange(value.filter((v) => v !== id))}>
              ×
            </button>
          </span>
        ))}
      </div>
      <div className="row" style={{ marginTop: 8 }}>
        <input placeholder={browse ? '在知识结构里筛选…' : '搜索知识点，如「数列求和」「等效平衡」…'} value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: 1 }} />
        {roots.length > 0 && (
          <button className={browse ? 'on' : ''} aria-pressed={browse} onClick={() => setBrowse(!browse)}>
            🌳 按知识结构选
          </button>
        )}
      </div>
      {browse && (
        <div className="picktree">
          <KnowledgeTree roots={roots} match={match} picked={value} onPick={(k) => onChange([...value, k.id])} />
        </div>
      )}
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
