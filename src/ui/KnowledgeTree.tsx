/**
 * 知识结构树（板块 › 专题 › 来源课程 › 题型 / 课次）。知识树页面和选知识点都用它。
 * - onPick：给了就是「选知识点」模式，每个课表节点后面有「选」按钮；
 * - counts：每个节点的错题数（可选），显示在名字后面。
 */
import { Badge } from '../components';
import { isReleased, type CurriculumNode } from '../lib/curriculum';
import type { KNode } from '../lib/curriculum/knowledge';

export function NodeMeta({ n }: { n: CurriculumNode }) {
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

/** 搜索：留下名字含关键词的节点、它们的上级，以及它们下面的全部 */
export function filterTree(roots: KNode[], q: string): Set<string> | null {
  const t = q.trim().toLowerCase();
  if (!t) return null;
  const keep = new Set<string>();
  const all = (k: KNode) => {
    keep.add(k.id);
    k.children.forEach(all);
  };
  const walk = (k: KNode, up: KNode[]): void => {
    const text = `${k.name} ${k.sub || ''} ${k.node?.meta?.code || ''}`.toLowerCase();
    if (text.includes(t)) {
      up.forEach((u) => keep.add(u.id));
      all(k);
    } else k.children.forEach((c) => walk(c, [...up, k]));
  };
  roots.forEach((r) => walk(r, []));
  return keep;
}

function Label({ k, count }: { k: KNode; count?: number }) {
  return (
    <>
      <span className={`k-${k.kind === 'node' ? k.node?.kind : k.kind}`}>{k.name}</span>
      {k.sub && <span className="muted small">{k.sub}</span>}
      {k.kind !== 'source' && k.node && <NodeMeta n={k.node} />}
      {k.kind === 'source' && k.node && !isReleased(k.node) && <Badge tone="warn">未上</Badge>}
      {!!count && <Badge tone="bad">{count} 道</Badge>}
    </>
  );
}

export default function KnowledgeTree({
  roots,
  match,
  open,
  onPick,
  picked,
  counts,
  notes,
}: {
  roots: KNode[];
  match?: Set<string> | null;
  /** 默认展开到第几层（1 = 只看板块下的专题） */
  open?: number;
  onPick?: (k: KNode) => void;
  picked?: string[];
  counts?: Map<string, number>;
  /** 挂在这里（含下面）的 Notes：显示 📚 数，最细的那一层列出来，点了打开 */
  notes?: Map<string, { id: string; title: string }[]>;
}) {
  const here = (k: KNode) => (notes?.get(k.id) || []).filter((n) => !k.children.some((c) => notes?.get(c.id)?.includes(n)));
  const noteLinks = (k: KNode) => {
    const xs = here(k);
    return xs.length ? (
      <div className="kt-notes">
        {xs.map((n) => (
          <a key={n.id} href={`#/note/${n.id}`} className="kt-note" onClick={(e) => e.stopPropagation()}>
            📚 {n.title}
          </a>
        ))}
      </div>
    ) : null;
  };
  const level = (ks: KNode[], depth: number) => {
    const shown = ks.filter((k) => !match || match.has(k.id));
    if (!shown.length) return null;
    return (
      <ul className="ctree">
        {shown.map((k) => {
          // 课表节点可以选；只有一个来源的专题也可以直接选（等于选那一章）
          const pickId = k.kind === 'source' || k.kind === 'node' ? k.id : k.kind === 'topic' && k.node ? k.node.id : undefined;
          const pick = onPick && pickId && (
            <button className={`small pick ${picked?.includes(pickId) ? 'on' : ''}`} onClick={(e) => (e.preventDefault(), onPick({ ...k, id: pickId }))} disabled={picked?.includes(pickId)}>
              {picked?.includes(pickId) ? '已选' : '选'}
            </button>
          );
          return (
            <li key={k.id} className={`kt-${k.kind}`}>
              {k.children.length ? (
                <details open={!!match || depth < (open ?? 1)}>
                  <summary>
                    <Label k={k} count={counts?.get(k.id)} />
                    {!!notes?.get(k.id)?.length && !here(k).length && <span className="badge kt-nbadge">📚 {notes.get(k.id)!.length}</span>}
                    {pick}
                    {noteLinks(k)}
                  </summary>
                  {level(k.children, depth + 1)}
                </details>
              ) : (
                <div className="leaf">
                  <Label k={k} count={counts?.get(k.id)} />
                  {pick}
                  {noteLinks(k)}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    );
  };
  return level(roots, 0);
}
