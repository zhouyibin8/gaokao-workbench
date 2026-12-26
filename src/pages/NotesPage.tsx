import NoteInk from '../ui/NoteInk';
import NoteScratch from '../ui/NoteScratch';
import StructuredNoteView from '../ui/StructuredNoteView';
import { readConclusion, writeConclusion, blankConclusion } from '../lib/secondaryConclusion';
import SecondaryConclusion, { SectionImage } from '../ui/SecondaryConclusion';
import { insertImageTranscript } from '../lib/noteImages';
import BrowseDates, { useBrowseDates, inBrowseDates } from '../ui/BrowseDates';
import { patchMistake } from '../lib/mistakes';
import FindNoteNodes from '../ui/FindNoteNodes';
import MergeNotes from '../ui/MergeNotes'
import {isParentDevice} from '../lib/device';
import {removeOriginal} from '../lib/originals';
import {listedNotes,restoreSource,undoMerge} from '../lib/mergeNotes'
import Tutor from "../ui/Tutor";
import {renameNotes} from '../lib/study';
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
import { essayMaterial, mistakeMaterial, NOTE_SEED, relatedMistakes, vocabMaterial, type NoteSeed } from '../lib/notes';
import { ensureMistakeNote, kbEntries, kbGroups, liveNotes, mistakeNoteId, mistakeTitle, placeOf, previewText, pruneNoteImages, type KbEntry } from '../lib/kb';
import { FigMd } from '../ui/QuestionView';
import CauseClusters from '../ui/CauseClusters';
import { parseCitations } from '../lib/citation';
import { uid, useLive } from '../lib/mistakes';
import { NOTE_CATEGORIES } from '../prompts/notes';
import type { Note, NoteSubject, WebSource } from '../lib/types';
import { Sources } from '../ui/CoreSentence';
import { NoteView, noteImageIds } from '../ui/MistakeNote';
import { OrderQuiz } from '../ui/OrderQuiz';
import { arrowSteps, orderedLists } from '../lib/ordering';
import RichToolbar from '../ui/RichToolbar';
import { MaskEditor, NoteImgContext, useNoteImgs } from '../ui/NoteStudy';
import { highlightTexts } from '../lib/noteTidy';
import NoteTidy from '../ui/NoteTidy';
import { dueNotes, enrollNote, maskCount, noteHeadings, noteImages, plainText, rateNote, searchNotes } from '../lib/noteStudy';
import { DAY, dayStart } from '../lib/srs';
import { getImageBlob, useImageURL } from '../lib/mistakes';
import type { MaskRect, NoteRating } from '../lib/types';


const fmtDay = (t: number) => new Date(t).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });
/** 截图为主的 Note：打开先看，不用先进编辑 */
const defaultView = (n: Note) => (n.status !== 'AI 草稿' && (plainText(n.markdown) || noteImages(n.markdown).length) ? 'read' : 'split');

const SUBJECTS: NoteSubject[] = ['数学', '物理', '化学', '生物', '英语', '语文'];
const CAT_LABEL: Record<string, string> = { 节: '按节' };
const NOTES_PRINT = 'notesPrint';

function NoteImageRecognition({ markdown, onChange }: { markdown: string; onChange: (value: string) => void }) {
  const ids = noteImages(markdown);
  if (!ids.length) return null;
  return <details className="no-print">
    <summary>识别笔记图片</summary>
    <div className="row wrap">{[...new Set(ids)].map(id =>
      <SectionImage key={id} id={id} label="笔记图片" kind="note"
        onRecognized={text => onChange(insertImageTranscript(markdown, id, text))} />
    )}</div>
  </details>;
}

