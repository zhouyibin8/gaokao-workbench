/**
 * 知识归纳 Notes（SPEC 8）：生物（按节）、英语、语文。
 * AI 起草（素材来自课本、错题、单词本、作文批注）→ 自己在编辑器里改（Markdown + 实时预览）→ A4 打印（右侧留手写批注栏，可批量）。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Badge, Card } from '../components';
import { draftNote, noteImageText, tidyClips } from '../lib/ai';
import { INBOX_CAT, inboxCount, mergeTidy } from '../lib/clip';
import NodePicker, { nodePath } from '../ui/NodePicker';
import { db } from '../lib/db';
import { explainError } from '../lib/llm';
import { essayMaterial, mistakeMaterial, mistakeNoteCandidates, nodeName, NOTE_SEED, relatedMistakes, sameTopicMistakes, vocabMaterial, type NoteSeed } from '../lib/notes';
import { mistakeNoteClip, stemTitle } from '../lib/clipBuilders';
import { saveClip } from '../lib/clip';
import { uid, useLive } from '../lib/mistakes';
import { NOTE_CATEGORIES } from '../prompts/notes';
import type { Mistake, Note, NoteSubject, WebSource } from '../lib/types';
import { Sources } from '../ui/CoreSentence';
import { NoteView, noteImageIds } from '../ui/MistakeNote';
import { OrderQuiz } from '../ui/OrderQuiz';
import { arrowSteps, orderedLists } from '../lib/ordering';
import RichToolbar from '../ui/RichToolbar';
import { hlKey, ImageViewer, MaskEditor, NoteImgContext, type NoteImgCtx } from '../ui/NoteStudy';
import { highlightTexts, origImages } from '../lib/noteTidy';
import NoteTidy from '../ui/NoteTidy';
import { dueNotes, enrollNote, maskCount, noteHeadings, noteImages, plainText, rateNote, searchNotes } from '../lib/noteStudy';
import { DAY, dayStart } from '../lib/srs';
import { getImageBlob, useImageURL } from '../lib/mistakes';
import type { MaskRect, NoteRating } from '../lib/types';

/** 删掉这篇 Note 不再引用的图片 */
async function pruneNoteImages(id: string) {
  const n = await db.notes.get(id);
  if (!n) return;
  const used = new Set(noteImageIds(n.markdown));
  const all = await db.images.where('mistakeId').equals(id).primaryKeys();
  const unused = all.filter((k) => !used.has(k));
  if (unused.length) await db.images.bulkDelete(unused);
  // 图删了，它的遮挡框和识别文字也删
  const keep = <T,>(r?: Record<string, T>) => (r ? Object.fromEntries(Object.entries(r).filter(([k]) => used.has(k))) : r);
  const masks = keep(n.masks);
  const imageText = keep(n.imageText);
  if (Object.keys(masks || {}).length !== Object.keys(n.masks || {}).length || Object.keys(imageText || {}).length !== Object.keys(n.imageText || {}).length) await db.notes.update(id, { masks, imageText });
}

const fmtDay = (t: number) => new Date(t).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
/** 截图为主的 Note：打开先看，不用先进编辑 */
const defaultView = (n: Note) => (n.status !== 'AI 草稿' && (plainText(n.markdown) || noteImages(n.markdown).length) ? 'read' : 'split');

