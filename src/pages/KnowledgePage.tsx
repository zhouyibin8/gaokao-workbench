/**
 * 知识库：所有错题的「核心一句话」，按科目 → 知识结构的专题归类（同一专题不同课程的放在一起）。
 * 这是以后出变式题、复习的依据；生物的每句都要对照课本核对过。可以直接打印。
 */
import { useMemo, useState } from 'react';
import { Badge } from '../components';
import { db } from '../lib/db';
import { parseCitations } from '../lib/citation';
import { displayPath, knowledgeTree, topicOf, type KNode } from '../lib/curriculum/knowledge';
import type { Subject } from '../lib/curriculum';
import { alive, uid, useLive } from '../lib/mistakes';
import { MISTAKE_SUBJECTS, type Mistake, type NoteSubject } from '../lib/types';
import { NOTE_CATEGORIES } from '../prompts/notes';
import { FigMd } from '../ui/QuestionView';
import CauseClusters from '../ui/CauseClusters';

/** 新建一张空白知识卡（Notes），直接进编辑器 */
async function addCard(subject: NoteSubject, go: (r: string) => void) {
  const now = Date.now();
  const id = uid();
  await db.notes.put({ id, subject, category: NOTE_CATEGORIES[subject][0], title: '新知识点', markdown: '# 新知识点\n\n', status: '已修改', createdAt: now, updatedAt: now });
  go(`note/${id}`);
}

/** 错题按知识结构的专题分组（重点册、创新册讲同一块的放在一起），按知识结构的顺序排 */
function topicIndex(subject: Subject): Map<string, number> {
  const idx = new Map<string, number>();
  const walk = (k: KNode) => {
    if (k.kind === 'topic') idx.set(k.id, idx.size);
    else if (k.kind === 'group') k.children.forEach(walk);
  };
  knowledgeTree(subject).forEach(walk);
  return idx;
}
function groupOf(m: Mistake): { key: string; title: string; detail: string } {
  const id = m.nodeIds[0];
  if (!id) return { key: '~', title: '未归类', detail: '' };
  const t = topicOf(id, m.subject);
  const p = displayPath(m.subject, id);
  if (!t) return { key: p[0] || id, title: p[0] || id, detail: p.slice(1).join(' › ') };
  return { key: t.topic.id, title: [...t.chain.map((c) => c.name), t.topic.name].join(' › '), detail: p.slice(1).join(' › ') };
}

export default function KnowledgePage({ go }: { go: (r: string) => void }) {
  const all = useLive(() => db.mistakes.filter(alive).toArray(), []);
  const [picked, setSubject] = useState<string>();
  // 默认显示最近更新过核心句的科目
  const subject = picked || [...(all || [])].filter((m) => m.core).sort((a, b) => b.updatedAt - a.updatedAt)[0]?.subject || MISTAKE_SUBJECTS[0];
  const [only, setOnly] = useState<'all' | 'pending'>('all');
  const groups = useMemo(() => {
    const xs = (all || []).filter((m) => m.subject === subject && m.core && (only === 'all' || m.core.status !== '已确认'));
    const g = new Map<string, { title: string; ms: { m: Mistake; detail: string }[] }>();
    for (const m of xs.sort((a, b) => a.createdAt - b.createdAt)) {
      const k = groupOf(m);
      const cur = g.get(k.key) || { title: k.title, ms: [] };
      cur.ms.push({ m, detail: k.detail });
      g.set(k.key, cur);
    }
    const idx = topicIndex(subject as Subject);
    return [...g.entries()].sort(([a], [b]) => (idx.get(a) ?? 1e9) - (idx.get(b) ?? 1e9)).map(([, v]) => v);
  }, [all, subject, only]);
  const cards = useLive(() => db.notes.where('subject').equals(subject).reverse().sortBy('updatedAt'), [subject]);
  const pending = (all || []).filter((m) => m.core && m.core.status !== '已确认').length;
  if (!all) return <p className="muted">加载中…</p>;
  return (
    <div className="page">
      <div className="row wrap no-print" style={{ justifyContent: 'space-between' }}>
        <h1>知识库 · 核心一句话</h1>
        <div className="row">
          <button className="primary" onClick={() => addCard(subject as NoteSubject, go)} title="空白知识卡：可以打字、插图片、上传 PDF、手写">
            ＋ 记知识点
          </button>
          <button onClick={() => window.print()}>打印</button>
        </div>
      </div>
      <p className="muted small no-print">每道错题留下的一句最核心的话。只有你确认过的才会用来出变式题。{pending > 0 && <Badge tone="warn">{pending} 句待确认</Badge>}</p>
      <div className="row wrap no-print">
        <div className="seg wrap">
          {MISTAKE_SUBJECTS.map((s) => (
            <button key={s} className={subject === s ? 'on' : ''} onClick={() => setSubject(s)}>
              {s}
            </button>
          ))}
        </div>
        <div className="seg">
          <button className={only === 'all' ? 'on' : ''} onClick={() => setOnly('all')}>
            全部
          </button>
          <button className={only === 'pending' ? 'on' : ''} onClick={() => setOnly('pending')}>
            待确认
          </button>
        </div>
      </div>
      <details className="card clusters-card no-print">
        <summary>
          <b>{subject} · 高频错因</b> <span className="muted small">近 30 天占比最高的 3 个错因和代表题</span>
        </summary>
        <CauseClusters all={all.filter((m) => m.subject === subject)} go={go} onCause={(code) => (sessionStorage.setItem('listFilter', JSON.stringify({ subject, cause: code })), go('list'))} />
      </details>
      {!!cards?.length && (
        <section className="kgroup no-print">
          <h3>我的知识卡（{cards.length}）</h3>
          <ul className="plain kcards">
            {cards.map((n) => (
              <li key={n.id}>
                <button className="ghost krow" onClick={() => go(`note/${n.id}`)}>
                  <b>{n.title}</b> <span className="muted small">{n.category} · {new Date(n.updatedAt).toLocaleDateString()}{n.images?.length ? ` · ${n.images.length} 张图` : ''}</span>
                </button>
              </li>
            ))}
          </ul>
          <p className="muted small">知识卡就是 Notes 里的笔记，在「Notes 笔记」里也能看到、打印。</p>
        </section>
      )}
      <h2 className="print-only">{subject} · 核心一句话</h2>
      {groups.length === 0 && <p className="muted">还没有内容。</p>}
      {groups.map(({ title, ms }) => (
        <section key={title} className="kgroup">
          <h3>{title}</h3>
          <ol>
            {ms.map(({ m, detail }) => {
              const bad = m.subject === '生物' ? parseCitations(m.core!.text).filter((c) => !c.valid) : [];
              return (
                <li key={m.id}>
                  <button className="ghost krow" onClick={() => go(`m/${m.id}`)}>
                    {detail && <span className="muted small kdetail">{detail}</span>}
                    <FigMd text={m.core!.text} inline />
                    {m.core!.keyStep && <span className="small key-step"> · 第一步：<FigMd text={m.core!.keyStep} inline /></span>}
                    <span className="no-print">
                      {m.core!.status !== '已确认' && <Badge tone="warn">待确认</Badge>}
                      {m.subject === '生物' && m.core!.status === '已确认' && <Badge tone="ok">已对照课本</Badge>}
                      {bad.length > 0 && <Badge tone="warn">出处可疑</Badge>}
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </section>
      ))}
    </div>
  );
}
