/**
 * 知识归纳 Notes（SPEC 8）：生物（按节）、英语、语文。
 * AI 起草（素材来自课本、错题、单词本、作文批注）→ 自己在编辑器里改（Markdown + 实时预览）→ A4 打印（右侧留手写批注栏，可批量）。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Card } from '../components';
import { draftNote, tidyClips } from '../lib/ai';
import { INBOX_CAT, inboxCount, mergeTidy } from '../lib/clip';
import NodePicker, { nodePath } from '../ui/NodePicker';
import { db } from '../lib/db';
import { explainError } from '../lib/llm';
import { essayMaterial, mistakeMaterial, nodeName, NOTE_SEED, relatedMistakes, sameTopicMistakes, vocabMaterial, type NoteSeed } from '../lib/notes';
import { uid, useLive } from '../lib/mistakes';
import { NOTE_CATEGORIES } from '../prompts/notes';
import type { Mistake, Note, NoteSubject, WebSource } from '../lib/types';
import { Sources } from '../ui/CoreSentence';
import { NoteView, noteImageIds } from '../ui/MistakeNote';
import { OrderQuiz } from '../ui/OrderQuiz';
import { arrowSteps, orderedLists } from '../lib/ordering';
import RichToolbar from '../ui/RichToolbar';

/** 删掉这篇 Note 不再引用的图片 */
async function pruneNoteImages(id: string) {
  const n = await db.notes.get(id);
  if (!n) return;
  const used = new Set(noteImageIds(n.markdown));
  const all = await db.images.where('mistakeId').equals(id).primaryKeys();
  const unused = all.filter((k) => !used.has(k));
  if (unused.length) await db.images.bulkDelete(unused);
}

const SUBJECTS: NoteSubject[] = ['数学', '物理', '化学', '生物', '英语', '语文'];
const CAT_LABEL: Record<string, string> = { 节: '按节' };
const PLACEHOLDER: Record<NoteSubject, string> = {
  数学: '主题，如：导数中的隐零点 / 圆锥曲线定点问题',
  物理: '主题，如：板块模型 / 带电粒子在磁场中的运动',
  化学: '主题，如：化学平衡移动 / 工业流程中的除杂',
  生物: '这一节的名称，如：细胞器之间的分工合作',
  英语: '主题，如：环境保护 / 定语从句 / 邀请信',
  语文: '主题，如：文言虚词「之」/ 送别诗',
};
const NOTES_PRINT = 'notesPrint';

