/**
 * 知识结构树（板块 › 专题 › 来源课程 › 题型 / 课次），由 topics.ts 的定义和课表拼出来。
 * 页面上的知识树、热力图、知识库分组、选知识点、复习交错都用它；错题里存的仍是课表节点 id。
 */
import { CURRICULA, pathOf, type CurriculumNode, type Subject } from './index';
import { TOPICS, type TopicDef } from './topics';

export interface KNode {
  /** 板块 / 专题：tp:前缀.key…；课表节点：原 id */
  id: string;
  name: string;
  /** group 板块（下面还是专题）；topic 专题；source 专题下的来源（某课程的一章 / 一节课）；node 课表里更细的节点 */
  kind: 'group' | 'topic' | 'source' | 'node';
  /** 补充说明：来自哪门课、哪个学期 */
  sub?: string;
  node?: CurriculumNode;
  children: KNode[];
  /** 这个节点包含的课表节点 id（每个都连同它下面的全部） */
  covers: string[];
}

const PREFIX: Record<string, Subject> = { ma: '数学', ph: '物理', ch: '化学', bi: '生物', zh: '语文', en: '英语' };
const stripChapter = (s: string) => s.replace(/^第[零一二两三四五六七八九十\d]+章\s*/, '');
const courseShort = (n: CurriculumNode) => n.name.split(' · ').pop() || n.name;

/** 课次的完整叫法：「选必1 第4节 弱电解质电离」「直播 第1节 阶段复习」 */
export function lessonLabel(n: CurriculumNode): string {
  const m = n.meta || {};
  if (m.book && m.lesson) return `${m.book}${/\.xb\dg-/.test(n.id) ? '赠课' : ''} 第${m.lesson}节 ${n.name}`;
  if (m.form === '直播' && m.lesson) return `直播 第${m.lesson}节 ${n.name}`;
  return n.name;
}

interface Built {
  roots: KNode[];
  /** 课表节点 id → 它所在的专题和这个专题的上级板块 */
  coverTopic: Map<string, { topic: KNode; chain: KNode[] }>;
  byId: Map<string, KNode>;
}
const cache = new Map<Subject, Built>();

function build(subject: Subject): Built {
  const nodes = CURRICULA.find((c) => c.subject === subject)?.nodes || [];
  const byNode = new Map(nodes.map((n) => [n.id, n]));
  const kids = new Map<string | null, CurriculumNode[]>();
  for (const n of [...nodes].sort((a, b) => a.order - b.order)) kids.set(n.parentId, [...(kids.get(n.parentId) || []), n]);
  const rootOf = (n: CurriculumNode) => {
    let r = n;
    while (r.parentId) r = byNode.get(r.parentId)!;
    return r;
  };
  const multiCourse = (kids.get(null) || []).length > 1;
  const tree = (n: CurriculumNode, kind: KNode['kind'] = 'node'): KNode => ({ id: n.id, name: n.name, kind, node: n, children: (kids.get(n.id) || []).map((c) => tree(c)), covers: [n.id] });
  const source = (n: CurriculumNode, topicName: string): KNode => {
    const k = tree(n, 'source');
    const course = courseShort(rootOf(n));
    if (n.depth >= 3) {
      k.name = lessonLabel(n);
      k.sub = [byNode.get(n.parentId!)?.name, n.meta?.date].filter(Boolean).join(' ');
    } else if (stripChapter(n.name) === topicName || n.name === topicName) {
      k.name = course;
    } else if (multiCourse) k.sub = course;
    return k;
  };

  const coverTopic = new Map<string, { topic: KNode; chain: KNode[] }>();
  const byId = new Map<string, KNode>();
  const prefix = nodes[0]?.id.split('.')[0] || subject;
  const index = (k: KNode) => {
    byId.set(k.id, k);
    k.children.forEach(index);
  };
  const fromDef = (d: TopicDef, path: string[], chain: KNode[]): KNode => {
    const id = `tp:${[prefix, ...path, d.key].join('.')}`;
    if (d.children) {
      const g: KNode = { id, name: d.name || d.key, kind: 'group', children: [], covers: [] };
      g.children = d.children.map((c) => fromDef(c, [...path, d.key], [...chain, g]));
      g.covers = g.children.flatMap((c) => c.covers);
      return g;
    }
    const src = (d.from || []).map((x) => byNode.get(x)).filter((x): x is CurriculumNode => !!x);
    const name = d.name || (src[0] ? stripChapter(src[0].name) : d.key);
    const t: KNode = { id, name, kind: 'topic', children: [], covers: src.map((s) => s.id) };
    if (src.length === 1 && (kids.get(src[0].id) || []).length) {
      // 只有一个来源：直接展开它下面的，少点一层
      t.node = src[0];
      t.children = (kids.get(src[0].id) || []).map((c) => tree(c));
      if (multiCourse) t.sub = courseShort(rootOf(src[0]));
    } else t.children = src.map((s) => source(s, name));
    for (const c of t.covers) coverTopic.set(c, { topic: t, chain });
    return t;
  };

  const defs = TOPICS[subject];
  let roots: KNode[];
  if (defs) {
    roots = defs.map((d) => fromDef(d, [], []));
    // 课表里没被收进任何专题的，放进「其他」
    const covered = new Set(coverTopic.keys());
    const under = (id: string) => [...covered].some((c) => c.startsWith(id + '.'));
    const others: CurriculumNode[] = [];
    const walk = (n: CurriculumNode) => {
      if (covered.has(n.id)) return;
      if (under(n.id)) (kids.get(n.id) || []).forEach(walk);
      else others.push(n);
    };
    (kids.get(null) || []).forEach((r) => (kids.get(r.id) || []).forEach(walk));
    if (others.length) {
      const t: KNode = { id: `tp:${prefix}.other`, name: '其他', kind: 'topic', children: others.map((o) => source(o, '其他')), covers: others.map((o) => o.id) };
      for (const c of t.covers) coverTopic.set(c, { topic: t, chain: [] });
      roots.push(t);
    }
  } else {
    // 没有单独定义的科目（语文、英语）：课表的每一章就是一个专题
    roots = (kids.get(null) || []).flatMap((r) =>
      (kids.get(r.id) || []).map((c) => {
        const t = tree(c, 'topic');
        coverTopic.set(c.id, { topic: t, chain: [] });
        return t;
      }),
    );
  }
  roots.forEach(index);
  return { roots, coverTopic, byId };
}