/** 遮挡、揭开、全屏看图的状态（Note 阅读页和 Note 复习共用） */
function useNoteImgs(note: Note | null | undefined, opts: { hide: boolean; editMasks?: (id: string) => void }) {
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const [viewer, setViewer] = useState<string | null>(null);
  const isRevealed = (k: string) => revealed.has('*') || revealed.has(k);
  const ctx: NoteImgCtx = {
    masks: note?.masks || {},
    hide: opts.hide,
    revealed,
    reveal: (k) => setRevealed((s) => new Set(s).add(k)),
    isRevealed,
    onOpen: (id) => setViewer(id),
    editMasks: opts.editMasks,
  };
  const shown = note ? [...new Set(noteImages(note.markdown))] : [];
  // 全屏看图：正文里的图 + 整理成文字以后留着的原截图
  const ids = note ? [...new Set([...shown, ...origImages(note.markdown)])] : [];
  const hiddenLeft = opts.hide && note
    ? Object.entries(ctx.masks).reduce((a, [id, xs]) => a + (shown.includes(id) ? xs.filter((_, i) => !isRevealed(`${id}:${i}`)).length : 0), 0) +
      highlightTexts(note.markdown).filter((t) => !isRevealed(hlKey(t))).length
    : 0;
  const revealAll = () => setRevealed(new Set(['*']));
  const viewerEl = viewer && ids.includes(viewer) ? <ImageViewer ids={ids} start={ids.indexOf(viewer)} ctx={ctx} onClose={() => setViewer(null)} /> : null;
  return { ctx, viewerEl, hiddenLeft, revealAll, reset: () => setRevealed(new Set()) };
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
  const [view, setView] = useState<'read' | 'split' | 'edit' | null>(null);
  const [hide, setHide] = useState(false);
  const [maskMode, setMaskMode] = useState(false);
  const [maskId, setMaskId] = useState<string | null>(null);
  const [msg, setMsg] = useState('');
  const [ocr, setOcr] = useState('');
  const [tidyOpen, setTidyOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  // 同一科写过错题笔记的题（导入错题笔记用）
  const withNotes = useLive(async () => (note ? (await db.mistakes.where('subject').equals(note.subject).toArray()).filter((m) => !m.deletedAt && m.note?.markdown.trim()) : []), [note?.subject]);
  const imgs = useNoteImgs(note, { hide: hide && view === 'read', editMasks: maskMode && view === 'read' ? setMaskId : undefined });
  const [tidying, setTidying] = useState('');
  const [undo, setUndo] = useState<string | null>(null);
  const [nodeOpen, setNodeOpen] = useState(false);
  const saveT = useRef<ReturnType<typeof setTimeout>>();
  const ta = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (note && text === null) setText(note.markdown);
    if (note && view === null) setView(defaultView(note));
  }, [note, text, view]);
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
  const v = view ?? 'split';
  // 遮挡框 + ==重点==：「遮住重点」都会盖住
  const nMasks = maskCount({ markdown: md, masks: note.masks }) + highlightTexts(md).length;
  const imgIds = [...new Set(noteImages(md))];
  const noText = imgIds.filter((k) => !note.imageText?.[k]);
  const saveMasks = async (imgId: string, rects: MaskRect[]) => {
    const masks = { ...(note.masks || {}) };
    if (rects.length) masks[imgId] = rects;
    else delete masks[imgId];
    const patch: Partial<Note> = { masks };
    if (rects.length && !note.review) {
      patch.review = enrollNote(Date.now());
      setMsg('已加入 Note 复习，明天第一次：复习时这些地方先遮住，点开对答案。');
    }
    await db.notes.update(note.id, patch);
  };
  const runOcr = async () => {
    const got: Record<string, string> = { ...(note.imageText || {}) };
    try {
      for (let i = 0; i < noText.length; i++) {
        setOcr(`识别第 ${i + 1}/${noText.length} 张…`);
        const b = await getImageBlob(noText[i]);
        if (b) got[noText[i]] = (await noteImageText(b)) || ' ';
        await db.notes.update(note.id, { imageText: got });
      }
      setMsg(`识别好了，在 Notes 页可以搜到这篇图片里的字。`);
    } catch (e) {
      setMsg(explainError(e));
    } finally {
      setOcr('');
    }
  };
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
            {(['read', 'split', 'edit'] as const).map((k) => (
              <button key={k} className={v === k ? 'on' : ''} onClick={() => (setView(k), setMaskMode(false))}>
                {{ read: '📖 阅读', split: '分栏', edit: '编辑' }[k]}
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
        {!!withNotes?.length && (
          <button className="small" onClick={() => setImportOpen(true)}>
            📥 导入错题笔记
          </button>
        )}
        {imgIds.length > 0 && (
          <button className="small" title="AI 把手写笔记截图整理成排版整齐的文字；画的图能写成文字的写成文字，必须看的裁出来放回原位" onClick={() => setTidyOpen(true)}>
            ✨ 截图整理成文字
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
      {v !== 'read' && <p className="muted small no-print">
        {note.subject} · {CAT_LABEL[note.category] || note.category} · Markdown：# 标题，**加粗**，==高亮==，| 表格 |，$公式$。可以插图片、上传 PDF、手写（笔迹直接保留，也可以转成文字）。AI 草稿改过以后标「已修改」。
      </p>}
      {v === 'read' && (
        <div className="no-print note-study">
          <div className="row wrap">
            <RichToolbar ta={ta} value={md} onChange={onChange} ownerId={note.id} only="images" pasteAnywhere />
            {imgIds.length > 0 && (
              <button className={`small ${maskMode ? 'on' : ''}`} aria-pressed={maskMode} onClick={() => (setMaskMode(!maskMode), setHide(false))}>
                {maskMode ? '✓ 框好了' : '✂️ 框遮挡'}
              </button>
            )}
            {nMasks > 0 && !maskMode && (
              <button className={`small ${hide ? 'on' : ''}`} aria-pressed={hide} onClick={() => (setHide(!hide), imgs.reset())}>
                {hide ? `🙈 遮住重点（还有 ${imgs.hiddenLeft} 个）` : `🙈 遮住重点（${nMasks}）`}
              </button>
            )}
            {hide && imgs.hiddenLeft > 0 && (
              <button className="ghost small" onClick={imgs.revealAll}>
                全部揭开
              </button>
            )}
            {note.review ? (
              <span className="small note-rev">
                📅 复习中 · 下次 {fmtDay(note.review.nextReviewAt)}
                <button className="ghost small" onClick={() => db.notes.update(note.id, { review: undefined })}>
                  移出复习
                </button>
              </span>
            ) : (
              <button className="small" onClick={() => (db.notes.update(note.id, { review: enrollNote(Date.now()) }), setMsg('已加入 Note 复习，明天第一次。'))}>
                📅 加入复习
              </button>
            )}
            {noText.length > 0 && (
              <button className="ghost small" disabled={!!ocr} title="AI 认出图片里的字，只用来搜索，不改图" onClick={runOcr}>
                {ocr || `🔍 让图片能搜（${noText.length} 张）`}
              </button>
            )}
          </div>
          {maskMode && <p className="small muted">点一张图，拉框盖住要背的字（关键词、结论、公式）。框好的地方复习时先遮住，点开对答案。</p>}
          {msg && <p className="small ok-text">{msg}</p>}
        </div>
      )}
      {v !== 'read' && (
        <div className="no-print mnote-edit">
          <RichToolbar ta={ta} value={md} onChange={onChange} ownerId={note.id} />
        </div>
      )}
      <div className={`note-edit ${v === 'read' ? 'preview' : v}`}>
        {v !== 'read' && <textarea ref={ta} className="note-src no-print" value={md} onChange={(e) => onChange(e.target.value)} aria-label="Markdown 原文" spellCheck={false} />}
        {v !== 'edit' && (
          <article className={`note-print ${v === 'read' ? 'note-read' : ''}`}>
            <NoteImgContext.Provider value={imgs.ctx}>
              <NoteView markdown={md} />
            </NoteImgContext.Provider>
          </article>
        )}
      </div>
      {imgs.viewerEl}
      {importOpen && withNotes && (
        <ImportMistakeNotes
          note={{ ...note, markdown: md }}
          all={withNotes}
          onClose={() => setImportOpen(false)}
          onImport={async (ms) => {
            await flush.current?.();
            let last = note;
            for (const m of ms) {
              const c = mistakeNoteClip(m)!;
              last = await saveClip(note.id, c.markdown, { title: c.title, source: c.source, imageIds: c.imageIds });
            }
            const fromMistakes = [...new Set([...(last.fromMistakes || []), ...ms.map((m) => m.id)])];
            await db.notes.update(note.id, { fromMistakes });
            setText(last.markdown);
            setImportOpen(false);
            setMsg(`导入了 ${ms.length} 条错题笔记，放在最后「📥 待整理摘录」下面，每条带回到原题的链接。点「✨ 整理摘录」让 AI 并进正文；里面的手写截图可以「✨ 截图整理成文字」。`);
          }}
        />
      )}
      {tidyOpen && (
        <NoteTidy
          note={note}
          md={md}
          onClose={() => setTidyOpen(false)}
          onApply={(out, n) => {
            setUndo(md);
            onChange(out);
            setTidyOpen(false);
            setView('read');
            setMsg(`整理好了 ${n} 张。原截图点「📷 原截图」还能看；==重点== 在复习「遮住重点」时会盖住。不满意可以点上面的「撤销整理」。`);
          }}
        />
      )}
      {maskId && (
        <MaskEditor
          id={maskId}
          rects={note.masks?.[maskId] || []}
          onCancel={() => setMaskId(null)}
          onDone={(r) => {
            setMaskId(null);
            void saveMasks(maskId, r);
          }}
        />
      )}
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
  const [q, setQ] = useState('');
  const allNotes = useLive(() => db.notes.toArray(), []);
  const notes = allNotes?.filter((n) => n.subject === subject);
  const due = dueNotes(allNotes || [], Date.now());
  // 搜索时搜全部科目
  const hits = q.trim() ? searchNotes(allNotes || [], q.trim()) : null;
  const snippet = new Map(hits?.map((h) => [h.note.id, h]) || []);
  const list = (hits ? hits.map((h) => h.note) : (notes || []).filter((n) => !cat || n.category === cat)).sort((a, b) => b.updatedAt - a.updatedAt);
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
      <div className="row wrap notes-search">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜 Notes：标题、文字，识别过的截图里的字也能搜" aria-label="搜 Notes" style={{ flex: 1, minWidth: 240 }} />
        {due.length > 0 && (
          <button className="primary" onClick={() => go('note-review')}>
            📅 今天复习 {due.length} 篇 Note
          </button>
        )}
      </div>
      {hits && <p className="small muted">{hits.length ? `全部科目里找到 ${hits.length} 篇` : '没找到。截图里的字要先在 Note 里点「🔍 让图片能搜」才搜得到。'}</p>}
      {creating && <NewNote key={subject} subject={subject} seed={seed?.subject === subject ? seed : null} onCreated={(id) => go(`note/${id}`)} onCancel={() => setCreating(false)} />}
      {notes && !list.length && !creating && !hits && <p className="muted">还没有{subject} Notes。点「＋ 新建」，AI 会用你的错题{subject === '生物' ? '和课本原文' : subject === '英语' ? '、单词本和作文批注' : '和作文批注'}起草一篇，你再改。</p>}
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
                {hits && <Badge>{n.subject}</Badge>}
                <b>{n.title}</b>
                <Badge tone={n.status === 'AI 草稿' ? 'warn' : 'ok'}>{n.status}</Badge>
                {n.review && <Badge tone={n.review.nextReviewAt <= Date.now() ? 'warn' : undefined}>{n.review.nextReviewAt <= Date.now() ? '📅 今天复习' : `📅 ${fmtDay(n.review.nextReviewAt)}`}</Badge>}
                {maskCount(n) > 0 && <Badge>🙈 {maskCount(n)}</Badge>}
                <span className="muted">
                  {CAT_LABEL[n.category] || n.category} · {new Date(n.updatedAt).toLocaleDateString()}
                  {n.nodeId ? ` · 🌳 ${nodePath(n.subject, n.nodeId).split(' › ').at(-1)}` : ''}
                  {inboxCount(n.markdown) ? ` · 📥 ${inboxCount(n.markdown)} 条待整理` : ''}
                </span>
              </div>
              {snippet.get(n.id)?.snippet ? (
                <div className="mrow-stem">
                  {snippet.get(n.id)!.inImage && <span className="muted">截图里：</span>}
                  <HitText text={snippet.get(n.id)!.snippet} q={q.trim()} />
                </div>
              ) : (
                plainText(n.markdown) && <div className="mrow-stem">{plainText(n.markdown).slice(0, 120)}</div>
              )}
              <NoteThumbs md={n.markdown} />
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

/** 列表里的截图缩略图（最多 4 张） */
function NoteThumbs({ md }: { md: string }) {
  const ids = [...new Set(noteImages(md))];
  if (!ids.length) return null;
  return (
    <div className="note-thumbs">
      {ids.slice(0, 4).map((id) => (
        <Thumb key={id} id={id} />
      ))}
      {ids.length > 4 && <span className="muted small">+{ids.length - 4}</span>}
    </div>
  );
}
function Thumb({ id }: { id: string }) {
  const url = useImageURL(id);
  return url ? <img src={url} alt="" /> : <span className="fig-loading" />;
}

const RATE_TONE: Record<NoteRating, string> = { 记得: 'primary', 模糊: '', 忘了: 'danger' };

/** Note 复习：先回想 → 看笔记（重点先遮住，点开对答案）→ 记得 / 模糊 / 忘了 */
export function NoteReviewPage({ go }: { go: (r: string) => void }) {
  const all = useLive(() => db.notes.toArray(), []);
  // 开始时定下今天这一轮，复习过的不会因为排期变了又冒出来
  const [queue, setQueue] = useState<string[] | null>(null);
  useEffect(() => {
    if (all && queue === null) setQueue(dueNotes(all, Date.now()).map((n) => n.id));
  }, [all, queue]);
  const [i, setI] = useState(0);
  const [phase, setPhase] = useState<'recall' | 'check'>('recall');
  const [done, setDone] = useState<NoteRating[]>([]);
  const note = queue && all ? all.find((n) => n.id === queue[i]) : undefined;
  const imgs = useNoteImgs(note, { hide: phase === 'check' });
  if (!all || !queue) return <p className="muted">加载中…</p>;
  if (!queue.length)
    return (
      <div className="page">
        <h1>Note 复习</h1>
        <p className="muted">今天没有要复习的 Note。在 Note 里点「📅 加入复习」，或者给截图「✂️ 框遮挡」，就会按 1、3、7、14、30、60 天排进来。</p>
        <button onClick={() => go('notes')}>去 Notes</button>
      </div>
    );
  if (i >= queue.length || !note) {
    const c = (r: NoteRating) => done.filter((x) => x === r).length;
    return (
      <div className="page">
        <h1>Note 复习完了</h1>
        <p>
          复习了 {done.length} 篇：记得 {c('记得')}，模糊 {c('模糊')}，忘了 {c('忘了')}。
          {c('忘了') > 0 && '忘了的明天再看一次。'}
        </p>
        <div className="row">
          <button className="primary" onClick={() => go('home')}>
            回今日
          </button>
          <button onClick={() => go('notes')}>去 Notes</button>
        </div>
      </div>
    );
  }
  const heads = noteHeadings(note.markdown);
  const nImg = new Set(noteImages(note.markdown)).size;
  const nMask = maskCount(note);
  const nHl = highlightTexts(note.markdown).length;
  const r = note.review || enrollNote(Date.now());
  const preview = (x: NoteRating) => {
    const n = rateNote(r, x, Date.now());
    const d = Math.round((n.nextReviewAt - dayStart(Date.now())) / DAY);
    return d <= 1 ? '明天' : `${d} 天后`;
  };
  const rate = async (x: NoteRating) => {
    await db.notes.update(note.id, { review: rateNote(r, x, Date.now()) });
    setDone((d) => [...d, x]);
    setPhase('recall');
    imgs.reset();
    setI(i + 1);
    window.scrollTo(0, 0);
  };
  return (
    <div className="page note-review">
      <div className="row wrap" style={{ justifyContent: 'space-between' }}>
        <h1>
          Note 复习 <span className="muted small">
            {i + 1} / {queue.length}
          </span>
        </h1>
        <button className="ghost" onClick={() => go('notes')}>
          退出
        </button>
      </div>
      <Card>
        <div className="small muted">
          {note.subject} · {CAT_LABEL[note.category] || note.category}
          {note.nodeId ? ` · 🌳 ${nodePath(note.subject, note.nodeId)}` : ''}
        </div>
        <h2 className="nr-title">{note.title}</h2>
        {phase === 'recall' ? (
          <>
            <p>先别看，回想一下这篇写了什么：分几块、每块的要点、关键词和公式。可以在草稿纸上写一写，想不起来的地方就是待会儿要重点看的。</p>
            {heads.length > 0 && (
              <ul className="nr-heads">
                {heads.map((h, k) => (
                  <li key={k}>{h}</li>
                ))}
              </ul>
            )}
            <p className="small muted">
              {nImg ? `${nImg} 张图` : ''}
              {nMask + nHl ? ` · ${[nMask ? `${nMask} 个遮挡` : '', nHl ? `${nHl} 处重点` : ''].filter(Boolean).join('、')}，看的时候先盖着，点开对答案` : ''}
            </p>
            <button className="primary" onClick={() => setPhase('check')}>
              看笔记
            </button>
          </>
        ) : (
          <>
            {imgs.hiddenLeft > 0 && (
              <div className="row small">
                <span>🙈 还有 {imgs.hiddenLeft} 个遮挡没揭开，先想答案再点开。</span>
                <button className="ghost small" onClick={imgs.revealAll}>
                  全部揭开
                </button>
              </div>
            )}
            <article className="note-print note-read">
              <NoteImgContext.Provider value={imgs.ctx}>
                <NoteView markdown={note.markdown} />
              </NoteImgContext.Provider>
            </article>
            <div className="row wrap nr-rate">
              <span>刚才回想得怎么样？</span>
              {(['记得', '模糊', '忘了'] as const).map((x) => (
                <button key={x} className={RATE_TONE[x]} onClick={() => rate(x)}>
                  {x}
                  <span className="small">（{preview(x)}）</span>
                </button>
              ))}
            </div>
          </>
        )}
      </Card>
      {imgs.viewerEl}
    </div>
  );
}

/** 搜索结果里把搜的词标黄 */
function HitText({ text, q }: { text: string; q: string }) {
  const terms = q.split(/\s+/).filter(Boolean).map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  if (!terms.length) return <>{text}</>;
  const parts = text.split(new RegExp(`(${terms.join('|')})`, 'gi'));
  return <>{parts.map((p, i) => (i % 2 ? <mark key={i}>{p}</mark> : p))}</>;
}

/** 「📥 导入错题笔记」：同一科写过错题笔记的题，相关的排前面、默认勾上，导入到「待整理摘录」 */
function ImportMistakeNotes({ note, all, onImport, onClose }: { note: Note; all: Mistake[]; onImport: (ms: Mistake[]) => Promise<void>; onClose: () => void }) {
  const cands = mistakeNoteCandidates(all, note);
  const [pick, setPick] = useState<Set<string>>(() => new Set(cands.filter((c) => c.score > 0 && !c.imported).map((c) => c.m.id)));
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const related = cands.filter((c) => c.score > 0 || c.imported);
  const others = cands.filter((c) => c.score === 0 && !c.imported);
  const list = showAll || !related.length ? cands : related;
  const toggle = (id: string, on: boolean) => setPick((s) => { const n = new Set(s); if (on) n.add(id); else n.delete(id); return n; });
  return (
    <div className="sheet-backdrop">
      <div className="sheet sheet-wide">
        <div className="row wrap" style={{ justifyContent: 'space-between' }}>
          <b>📥 导入错题笔记到「{note.title}」</b>
          <button className="ghost" onClick={onClose}>
            关闭
          </button>
        </div>
        <p className="small muted">
          错题页「📝 笔记 / 关键步骤」里自己写的东西（文字、插的图、手写）原样搬过来，放在这篇 Note 最后「📥 待整理摘录」下面，每条带回到原题的链接。
          {related.length ? ' 和这篇相关的（同一知识点、同一专题、用它起草过）已经勾上。' : ' 没找到和这篇特别相关的，下面是这一科所有写过笔记的题。'}
        </p>
        <ul className="plain imn-list">
          {list.map(({ m, imported }) => (
            <li key={m.id} className={`imn ${pick.has(m.id) ? 'on' : ''}`}>
              <label className="check">
                <input type="checkbox" checked={pick.has(m.id)} onChange={(e) => toggle(m.id, e.target.checked)} aria-label={`导入 ${stemTitle(m)}`} />
                <span className="small">
                  <b>{stemTitle(m)}</b> <span className="muted">{nodeName(m).split(' › ').slice(-1)[0]} · {new Date(m.createdAt).toLocaleDateString()}</span>
                  {imported && <Badge>已导入过</Badge>}
                </span>
              </label>
              <div className="imn-prev">
                <NoteView markdown={m.note!.markdown} />
              </div>
            </li>
          ))}
        </ul>
        {!showAll && related.length > 0 && others.length > 0 && (
          <button className="ghost small" onClick={() => setShowAll(true)}>
            还有 {others.length} 道这一科的错题写了笔记，也看看
          </button>
        )}
        <div className="row">
          <button className="primary" disabled={!pick.size || busy} onClick={async () => (setBusy(true), await onImport(cands.filter((c) => pick.has(c.m.id)).map((c) => c.m)))}>
            {busy ? '导入中…' : `导入 ${pick.size} 条`}
          </button>
        </div>
      </div>
    </div>
  );
}