function NewNote({ subject, seed, onCreated, onCancel }: { subject: NoteSubject; seed?: NoteSeed | null; onCreated: (id: string) => void; onCancel: () => void }) {
  const cats = NOTE_CATEGORIES[subject];
  const [category, setCategory] = useState(seed && cats.includes(seed.category) ? seed.category : cats[0]);
  const [topic, setTopic] = useState(seed?.topic || '');
  const mistakes = useLive(() => db.mistakes.where('subject').equals(subject).toArray(), [subject]);
  // 从错题来的：这道题排第一，再加同一专题的错题，最后是按主题词找到的
  const related = useMemo(() => {
    if (!mistakes) return [];
    const pinned = seed ? [...mistakes.filter((m) => seed.mistakeIds.includes(m.id)), ...sameTopicMistakes(mistakes, seed.mistakeIds)] : [];
    const seen = new Set(pinned.map((m) => m.id));
    return [...pinned, ...relatedMistakes(mistakes, subject, topic).filter((m) => !seen.has(m.id))].slice(0, Math.max(12, pinned.length));
  }, [mistakes, subject, topic, seed]);
  const [off, setOff] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);
  const chosen = related.filter((m) => !off.has(m.id));

  const material = async () => {
    const parts: string[] = [];
    if (chosen.length) parts.push('【相关错题】\n' + mistakeMaterial(chosen));
    if (subject === '英语') {
      if (category === '话题词汇') parts.push('【单词本】\n' + vocabMaterial(await db.vocab.toArray(), topic));
      if (category === '语法专题' || category === '高频错误') parts.push('【作文里的语法错误】\n' + essayMaterial(await db.essays.toArray(), '英语', ['病句', '错别字', '用词']));
      if (category === '写作素材') parts.push('【作文亮点和升格建议】\n' + essayMaterial(await db.essays.toArray(), '英语', ['亮点', '表达提升']));
    }
    if (subject === '语文' && (category === '作文素材' || category === '默写易错字')) parts.push('【作文批注】\n' + essayMaterial(await db.essays.toArray(), '语文', category === '默写易错字' ? ['错别字'] : ['亮点', '表达提升']));
    return parts.join('\n\n');
  };
  const create = async (useAI: boolean) => {
    const title = topic.trim() || (subject === '生物' ? '未命名小节' : category);
    setErr('');
    let markdown = `# ${title}\n\n`;
    let sources: WebSource[] | undefined;
    if (useAI) {
      abort.current = new AbortController();
      setBusy(subject === '生物' ? '查课本、整理中…' : '整理中…');
      try {
        const r = await draftNote(subject, category, title, await material(), { signal: abort.current.signal, onProgress: (n) => setBusy(`AI 起草中…已写 ${n} 字`) });
        markdown = r.markdown;
        sources = r.sources.length ? r.sources : undefined;
      } catch (e) {
        setErr(explainError(e));
        setBusy('');
        return;
      }
    }
    const now = Date.now();
    const note: Note = { id: uid(), subject, category, title, markdown, status: useAI ? 'AI 草稿' : '已修改', aiMarkdown: useAI ? markdown : undefined, fromMistakes: chosen.map((m) => m.id), nodeId: seed?.nodeId, createdAt: now, updatedAt: now, sources };
    await db.notes.put(note);
    setBusy('');
    onCreated(note.id);
  };

  return (
    <Card title={`新建${subject} Note`}>
      <div className="row wrap">
        {cats.length > 1 && (
          <div className="seg wrap">
            {cats.map((c) => (
              <button key={c} className={category === c ? 'on' : ''} onClick={() => setCategory(c)}>
                {CAT_LABEL[c] || c}
              </button>
            ))}
          </div>
        )}
        <input
          value={topic}
          onChange={(e) => setTopic(e.target.value)}
          placeholder={PLACEHOLDER[subject]}
          style={{ flex: 1, minWidth: 260 }}
          aria-label="主题"
        />
      </div>
      <p className="small muted">
        {subject === '生物' ? '会先查本机课本包（没导入就联网搜人教版课本），要点都带出处。' : '素材来自你的错题、单词本和作文批注，AI 只整理这些，不编。'}
        {related.length ? ` 找到 ${related.length} 道相关错题，不相关的取消勾选：` : topic.trim() ? ' 没找到相关错题。' : ''}
      </p>
      {related.length > 0 && (
        <ul className="plain note-mistakes">
          {related.map((m: Mistake) => (
            <li key={m.id}>
              <label className="check">
                <input type="checkbox" checked={!off.has(m.id)} onChange={(e) => setOff((s) => { const n = new Set(s); if (e.target.checked) n.delete(m.id); else n.add(m.id); return n; })} />
                <span className="small">
                  {(m.core?.text || m.stem.markdown).replace(/\s+/g, ' ').slice(0, 60)} <span className="muted">{nodeName(m).split(' › ').slice(-1)[0]}</span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}
      {err && <p className="err">{err}</p>}
      <div className="row wrap">
        <button className="primary" disabled={!!busy || !topic.trim()} onClick={() => create(true)}>
          {busy || 'AI 起草'}
        </button>
        <button disabled={!!busy} onClick={() => create(false)}>
          空白新建
        </button>
        <button className="ghost" onClick={() => (abort.current?.abort(), onCancel())}>
          取消
        </button>
      </div>
    </Card>
  );
}

export function NoteEditor({ id, go }: { id: string; go: (r: string) => void }) {
  const note = useLive(() => db.notes.get(id).then((n) => n ?? null), [id]);
  const [text, setText] = useState<string | null>(null);
  const [view, setView] = useState<'split' | 'edit' | 'preview'>('split');
  const [tidying, setTidying] = useState('');
  const [undo, setUndo] = useState<string | null>(null);
  const [nodeOpen, setNodeOpen] = useState(false);
  const saveT = useRef<ReturnType<typeof setTimeout>>();
  const ta = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (note && text === null) setText(note.markdown);
  }, [note, text]);
  const flush = useRef<(() => Promise<void>) | null>(null);
  // 离开编辑页：先把还没存的改动存掉，再清理不再引用的图片
  useEffect(
    () => () => {
      clearTimeout(saveT.current);
      const f = flush.current;
      flush.current = null;
      void (f ? f() : Promise.resolve()).then(() => pruneNoteImages(id));
    },
    [id],
  );
  if (note === undefined) return <p className="muted">加载中…</p>;
  if (!note) return <p>这篇 Note 不存在。</p>;
  const md = text ?? note.markdown;
  const onChange = (v: string) => {
    setText(v);
    clearTimeout(saveT.current);
    const save = async () => {
      flush.current = null;
      const title = v.match(/^#\s+(.+)$/m)?.[1]?.trim() || note.title;
      await db.notes.update(note.id, { markdown: v, title, images: noteImageIds(v), status: note.aiMarkdown && v === note.aiMarkdown ? 'AI 草稿' : '已修改', updatedAt: Date.now() });
    };
    flush.current = save;
    saveT.current = setTimeout(save, 500);
  };
  return (
    <div className="page note-page">
      <div className="row wrap no-print" style={{ justifyContent: 'space-between' }}>
        <h1>
          {note.title} <Badge tone={note.status === 'AI 草稿' ? 'warn' : 'ok'}>{note.status}</Badge>
        </h1>
        <div className="row wrap">
          <div className="seg">
            {(['split', 'edit', 'preview'] as const).map((v) => (
              <button key={v} className={view === v ? 'on' : ''} onClick={() => setView(v)}>
                {{ split: '分栏', edit: '编辑', preview: '预览' }[v]}
              </button>
            ))}
          </div>
          <button onClick={() => window.print()}>打印</button>
          <button className="ghost" onClick={() => go('notes')}>
            返回
          </button>
        </div>
      </div>
      <div className="row wrap no-print note-node">
        <span className="small">🌳 {note.nodeId ? nodePath(note.subject, note.nodeId) : <span className="muted">没挂到知识点</span>}</span>
        <button className="ghost small" onClick={() => setNodeOpen(!nodeOpen)}>
          {note.nodeId ? '改挂' : '挂到知识点'}
        </button>
        {note.nodeId && (
          <button className="ghost small" onClick={() => db.notes.update(note.id, { nodeId: undefined })}>
            取消挂
          </button>
        )}
        {inboxCount(md) > 0 && (
          <button
            className="small"
            disabled={!!tidying}
            title="AI 把「待整理摘录」去重、归到小标题下；图片和出处一个不丢"
            onClick={async () => {
              setTidying('整理中…');
              try {
                const before = md;
                const out = mergeTidy(before, await tidyClips(before));
                setUndo(before);
                onChange(out);
              } catch (e) {
                alert(explainError(e));
              } finally {
                setTidying('');
              }
            }}
          >
            {tidying || `✨ 整理摘录（${inboxCount(md)} 条）`}
          </button>
        )}
        {undo !== null && !tidying && (
          <button className="ghost small" onClick={() => (onChange(undo), setUndo(null))}>
            撤销整理
          </button>
        )}
      </div>
      {nodeOpen && (
        <div className="no-print">
          <NodePicker
            subject={note.subject}
            value={note.nodeId ? [note.nodeId] : []}
            onChange={(ids) => {
              db.notes.update(note.id, { nodeId: ids.filter((x) => x !== note.nodeId).at(-1) ?? ids.at(-1) });
              setNodeOpen(false);
            }}
          />
        </div>
      )}
      <p className="muted small no-print">
        {note.subject} · {CAT_LABEL[note.category] || note.category} · Markdown：# 标题，**加粗**，==高亮==，| 表格 |，$公式$。可以插图片、上传 PDF、手写（笔迹直接保留，也可以转成文字）。AI 草稿改过以后标「已修改」。
      </p>
      {view !== 'preview' && (
        <div className="no-print mnote-edit">
          <RichToolbar ta={ta} value={md} onChange={onChange} ownerId={note.id} />
        </div>
      )}
      <div className={`note-edit ${view}`}>
        {view !== 'preview' && <textarea ref={ta} className="note-src no-print" value={md} onChange={(e) => onChange(e.target.value)} aria-label="Markdown 原文" spellCheck={false} />}
        {view !== 'edit' && (
          <article className="note-print">
            <NoteView markdown={md} />
          </article>
        )}
      </div>
      {note.subject === '生物' && <NoteOrderPractice md={md} />}
      <div className="no-print">
        <Sources sources={note.sources} />
        <button
          className="ghost danger"
          onClick={async () => {
            if (confirm(`删除「${note.title}」？`)) {
              await db.notes.delete(note.id);
              await db.images.where('mistakeId').equals(note.id).delete();
              go('notes');
            }
          }}
        >
          删除这篇
        </button>
      </div>
    </div>
  );
}

/** 批量打印：sessionStorage 里的 id，一篇一页，右侧手写批注栏 */
export function NotesPrint({ go }: { go: (r: string) => void }) {
  const ids: string[] = JSON.parse(sessionStorage.getItem(NOTES_PRINT) || '[]');
  const notes = useLive(async () => (await db.notes.bulkGet(ids)).filter((n): n is Note => !!n), [ids.join(',')]);
  if (!notes) return <p className="muted">加载中…</p>;
  return (
    <div className="page">
      <div className="row no-print" style={{ justifyContent: 'space-between' }}>
        <h1>打印 {notes.length} 篇 Notes</h1>
        <div className="row">
          <button onClick={() => go('notes')}>返回</button>
          <button className="primary" onClick={() => window.print()}>
            打印 / 存 PDF
          </button>
        </div>
      </div>
      {notes.map((n) => (
        <article key={n.id} className="note-print note-sheet">
          <NoteView markdown={n.markdown} />
        </article>
      ))}
    </div>
  );
}

export default function NotesPage({ go }: { go: (r: string) => void }) {
  // 从错题页「用这道题生成 Note」过来：预填科目、主题、分类和这道题
  const [seed] = useState<NoteSeed | null>(() => {
    const s = sessionStorage.getItem(NOTE_SEED);
    sessionStorage.removeItem(NOTE_SEED);
    return s ? (JSON.parse(s) as NoteSeed) : null;
  });
  const [subject, setSubject] = useState<NoteSubject>(() => seed?.subject || (sessionStorage.getItem('notesSubject') as NoteSubject) || '生物');
  const [cat, setCat] = useState('');
  const [creating, setCreating] = useState(!!seed);
  const [pick, setPick] = useState<Set<string>>(new Set());
  const notes = useLive(() => db.notes.where('subject').equals(subject).toArray(), [subject]);
  const list = (notes || []).filter((n) => !cat || n.category === cat).sort((a, b) => b.updatedAt - a.updatedAt);
  const cats = (notes || []).some((n) => n.category === INBOX_CAT) ? [...NOTE_CATEGORIES[subject], INBOX_CAT] : NOTE_CATEGORIES[subject];
  return (
    <div className="page">
      <div className="row wrap" style={{ justifyContent: 'space-between' }}>
        <h1>Notes · 知识归纳</h1>
        <div className="row">
          {pick.size > 0 && (
            <button
              onClick={() => {
                sessionStorage.setItem(NOTES_PRINT, JSON.stringify(list.filter((n) => pick.has(n.id)).map((n) => n.id)));
                go('notes-print');
              }}
            >
              🖨 打印所选（{pick.size}）
            </button>
          )}
          <button className="primary" onClick={() => setCreating(true)}>
            ＋ 新建
          </button>
        </div>
      </div>
      <div className="row wrap">
        <div className="seg">
          {SUBJECTS.map((s) => (
            <button
              key={s}
              className={subject === s ? 'on' : ''}
              onClick={() => {
                setSubject(s);
                setCat('');
                setPick(new Set());
                setCreating(false);
                sessionStorage.setItem('notesSubject', s);
              }}
            >
              {s}
            </button>
          ))}
        </div>
        {cats.length > 1 && (
          <select value={cat} onChange={(e) => setCat(e.target.value)} style={{ width: 'auto' }} aria-label="分类">
            <option value="">全部分类</option>
            {cats.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        )}
      </div>
      {creating && <NewNote key={subject} subject={subject} seed={seed?.subject === subject ? seed : null} onCreated={(id) => go(`note/${id}`)} onCancel={() => setCreating(false)} />}
      {notes && !list.length && !creating && <p className="muted">还没有{subject} Notes。点「＋ 新建」，AI 会用你的错题{subject === '生物' ? '和课本原文' : subject === '英语' ? '、单词本和作文批注' : '和作文批注'}起草一篇，你再改。</p>}
      {list.length > 0 && (
        <div className="row small" style={{ marginTop: 8 }}>
          <label className="check">
            <input type="checkbox" checked={pick.size === list.length} onChange={(e) => setPick(e.target.checked ? new Set(list.map((n) => n.id)) : new Set())} /> 全选（批量打印）
          </label>
        </div>
      )}
      <ul className="mlist">
        {list.map((n) => (
          <li key={n.id} className="picking">
            <input type="checkbox" className="pick" aria-label={`选 ${n.title}`} checked={pick.has(n.id)} onChange={(e) => setPick((s) => { const x = new Set(s); if (e.target.checked) x.add(n.id); else x.delete(n.id); return x; })} />
            <button className="ghost mrow" onClick={() => go(`note/${n.id}`)}>
              <div className="row wrap small">
                <b>{n.title}</b>
                <Badge tone={n.status === 'AI 草稿' ? 'warn' : 'ok'}>{n.status}</Badge>
                <span className="muted">
                  {CAT_LABEL[n.category] || n.category} · {new Date(n.updatedAt).toLocaleDateString()}
                  {n.nodeId ? ` · 🌳 ${nodePath(n.subject, n.nodeId).split(' › ').at(-1)}` : ''}
                  {inboxCount(n.markdown) ? ` · 📥 ${inboxCount(n.markdown)} 条待整理` : ''}
                </span>
              </div>
              <div className="mrow-stem">{n.markdown.replace(/^#.*$/m, '').replace(/[#*|>`$-]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 120)}</div>
            </button>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** 生物知识卡：里面的有序列表（1. 2. 3.）和「A → B → C」可以打乱了排序复习 */
function NoteOrderPractice({ md }: { md: string }) {
  const lists = [...orderedLists(md), ...md.split('\n').map(arrowSteps).filter((x) => x.length)];
  const [open, setOpen] = useState<number | null>(null);
  if (!lists.length) return null;
  return (
    <div className="no-print note-order">
      <span className="small">🔀 过程排序复习：</span>
      {lists.map((xs, i) => (
        <button key={i} className={`chip ${open === i ? 'on' : ''}`} onClick={() => setOpen(open === i ? null : i)}>
          {xs[0].slice(0, 12)}… → {xs[xs.length - 1].slice(0, 10)}（{xs.length} 步）
        </button>
      ))}
      {open !== null && lists[open] && <OrderQuiz key={open} steps={lists[open]} seed={Date.now() % 97} />}
    </div>
  );
}