function NewNote({ initialSubject, seed, onCreated, onCancel }: { initialSubject: NoteSubject; seed?: NoteSeed | null; onCreated: (id: string) => void; onCancel: () => void }) {
  const [subject, setSubject] = useState(initialSubject);
  const [category, setCategory] = useState(seed?.category || '');
  const [topic, setTopic] = useState(seed?.topic || '');
  const [nodeIds, setNodeIds] = useState<string[]>(seed?.nodeId ? [seed.nodeId] : []);
  const [selected, setSelected] = useState<string[]>(seed?.mistakeIds ?? []);
  const [markdown, setMarkdown] = useState('');
  const [template, setTemplate] = useState(false);
  const [showMistakes, setShowMistakes] = useState(false);
  const [attachmentBusy, setAttachmentBusy] = useState(false);
  const [mistakeQuery, setMistakeQuery] = useState('');
  const [id] = useState(uid);
  const editor = useRef<HTMLTextAreaElement>(null);
  const saved = useRef(false);
  const active = useRef(true);
  const saving = useRef(false);
  const mistakes = useLive(() => db.mistakes.where('subject').equals(subject).toArray(), [subject]);
  const available = (mistakes ?? []).filter(m => !m.deletedAt);
  const chosen = available.filter(m => selected.includes(m.id));
  const related = showMistakes ? [
    ...chosen,
    ...relatedMistakes(available.filter(m => !selected.includes(m.id)), subject, mistakeQuery.trim() || topic),
  ] : [];
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const abort = useRef<AbortController | null>(null);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
      abort.current?.abort();
      if (!saved.current && !saving.current) void db.images.where('mistakeId').equals(id).delete();
    };
  }, [id]);
  const changeMarkdown = (value: string) => {
    if (active.current) setMarkdown(value);
    else if (!saved.current && !saving.current) void db.images.where('mistakeId').equals(id).delete();
  };
  const draftCategory = category || NOTE_CATEGORIES[subject][0];

  const material = async () => {
    const parts: string[] = [];
    if (chosen.length) {
      // 这些题自己写的笔记（错题 Note 的正文）也给 AI 参考
      const ns = await db.notes.bulkGet(chosen.map((m) => mistakeNoteId(m.id)));
      const mine = new Map(ns.filter((n): n is Note => !!n?.mistakeId).map((n) => [n.mistakeId!, n.markdown]));
      parts.push('【相关错题】\n' + mistakeMaterial(chosen, mine));
    }
    if (subject === '英语') {
      if (draftCategory === '话题词汇') parts.push('【单词本】\n' + vocabMaterial(await db.vocab.toArray(), topic));
      if (draftCategory === '语法专题' || draftCategory === '高频错误') parts.push('【作文里的语法错误】\n' + essayMaterial(await db.essays.toArray(), '英语', ['病句', '错别字', '用词']));
      if (draftCategory === '写作素材') parts.push('【作文亮点和升格建议】\n' + essayMaterial(await db.essays.toArray(), '英语', ['亮点', '表达提升']));
    }
    if (subject === '语文' && (draftCategory === '作文素材' || draftCategory === '默写易错字')) parts.push('【作文批注】\n' + essayMaterial(await db.essays.toArray(), '语文', draftCategory === '默写易错字' ? ['错别字'] : ['亮点', '表达提升']));
    return parts.join('\n\n');
  };
  const create = async (useAI = false) => {
    if (saving.current || attachmentBusy) return;
    saving.current = true;
    const title = topic.trim() || (template ? '二级结论' : '未命名笔记');
    setErr('');
    setBusy(useAI ? 'AI 起草中…' : '保存中…');
    let body = template && !readConclusion(markdown) ? writeConclusion(markdown, blankConclusion) : markdown;
    let sources: WebSource[] | undefined;
    try {
      if (useAI) {
        const controller = new AbortController();
        abort.current = controller;
        const result = await draftNote(subject, draftCategory, title, await material(), { signal: controller.signal });
        if (controller.signal.aborted) return;
        body = [body.trimEnd(), result.markdown].filter(Boolean).join('\n\n');
        sources = result.sources.length ? result.sources : undefined;
      }
      const now = Date.now();
      await db.notes.add({
        id, subject, category: useAI ? draftCategory : category || '自由笔记', title, markdown: body,
        images: noteImageIds(body), status: useAI ? 'AI 草稿' : '已修改', aiMarkdown: useAI ? body : undefined,
        fromMistakes: selected, nodeId: nodeIds[0], extraNodeIds: nodeIds.slice(1), createdAt: now, updatedAt: now, sources,
      });
      saved.current = true;
      sessionStorage.setItem('notesSubject', subject);
      if (active.current) onCreated(id);
    } catch (e) {
      if (active.current) setErr(explainError(e));
    } finally {
      saving.current = false;
      if (active.current) setBusy('');
      else if (!saved.current) void db.images.where('mistakeId').equals(id).delete();
    }
  };

  return <div className="page">
    <Card title="新建笔记">
      <fieldset disabled={!!busy} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
        <div className="row wrap">
          <select aria-label="笔记学科" value={subject} onChange={e => {
            setSubject(e.target.value as NoteSubject);
            setNodeIds([]);
            setSelected([]);
            setCategory('');
            setMistakeQuery('');
            setTemplate(false);
          }}>
            {SUBJECTS.map(s => <option key={s}>{s}</option>)}
          </select>
          <input aria-label="笔记标题" placeholder="标题（选填）" value={topic} onChange={e => setTopic(e.target.value)} />
          {(subject === '数学' || subject === '物理') && <div className="seg">
            <button aria-pressed={!template} className={!template ? 'on' : ''} onClick={() => setTemplate(false)}>普通笔记</button>
            <button aria-pressed={template} className={template ? 'on' : ''} onClick={() => setTemplate(true)}>二级结论</button>
          </div>}
        </div>
        {template && (subject === '数学' || subject === '物理') ?
          <SecondaryConclusion id={id} subject={subject} title={topic} markdown={markdown} onChange={changeMarkdown} defaultOpen onAttachmentBusy={setAttachmentBusy} /> :
          <>
            <RichToolbar ta={editor} value={markdown} onChange={changeMarkdown} ownerId={id} onAttachmentBusy={setAttachmentBusy} />
            <textarea ref={editor} autoFocus aria-label="笔记正文" placeholder="直接写笔记…" className="secondary-field" rows={8}
              value={markdown} onChange={e => changeMarkdown(e.target.value)} />
            <NoteImageRecognition markdown={markdown} onChange={changeMarkdown} />
          </>}
        <details onToggle={e => setShowMistakes(e.currentTarget.open)}>
          <summary>关联错题（选填）{selected.length ? ' · ' + selected.length + ' 道' : ''}</summary>
          {showMistakes && <>
            <input aria-label="搜索关联错题" placeholder="搜索本学科错题" value={mistakeQuery} onChange={e => setMistakeQuery(e.target.value)} />
            {related.map(m => <label key={m.id} className="check" style={{ display: 'flex' }}>
              <input type="checkbox" checked={selected.includes(m.id)} onChange={e => {
                setSelected(ids => e.target.checked ? [...ids, m.id] : ids.filter(x => x !== m.id));
              }} />
              {(m.core?.text || m.stem.markdown).replace(/\s+/g, ' ').slice(0, 60)}
            </label>)}
            {!related.length && <p className="small muted">没有匹配的错题</p>}
          </>}
        </details>
        <details>
          <summary>知识点（选填）{nodeIds.length ? ' · ' + nodeIds.length + ' 项' : ''}</summary>
          <FindNoteNodes key={subject} subject={subject} content={[topic, markdown].join('\n')} value={nodeIds} onChange={setNodeIds} />
          <NodePicker subject={subject} value={nodeIds} onChange={setNodeIds} />
        </details>
        {!template && <details>
          <summary>更多起草选项</summary>
          <select aria-label="起草分类" value={draftCategory} onChange={e => setCategory(e.target.value)}>
            {NOTE_CATEGORIES[subject].map(c => <option key={c} value={c}>{CAT_LABEL[c] || c}</option>)}
          </select>
          <button disabled={!topic.trim() || attachmentBusy} onClick={() => create(true)}>AI 起草并保存</button>
        </details>}
      </fieldset>
      {err && <p className="err">{err}</p>}
      <div className="row wrap">
        <button className="primary" disabled={!!busy || attachmentBusy} onClick={() => create()}>{busy || '保存笔记'}</button>
        <button className="ghost" onClick={onCancel}>取消</button>
      </div>
    </Card>
  </div>;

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
  // 错题 Note：标题（核心一句话）、知识点都从这道题读
  const mk = useLive(() => (note?.mistakeId ? db.mistakes.get(note.mistakeId).then((x) => x ?? null) : null), [note?.mistakeId]);
  const imgs = useNoteImgs(note, {
    removeOriginal: view==='read' && !isParentDevice() ? async imageId=>{
      if(!note || flush.current || (text??note.markdown)!==note.markdown){alert('笔记正在更新，请保存后重新打开');return false}
      try{
        if(!await removeOriginal(note.id,imageId,note.markdown))return false;
        setText(null);setUndo(null);return true;
      }catch(e){alert(String(e));return false}
    }:undefined,
    hide: hide && view === 'read', editMasks: maskMode && view === 'read' ? setMaskId : undefined });
  const [tidying, setTidying] = useState('');
  const [undo, setUndo] = useState<string | null>(null);
  const [nodeOpen, setNodeOpen] = useState(false);
  const saveT = useRef<ReturnType<typeof setTimeout>>();
  const ta = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (note && view === null) setView(defaultView(note));
  }, [note, view]);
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
  const structured = !!readConclusion(md);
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

      await db.notes.update(note.id, { markdown: v, images: noteImageIds(v), status: note.aiMarkdown && v === note.aiMarkdown ? 'AI 草稿' : '已修改', updatedAt: Date.now() });
      setText(current => current === v ? null : current);
    };
    flush.current = save;
    saveT.current = setTimeout(save, 500);
  };
  return (
    <div className="page note-page">
      {note.mergedFrom&&note.updatedAt===note.createdAt&&!note.review&&<button className="no-print" disabled={(text??note.markdown)!==note.markdown||!!flush.current} onClick={async()=>{
        if(!confirm('撤回这次合并？只移除未改动的新篇和它的图片副本。'))return
        try{await undoMerge(note.id);go('notes')}catch(e){alert(String(e))}
      }}>撤回正文合并</button>}
      {mk?.core?.text&&<details><summary>核心一句话</summary><FigMd text={mk.core.text}/></details>}
      <Tutor key={note.id} context={note.title+"\n"+(text??note.markdown)} figures={noteImageIds((text??note.markdown).replace(/\]\(#orig:[\w-]+\)/g,""))} />
      <div className="row wrap no-print">
        {[true,false].map(manual=><button key={String(manual)} onClick={()=>renameNotes([{note:{...note,markdown:text??note.markdown},m:mk||undefined,virtual:false}],manual)}>{manual?'改标题':'AI 建议标题'}</button>)}
        {note.previousTitles?.length&&<details><summary>旧标题</summary>{note.previousTitles.join(' · ')}</details>}
      </div>
      <div className="row wrap no-print" style={{ justifyContent: 'space-between' }}>
        {mk ? (
          <h1 className="kb-title">
            <FigMd text={note.title} inline /> {mk.core?.text.trim() ? mk.core.status !== '已确认' ? <Badge tone="warn">一句话待确认</Badge> : null : <Badge tone="warn">还没写核心一句话</Badge>}
          </h1>
        ) : (
          <h1>
            {note.title} <Badge tone={note.status === 'AI 草稿' ? 'warn' : 'ok'}>{note.status}</Badge>
          </h1>
        )}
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
        {note.mistakeId ? (
          <>
            <span className="small">🌳 {mk?.nodeIds[0] ? nodePath(note.subject, mk.nodeIds[0]) : <span className="muted">这道题还没挂知识点</span>}</span>
            <a className="small" href={`#/m/${note.mistakeId}`} title="知识点、核心一句话在原题里改">
              ↗ 看原题 · 改一句话
            </a>
          </>
        ) : (
          <>
            <span className="small">🌳 {note.nodeId ? nodePath(note.subject, note.nodeId) : <span className="muted">没挂到知识点</span>}</span>
            <button className="ghost small" onClick={() => setNodeOpen(!nodeOpen)}>
              {note.nodeId ? '改挂' : '挂到知识点'}
            </button>
            {note.nodeId && (
              <button className="ghost small" onClick={() => db.notes.update(note.id, { nodeId: undefined, extraNodeIds: [] })}>
                取消挂
              </button>
            )}
          </>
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
      {mk && <button className="ghost small no-print" onClick={() => setNodeOpen(!nodeOpen)}>选知识点</button>}
      {mk && (
        <details className="kb-stem no-print">
          <summary className="small">看原题</summary>
          <FigMd text={mk.stem.markdown} figures={mk.images.figures} />
        </details>
      )}
      {nodeOpen && (
        <div className="no-print">
          {(() => {
            const value = mk?.nodeIds || [note.nodeId, ...(note.extraNodeIds || [])].filter((id): id is string => !!id);
            const onChange = (ids: string[]) => {
              if (mk) void patchMistake(mk.id, x => ({ ...x, nodeIds: ids }));
              else void db.notes.update(note.id, { nodeId: ids[0], extraNodeIds: ids.slice(1), updatedAt: Date.now() });
            };
            return <>
              <FindNoteNodes subject={note.subject} content={note.title + '\n' + md} value={value} onChange={onChange} />
              <NodePicker subject={note.subject} value={value} onChange={onChange} />
            </>;
          })()}
        </div>
      )}
      {v !== 'read' && (note.subject === '数学' || note.subject === '物理') &&
        <SecondaryConclusion key={'secondary-' + note.id} id={note.id} subject={note.subject} title={note.title} markdown={md} onChange={onChange} defaultOpen={structured} />}
      {v !== 'read' && !structured && <p className="muted small no-print">
        {note.subject} · {CAT_LABEL[note.category] || note.category} · Markdown：# 标题，**加粗**，==高亮==，| 表格 |，$公式$。可以插入图片、手绘图或上传 PDF。AI 草稿改过以后标「已修改」。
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
      {!structured && !isParentDevice() && <NoteImageRecognition markdown={md} onChange={onChange} />}
      {v === 'read' && !isParentDevice() && <NoteScratch key={'scratch-' + note.id} id={note.id} />}
      {v !== 'read' && structured && <details className="no-print"><summary>编辑 Markdown 原文</summary>
        <RichToolbar ta={ta} value={md} onChange={onChange} ownerId={note.id} />
        <textarea ref={ta} className="note-src" value={md} onChange={e => onChange(e.target.value)} aria-label="Markdown 原文" spellCheck={false} />
      </details>}
      {v !== 'read' && !structured && (
        <div className="no-print mnote-edit">
          <RichToolbar ta={ta} value={md} onChange={onChange} ownerId={note.id} />
        </div>
      )}
      <div className={`note-edit ${v === 'read' ? 'preview' : v}`}>
        {v !== 'read' && !structured && <textarea ref={ta} className="note-src no-print" value={md} onChange={(e) => onChange(e.target.value)} aria-label="Markdown 原文" spellCheck={false} />}
        {v !== 'edit' && (
          <article className={`note-print ${v === 'read' ? 'note-read' : ''}`}>
            <NoteImgContext.Provider value={imgs.ctx}>
              {v === 'read' ? <NoteInk id={note.id} markdown={md}><StructuredNoteView markdown={md} /></NoteInk> : <StructuredNoteView markdown={md} />}
            </NoteImgContext.Provider>
          </article>
        )}
      </div>
      {imgs.viewerEl}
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
            if (confirm(note.mistakeId ? '清空这道题的笔记？（错题和核心一句话都还在）' : `删除「${note.title}」？`)) {
              await db.notes.delete(note.id);
              await db.images.where('mistakeId').equals(note.id).delete();
              go('notes');
            }
          }}
        >
          {note.mistakeId ? '清空笔记' : '删除这篇'}
        </button>
      </div>
    </div>
  );
}

/** 批量打印：sessionStorage 里的 id，一篇一页，右侧手写批注栏 */
export function NotesPrint({ go }: { go: (r: string) => void }) {
  const ids: string[] = JSON.parse(sessionStorage.getItem(NOTES_PRINT) || '[]');
  // 错题 Note 没写笔记的也在列表里（虚拟的），一起从知识库条目里取
  const notes = useLive(async () => {
    const es = new Map(kbEntries(await db.notes.toArray(), await db.mistakes.toArray()).map((e) => [e.note.id, e]));
    return ids.map((id) => es.get(id)).filter((e): e is KbEntry => !!e);
  }, [ids.join(',')]);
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
      {notes.map(({ note: n, m }) => (
        <article key={n.id} className="note-print note-sheet">
          {m && (
            <h2 className="kb-print-title">
              {placeOf(n.subject, n.nodeId).detail && <span className="muted small">{placeOf(n.subject, n.nodeId).detail} · </span>}
              <FigMd text={n.title} inline />
            </h2>
          )}
          {m?.core?.text&&<FigMd text={m.core.text}/>}
          {!m&&n.previousTitles?.length?<h2>{n.title}</h2>:null}
          <NoteView markdown={n.markdown} />
        </article>
      ))}
    </div>
  );
}

type KbFilter = 'all' | 'mistake' | 'own' | 'pending';

/**
 * Notes = 知识库。每科按知识结构的专题分组，组里编号：
 * 「1. 对应章节 · 核心一句话」是错题 Note（正文是这道题的笔记），自己新建的归纳 Note 也挂在知识点下面。
 */
export default function NotesPage({ go }: { go: (r: string) => void }) {
  // 从错题页「用这道题生成 Note」过来：预填科目、主题、分类和这道题
  const [seed, setSeed] = useState<NoteSeed | null>(() => {
    const s = sessionStorage.getItem(NOTE_SEED);
    return s ? (JSON.parse(s) as NoteSeed) : null;
  });
  useEffect(() => { sessionStorage.removeItem(NOTE_SEED); }, []);
  const [subject, setSubject] = useState<NoteSubject>(() => seed?.subject || (sessionStorage.getItem('notesSubject') as NoteSubject) || '数学');
  const [creating, setCreating] = useState(!!seed);
  const [pick, setPick] = useState<Set<string>>(new Set());
  const [q, setQ] = useState('');
  const [groupName,setGroupName]=useState('');
  const [merging,setMerging]=useState<KbEntry[]|null>(null)
  const [byChapter,setChapter]=useState(false);
  const [only, setOnly] = useState<KbFilter>('all');
  const allNotes = useLive(() => db.notes.toArray(), []);
  const mistakes = useLive(() => db.mistakes.toArray(), []);
  const [archive,setArchive]=useState(false);
  const all = useMemo(() => (allNotes && mistakes ? listedNotes(kbEntries(allNotes, mistakes),allNotes,archive) : []), [allNotes, mistakes,archive]);
  const dates = useBrowseDates('student-notes');
  if (creating) return <NewNote initialSubject={subject} seed={seed}
    onCreated={id => go('note/' + id)} onCancel={() => { setCreating(false); setSeed(null); }} />;
  if (!allNotes || !mistakes) return <p className="muted">加载中…</p>;
  const now = Date.now();
  const due = dueNotes(liveNotes(allNotes, mistakes), now);
  const pendingOf = (e: KbEntry) => !!e.m?.core?.text.trim() && e.m.core.status !== '已确认';
  const mine = all.filter((e) => e.note.subject === subject);
  const nPending = mine.filter(pendingOf).length;
  const shown = mine.filter(e => inBrowseDates(e.note.updatedAt || e.note.createdAt, dates)).filter(e=>!groupName||!mine.some(x=>x.note.studyGroup===groupName)||e.note.studyGroup===groupName).filter((e) => only === 'all' || (only === 'mistake' ? !!e.m : only === 'own' ? !e.m : pendingOf(e)));
  const chapters = kbGroups(shown, subject);
  const groups = byChapter || !chapters.length ? chapters : [{key:'time',title:'最近更新',items:chapters.flatMap(g=>g.items).sort((a,b)=>b.e.note.updatedAt-a.e.note.updatedAt)}];
  // 搜索时搜全部科目
  const hits = q.trim() ? searchNotes(all.filter(e => inBrowseDates(e.note.updatedAt || e.note.createdAt, dates)).map(e=>({...e.note,title:[e.note.title,e.m?.core?.text,e.note.studyGroup,...(e.note.previousTitles||[])].join(" ")})), q.trim()) : null;
  const byId = new Map(all.map((e) => [e.note.id, e]));
  const open = async (e: KbEntry) => go(`note/${e.virtual && e.m ? (await ensureMistakeNote(e.m)).id : e.note.id}`);
  const ids = groups.flatMap((g) => g.items.map((x) => x.e.note.id));
  const toggle = (id: string, on: boolean) => setPick((s) => { const x = new Set(s); if (on) x.add(id); else x.delete(id); return x; });
  const selected=all.filter(e=>pick.has(e.note.id));
  const subjMistakes = mistakes.filter((m) => m.subject === subject && !m.deletedAt);
  return (
    <div className="page">
      <div className="row wrap no-print" style={{ justifyContent: 'space-between' }}>
        {merging&&<MergeNotes items={merging} close={()=>setMerging(null)} created={id=>go('note/'+id)}/>}
        <h1>Notes · 知识库</h1>
        <BrowseDates range={dates} />
        {dates.today && !shown.length && <p className="muted">今天没有新建或更新的 Notes，可切换到全部。</p>}
        {(archive||allNotes.some(n=>n.archivedSources?.length))&&<button onClick={()=>{setArchive(!archive);setPick(new Set());setGroupName('');setOnly('all')}}>{archive?'返回普通列表':'合并归档'}</button>}
        {mine.some(e=>e.note.studyGroup)&&<select aria-label="合并组" value={groupName} onChange={e=>setGroupName(e.target.value)}><option value="">全部合并组</option>{Array.from(new Set(mine.map(e=>e.note.studyGroup).filter(Boolean))).map(g=><option key={g}>{g}</option>)}</select>}
        <button onClick={()=>setChapter(!byChapter)}>{byChapter?'按最近更新':'按章节分组'}</button>
        <div className="row wrap">
          {pick.size > 0 && (
            <button
              onClick={() => {
                sessionStorage.setItem(NOTES_PRINT, JSON.stringify(ids.filter((id) => pick.has(id))));
                go('notes-print');
              }}
            >
              🖨 打印所选（{pick.size}）
            </button>
          )}
          {selected.length>0&&<>
           {archive?<button onClick={async()=>{for(const e of selected)await restoreSource(e.note.id);setPick(new Set())}}>恢复到列表</button>:
           <button disabled={selected.length<2} onClick={()=>setMerging(selected)}>合并正文</button>}
           <button onClick={()=>confirm('为所选 '+selected.length+' 篇请求 AI 标题，预览后再保存？')&&renameNotes(selected)}>建议标题</button></>}
          <button onClick={() => window.print()} title="按知识点打印「编号 · 章节 · 一句话」目录">
            打印目录
          </button>
          <button className="primary" onClick={() => { setSeed(null); setCreating(true); }}>
            ＋ 新建
          </button>
        </div>
      </div>
      <p className="muted small no-print">写过笔记的错题在这里显示。标题与核心一句话分别维护，正文是这道题的笔记，都跟着错题走，不用自己选知识点。自己新建的归纳 Note 选好挂在哪个知识点，也排在这里。</p>
      <div className="row wrap no-print">
        <div className="seg wrap">
          {SUBJECTS.map((s) => (
            <button
              key={s}
              className={subject === s ? 'on' : ''}
              onClick={() => {
                setSubject(s);setGroupName("");
                setPick(new Set());
                setCreating(false);
                sessionStorage.setItem('notesSubject', s);
              }}
            >
              {s}
            </button>
          ))}
        </div>
        <div className="seg" role="group" aria-label="显示">
          {(
            [
              ['all', '全部'],
              ['mistake', '错题'],
              ['own', '自己记的'],
              ['pending', `一句话待确认${nPending ? `（${nPending}）` : ''}`],
            ] as const
          ).map(([k, label]) => (
            <button key={k} className={only === k ? 'on' : ''} onClick={() => setOnly(k)}>
              {label}
            </button>
          ))}
        </div>
      </div>
      <div className="row wrap notes-search no-print">
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="搜 Notes：一句话、笔记里的字，识别过的截图里的字也能搜" aria-label="搜 Notes" style={{ flex: 1, minWidth: 240 }} />
        {due.length > 0 && (
          <button className="primary" onClick={() => go('note-review')}>
            📅 今天复习 {due.length} 篇 Note
          </button>
        )}
      </div>
      {hits ? (
        <>
          <p className="small muted">{hits.length ? `全部科目里找到 ${hits.length} 篇` : '没找到。截图里的字要先在 Note 里点「🔍 让图片能搜」才搜得到。'}</p>
          <ul className="plain kb-list">
            {hits.map((h) => {
              const e = byId.get(h.note.id)!;
              return <KbRow key={h.note.id} e={e} detail={placeOf(e.note.subject, e.note.nodeId).detail || placeOf(e.note.subject, e.note.nodeId).title} subjectBadge snippet={h} q={q.trim()} onOpen={() => open(e)} />;
            })}
          </ul>
        </>
      ) : (
        <>
          {!creating && !groups.length && (
            <p className="muted">
              {only === 'all' ? `还没有${subject}的内容。错题写了笔记，就会自动出现在这里；也可以点「＋ 新建」自己记一篇（AI 可以用错题、${subject === '生物' ? '课本原文' : subject === '英语' ? '单词本和作文批注' : '作文批注'}起草）。` : '这一类还没有。'}
            </p>
          )}
          {subjMistakes.some((m) => m.reflection) && (
            <details className="card clusters-card no-print">
              <summary>
                <b>{subject} · 高频错因</b> <span className="muted small">近 30 天占比最高的 3 个错因和代表题</span>
              </summary>
              <CauseClusters all={subjMistakes} go={go} onCause={(code) => (sessionStorage.setItem('listFilter', JSON.stringify({ subject, cause: code })), go('list'))} />
            </details>
          )}
          <h2 className="print-only">{subject} · 知识库</h2>
          {groups.map((g) => (
            <section key={g.key} className="kgroup">
              <h3>
                {g.title} <span className="muted small no-print">{g.items.length}</span>
                <label className="check small no-print kb-pickall">
                  <input type="checkbox" aria-label={`选 ${g.title} 全部`} checked={g.items.every((x) => pick.has(x.e.note.id))} onChange={(ev) => g.items.forEach((x) => toggle(x.e.note.id, ev.target.checked))} /> 选这组打印
                </label>
              </h3>
              <ol className="plain kb-list">
                {g.items.map(({ e, detail }, k) => (
                  <KbRow key={e.note.id} no={k + 1} e={e} detail={detail} picked={pick.has(e.note.id)} onPick={(on) => toggle(e.note.id, on)} onOpen={() => open(e)} />
                ))}
              </ol>
            </section>
          ))}
        </>
      )}
    </div>
  );
}

/**
 * 知识库一行，位置固定：
 *   编号 │ 章节（小字）……………… 标记
 *        │ 标题（错题就是核心一句话）
 *        │ 笔记开头一行
 *        │ 截图缩略图
 */
function KbRow({ e, no, detail, picked, onPick, onOpen, subjectBadge, snippet, q }: { e: KbEntry; no?: number; detail: string; picked?: boolean; onPick?: (on: boolean) => void; onOpen: () => void; subjectBadge?: boolean; snippet?: { snippet: string; inImage: boolean }; q?: string }) {
  const n = e.note;
  const m = e.m;
  const now = Date.now();
  const body = previewText(n.markdown);
  const bad = m?.subject === '生物' && m.core?.text ? parseCitations(m.core.text).filter((c) => !c.valid) : [];
  const badges = (
    <>
      {n.studyGroup&&<Badge>同类 · {n.studyGroup}</Badge>}
      {m && !m.core?.text.trim() && <Badge tone="warn">还没写一句话</Badge>}
      {m?.core?.text.trim() && m.core.status !== '已确认' && <Badge tone="warn">待确认</Badge>}
      {m?.subject === '生物' && m.core?.status === '已确认' && <Badge tone="ok">已对照课本</Badge>}
      {bad.length > 0 && <Badge tone="warn">出处可疑</Badge>}
      {!m && n.status === 'AI 草稿' && <Badge tone="warn">AI 草稿</Badge>}
      {n.review && <Badge tone={n.review.nextReviewAt <= now ? 'warn' : undefined}>{n.review.nextReviewAt <= now ? '📅 今天复习' : `📅 ${fmtDay(n.review.nextReviewAt)}`}</Badge>}
      {maskCount(n) > 0 && <Badge>🙈 {maskCount(n)}</Badge>}
      {inboxCount(n.markdown) > 0 && <Badge>📥 {inboxCount(n.markdown)}</Badge>}
    </>
  );
  return (
    <li className="kb-item picking">
      {onPick && <input type="checkbox" className="pick no-print" aria-label={`选 ${n.title}`} checked={!!picked} onChange={(ev) => onPick(ev.target.checked)} />}
      <button className="ghost kb-row" onClick={onOpen}>
        <span className="kb-no">{no !== undefined ? `${no}.` : ''}</span>
        <span className="kb-main">
          <span className="kb-path">
            <span className="kb-where">
              {subjectBadge && <Badge>{n.subject}</Badge>} {detail}
              {!m && <span className="kb-cat"> · {CAT_LABEL[n.category] || n.category}</span>}
            </span>
            <span className="kb-badges no-print">{badges}</span>
          </span>
          <span className="kb-title">{m ? <FigMd text={n.title} inline /> : n.title}</span>
          {snippet?.snippet ? (
            <span className="kb-prev no-print">
              {snippet.inImage && <span className="muted">截图里：</span>}
              <HitText text={snippet.snippet} q={q || ''} />
            </span>
          ) : body ? (
            <span className="kb-prev no-print">{body}</span>
          ) : m && !noteImages(n.markdown).length ? (
            <span className="kb-prev kb-empty no-print">还没写笔记，点开写（可以贴截图）</span>
          ) : null}
          <span className="kb-thumbs no-print">
            <NoteThumbs md={n.markdown} />
          </span>
        </span>
      </button>
    </li>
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
  const notes0 = useLive(() => db.notes.toArray(), []);
  const ms = useLive(() => db.mistakes.toArray(), []);
  // 错题在回收站里的不复习
  const all = useMemo(() => (notes0 && ms ? liveNotes(notes0, ms) : undefined), [notes0, ms]);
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
  const mq = note.mistakeId ? ms?.find((x) => x.id === note.mistakeId) : undefined;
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
          {note.subject} · {mq ? '错题' : CAT_LABEL[note.category] || note.category}
          {(mq?.nodeIds[0] || note.nodeId) ? ` · 🌳 ${nodePath(note.subject, (mq?.nodeIds[0] || note.nodeId)!)}` : ''}
        </div>
        {mq ? (
          // 回想时先看题，核对时显示具体核心句
          phase === 'recall' ? (
            <div className="nr-stem">
              <FigMd text={mq.stem.markdown} figures={mq.images.figures} />
            </div>
          ) : (
            <h2 className="nr-title">
              💡 <FigMd text={mq.core?.text||note.title} inline />
            </h2>
          )
        ) : (
          <h2 className="nr-title">{note.title}</h2>
        )}
        {!isParentDevice() && <NoteScratch key={note.id} id={note.id} />}
        {phase === 'recall' ? (
          <>
            <p>{mq ? '先别看，回想这道题：核心一句话是什么、关键步骤和易错点在哪。' : '先别看，回想一下这篇写了什么：分几块、每块的要点、关键词和公式。'}可以在草稿纸上写一写，想不起来的地方就是待会儿要重点看的。</p>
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
                <NoteInk id={note.id} markdown={note.markdown}><StructuredNoteView markdown={note.markdown} /></NoteInk>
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