function built(subject: Subject): Built {
  let b = cache.get(subject);
  if (!b) cache.set(subject, (b = build(subject)));
  return b;
}

/** 某科的知识结构树（顶层是板块或专题） */
export function knowledgeTree(subject: Subject): KNode[] {
  return built(subject).roots;
}
export function findKNode(subject: Subject, id: string): KNode | undefined {
  return built(subject).byId.get(id);
}
export function subjectOfNode(id: string): Subject | undefined {
  return PREFIX[id.replace(/^tp:/, '').split('.')[0]];
}

/** 课表节点所在的专题（找它自己或最近的上级被收进的那个） */
export function topicOf(id: string, subject = subjectOfNode(id)): { topic: KNode; chain: KNode[]; cover: string } | null {
  if (!subject) return null;
  const { coverTopic } = built(subject);
  const parts = id.split('.');
  for (let i = parts.length; i > 0; i--) {
    const cover = parts.slice(0, i).join('.');
    const hit = coverTopic.get(cover);
    if (hit) return { ...hit, cover };
  }
  return null;
}

/** 专题的 id（复习交错、同类题用它判断「是不是同一块内容」）；找不到就用课表的章 */
export function topicKey(id: string): string {
  return topicOf(id)?.topic.id || id.split('.').slice(0, 3).join('.');
}

/**
 * 给人看的路径：专题 › 来源（哪本册 / 哪节课）› 更细的题型。
 * 如「数列 › 创新拔高册 › 题型一：…」「化学反应速率与化学平衡 › 选必1 第4节 化学平衡标志和平衡移动的本质」。
 */
export function displayPath(subject: Subject, id: string): string[] {
  const nodes = CURRICULA.find((c) => c.subject === subject)?.nodes || [];
  const full = pathOf(nodes, id);
  if (!full.length) return id.startsWith('tp:') ? [findKNode(subject, id)?.name || id] : [];
  const t = topicOf(id, subject);
  if (!t) return full.slice(1);
  const cover = nodes.find((n) => n.id === t.cover)!;
  const src = t.topic.children.find((c) => c.id === t.cover);
  return [t.topic.name, ...(src ? [src.name] : []), ...full.slice(cover.depth)];
}

/** 错题是否属于这个（知识结构里的）节点 */
export function inKNode(nodeIds: string[], covers: string[]): boolean {
  return nodeIds.some((id) => covers.some((c) => id === c || id.startsWith(c + '.')));
}
/** 一个 id（专题 tp:… 或课表节点）包含的课表节点 */
export function coversOf(id: string): string[] {
  if (!id.startsWith('tp:')) return [id];
  const s = subjectOfNode(id);
  return (s && findKNode(s, id)?.covers) || [];
}
