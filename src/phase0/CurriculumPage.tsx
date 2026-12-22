import { useMemo, useState } from 'react';
import { Card } from '../components';
import { childrenOf, CURRICULA, type CurriculumNode } from '../lib/curriculum';
import { coversOf, inKNode, knowledgeTree, type KNode } from '../lib/curriculum/knowledge';
import { db } from '../lib/db';
import { alive, useLive } from '../lib/mistakes';
import KnowledgeTree, { filterTree, NodeMeta as Meta } from '../ui/KnowledgeTree';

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
  const [view, setView] = useState<'topic' | 'course'>(() => (localStorage.getItem('treeView') === 'course' ? 'course' : 'topic'));
  const [q, setQ] = useState('');
  const cur = CURRICULA.find((c) => c.subject === subject)!;
  const nodes = cur.nodes;
  const roots = useMemo(() => knowledgeTree(subject), [subject]);
  const ms = useLive(() => db.mistakes.where('subject').equals(subject).filter((m) => alive(m) && m.status !== '已掌握' && m.outcome !== '好题').toArray(), [subject]);
  // 每个节点（含下面的）还没掌握的错题数
  const counts = useMemo(() => {
    const c = new Map<string, number>();
    const walk = (k: KNode) => {
      const n = (ms || []).filter((m) => inKNode(m.nodeIds, k.covers)).length;
      if (n) c.set(k.id, n);
      if (n) k.children.forEach(walk);
    };
    roots.forEach(walk);
    return c;
  }, [ms, roots]);
  // 挂在知识树上的 Notes
  const notes = useLive(() => db.notes.where('subject').equals(subject).filter((n) => !!n.nodeId).toArray(), [subject]);
  const noteIn = useMemo(() => {
    const c = new Map<string, { id: string; title: string }[]>();
    const walk = (k: KNode) => {
      // 整篇 Note 挂的范围都在这个节点里才算（挂在「数列」专题的不会出现在下面的某一册里）
      const xs = (notes || []).filter((n) => n.nodeId === k.id || (coversOf(n.nodeId!).length > 0 && coversOf(n.nodeId!).every((id) => inKNode([id], k.covers))));
      if (!xs.length) return;
      c.set(k.id, xs);
      k.children.forEach(walk);
    };
    roots.forEach(walk);
    return c;
  }, [notes, roots]);
  const topicMatch = useMemo(() => filterTree(roots, q), [roots, q]);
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
  const counted = nodes.reduce<Record<string, number>>((a, n) => ((a[n.kind] = (a[n.kind] || 0) + 1), a), {});
  const LABEL: Record<string, string> = { course: '课程', chapter: '章', type: '题型', model: '模型/基本功', term: '学期', lesson: '课次', section: '节' };
  const topicN = roots.reduce((a, r) => a + (r.kind === 'group' ? r.children.length : 1), 0);
  const setV = (v: 'topic' | 'course') => {
    setView(v);
    localStorage.setItem('treeView', v);
  };

  return (
    <div className="page">
      <h1>知识树</h1>
      <p className="muted">
        「按知识结构」把讲同一块内容的课放在一起：数学的重点必考册和创新拔高册按专题合在一起，化学不同学期讲的同一专题收在一起。「按课程表」是网课原来的顺序。错题挂在哪节课上都一样，两种看法只是排法不同。
      </p>
      <div className="row wrap">
        <div className="seg wrap">
          {CURRICULA.map((c) => (
            <button key={c.subject} className={c.subject === subject ? 'on' : ''} onClick={() => setSubject(c.subject)}>
              {c.subject} {c.nodes.length ? '' : '（待提供）'}
            </button>
          ))}
        </div>
        <div className="seg" role="tablist" aria-label="知识树排法">
          <button role="tab" aria-selected={view === 'topic'} className={view === 'topic' ? 'on' : ''} onClick={() => setV('topic')}>
            按知识结构
          </button>
          <button role="tab" aria-selected={view === 'course'} className={view === 'course' ? 'on' : ''} onClick={() => setV('course')}>
            按课程表
          </button>
        </div>
      </div>
      <Card>
        {nodes.length ? (
          <>
            <div className="row wrap">
              <input placeholder="搜索，如「数列」「平衡」「减数分裂」" value={q} onChange={(e) => setQ(e.target.value)} style={{ flex: 1, minWidth: 220 }} />
              <span className="muted small">
                {view === 'topic' ? `${roots.length} 个板块 · ${topicN} 个专题 · ` : ''}
                {Object.entries(counted)
                  .map(([k, v]) => `${LABEL[k] || k} ${v}`)
                  .join(' · ')}
              </span>
            </div>
            {view === 'topic' ? (
              <div className="ktree">
                <KnowledgeTree roots={roots} match={topicMatch} counts={counts} notes={noteIn} />
                {(counts.size > 0 || noteIn.size > 0) && <p className="small muted">红色数字：这部分还没掌握的错题数；📚：挂在这里的 Notes（在 Note 里「挂到知识点」）。</p>}
              </div>
            ) : (
              childrenOf(nodes, null).map((c) => (
                <div key={c.id}>
                  <h2 className="ctree-h">
                    {c.name} <Meta n={c} />
                  </h2>
                  <Tree nodes={nodes} parentId={c.id} match={match} />
                </div>
              ))
            )}
          </>
        ) : (
          <p className="muted">还没有{subject}的网课课表。</p>
        )}
      </Card>
    </div>
  );
}
