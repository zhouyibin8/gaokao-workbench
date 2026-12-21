import { useMemo, useState } from 'react';
import { Badge, Card } from '../components';
import { childrenOf, CURRICULA, isReleased, type CurriculumNode } from '../lib/curriculum';

function Meta({ n }: { n: CurriculumNode }) {
  const m = n.meta || {};
  return (
    <>
      {m.live && <Badge tone="info">直播讲</Badge>}
      {m.level && <Badge tone={m.level === '难点' ? 'bad' : m.level === '重点' ? 'warn' : 'neutral'}>{String(m.level)}</Badge>}
      {m.dazhao && <span className="muted small"> 大招 {String(m.dazhao)}</span>}
      {m.tag && <Badge tone={m.tag === '直播' ? 'info' : 'neutral'}>{String(m.tag)}</Badge>}
      {m.teacher && n.depth === 1 && <span className="muted small"> {String(m.teacher)}</span>}
      {m.book && n.kind === 'lesson' && <Badge>{String(m.book)}</Badge>}
      {m.form === '直播' && <Badge tone="info">直播</Badge>}
      {m.date && (
        <span className="muted small">
          {' '}
          {String(m.date)} {!isReleased(n) && <Badge tone="warn">未上</Badge>}
        </span>
      )}
      {m.range && <span className="muted small"> {String(m.range)}</span>}
      {m.textbook && <Badge tone="ok">{String(m.textbook)}</Badge>}
      {m.code && <span className="muted small"> {String(m.code)}</span>}
      {m.page !== undefined && <span className="muted small"> 讲义p.{String(m.page)}</span>}
    </>
  );
}

function Tree({ nodes, parentId, match }: { nodes: CurriculumNode[]; parentId: string; match: Set<string> | null }) {
  const kids = childrenOf(nodes, parentId).filter((k) => !match || match.has(k.id));
  if (!kids.length) return null;
  return (
    <ul className="ctree">
      {kids.map((k) => {
        const hasKids = nodes.some((n) => n.parentId === k.id);
        return (
          <li key={k.id}>
            {hasKids ? (
              <details open={!!match || k.depth > 2}>
                <summary>
                  <span className={`k-${k.kind}`}>{k.name}</span> <Meta n={k} />
                </summary>
                <Tree nodes={nodes} parentId={k.id} match={match} />
              </details>
            ) : (
              <div className="leaf">
                <span className={`k-${k.kind}`}>{k.name}</span> <Meta n={k} />
              </div>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export default function CurriculumPage() {
  const [subject, setSubject] = useState(CURRICULA[0].subject);
  const [q, setQ] = useState('');
  const cur = CURRICULA.find((c) => c.subject === subject)!;
  const nodes = cur.nodes;
  const match = useMemo(() => {
    const t = q.trim();
    if (!t) return null;
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const keep = new Set<string>();
    for (const n of nodes) {
      if (!n.name.includes(t)) continue;
      for (let p: CurriculumNode | undefined = n; p; p = p.parentId ? byId.get(p.parentId) : undefined) keep.add(p.id);
      for (const c of nodes) if (c.id.startsWith(n.id + '.')) keep.add(c.id); // 命中的节点下面全显示
    }
    return keep;
  }, [q, nodes]);
  const counts = nodes.reduce<Record<string, number>>((a, n) => ((a[n.kind] = (a[n.kind] || 0) + 1), a), {});
  const LABEL: Record<string, string> = { course: '课程', chapter: '章', type: '题型', model: '模型/基本功', term: '学期', lesson: '课次', section: '节' };

  return (
    <div className="page">
      <h1>课程目录（知识树）</h1>
      <p className="muted">按网课课表整理。以后每道错题都挂在这里的某个节点上，复习时可以按课回顾。请核对有没有抄错、漏掉的课。</p>
      <div className="seg wrap">
        {CURRICULA.map((c) => (
          <button key={c.subject} className={c.subject === subject ? 'on' : ''} onClick={() => setSubject(c.subject)}>
            {c.subject} {c.nodes.length ? '' : '（待提供）'}
          </button>
        ))}
      </div>
      <Card>
        {nodes.length ? (
          <>
            <div className="row wrap">
              <input placeholder="搜索，如「数列」「平衡」「减数分裂」" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: 1, minWidth: 220 }} />
              <span className="muted small">{Object.entries(counts).map(([k, v]) => `${LABEL[k] || k} ${v}`).join(' · ')}</span>
            </div>
            {childrenOf(nodes, null).map((c) => (
              <div key={c.id}>
                <h2 className="ctree-h">
                  {c.name} <Meta n={c} />
                </h2>
                <Tree nodes={nodes} parentId={c.id} match={match} />
              </div>
            ))}
          </>
        ) : (
          <p className="muted">还没有{subject}的网课课表。</p>
        )}
      </Card>
    </div>
  );
}
