/**
 * 知识库：所有错题的「核心一句话」，按科目 → 课程章节归类。
 * 这是以后出变式题、复习的依据；生物的每句都要对照课本核对过。可以直接打印。
 */
import { useMemo, useState } from 'react';
import { Badge } from '../components';
import { db } from '../lib/db';
import { parseCitations } from '../lib/citation';
import { CURRICULA, pathOf } from '../lib/curriculum';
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

function chapterOf(m: Mistake): string {
  const nodes = CURRICULA.find((c) => c.subject === m.subject)?.nodes || [];
  const id = m.nodeIds[0];
  if (!id) return '未归类';
  const p = pathOf(nodes, id);
  return p.slice(1, 3).join(' › ') || p.join(' › ');
}

export default function KnowledgePage({ go }: { go: (r: string) => void }) {
  const all = useLive(() => db.mistakes.filter(alive).toArray(), []);
  const [picked, setSubject] = useState<string>();
  // 默认显示最近更新过核心句的科目
  const subject = picked || [...(all || [])].filter((m) => m.core).sort((a, b) => b.updatedAt - a.updatedAt)[0]?.subject || MISTAKE_SUBJECTS[0];
  const [only, setOnly] = useState<'all' | 'pending'>('all');
  const groups = useMemo(() => {
    const xs = (all || []).filter((m) => m.subject === subject && m.core && (only === 'all' || m.core.status !== '已确认'));
    const g = new Map<string, Mistake[]>();
    for (const m of xs.sort((a, b) => a.createdAt - b.createdAt)) {
      const k = chapterOf(m);
      g.set(k, [...(g.get(k) || []), m]);
    }
    return [...g.entries()];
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
      {groups.map(([ch, ms]) => (
        <section key={ch} className="kgroup">
          <h3>{ch}</h3>
          <ol>
            {ms.map((m) => {
              const bad = m.subject === '生物' ? parseCitations(m.core!.text).filter((c) => !c.valid) : [];
              return (
                <li key={m.id}>
                  <button className="ghost krow" onClick={() => go(`m/${m.id}`)}>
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
