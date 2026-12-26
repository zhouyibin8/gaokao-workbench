import NoteInk from './NoteInk';
import NoteScratch from './NoteScratch';
import { isParentDevice } from '../lib/device';
/**
 * 错题里的「笔记 / 关键步骤」：自己写，可以 ==高亮==、**加粗**、插入图片（插入前可以裁剪、擦除）、写公式 $...$。
 * 存成 Markdown，图片存本机 images 表；预览和打印用同一套排版。
 */
import { lazy, Suspense, isValidElement, useContext, useRef, useState, type ReactNode } from 'react';
import ReactMarkdown from 'react-markdown';
import { db } from '../lib/db';
import { useImageURL, useLive } from '../lib/mistakes';
import { ensureMistakeNote, mistakeNoteId, mistakeTitle, pruneNoteImages } from '../lib/kb';
import type { Mistake } from '../lib/types';
import RichToolbar from './RichToolbar';
import { P, rehypePlugins, remarkPlugins } from './mdConfig';
import { hlKey, MaskedImg, NoteImgContext, useNoteImgs } from './NoteStudy';

import { noteImageIds } from '../lib/noteImages';
import { noteImages } from '../lib/noteStudy';
const NoteTidy = lazy(() => import('./NoteTidy'));
export { noteImageIds };
/** React children 里的纯文字（==重点== 的 key 用） */
function textOf(c: ReactNode): string {
  if (c == null || typeof c === 'boolean') return '';
  if (typeof c === 'string' || typeof c === 'number') return String(c);
  if (Array.isArray(c)) return c.map(textOf).join('');
  if (isValidElement(c)) return textOf((c.props as { children?: ReactNode }).children);
  return '';
}
/** ==高亮== 换成一个特殊链接，渲染时画成 <mark>（react-markdown 默认不认 ==） */
export function markHighlights(md: string): string {
  return md.replace(/==([^\n]+?)==/g, (_, t) => `[${t}](#hl)`);
}

function NoteImg({ id, alt }: { id: string; alt?: string }) {
  const url = useImageURL(id);
  const ctx = useContext(NoteImgContext);
  if (!url) return <span className="fig-loading" />;
  const a = alt || '笔记图片';
  // 截图整理时裁出来的图（alt 以「图：」开头）下面写一行图名
  const cap = a.startsWith('图：') ? <span className="fig-cap">{a.slice(2)}</span> : null;
  return (
    <>
      {ctx ? <MaskedImg id={id} url={url} ctx={ctx} alt={a} /> : <img className="note-img" src={url} alt={a} />}
      {cap}
    </>
  );
}

export function NoteView({ markdown }: { markdown: string }) {
  const ctx = useContext(NoteImgContext);
  return (
    <div className="md mnote">
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        rehypePlugins={rehypePlugins}
        urlTransform={(u) => u}
        components={{
          p: P,
          img: ({ src, alt }) => {
            const m = typeof src === 'string' ? src.match(/^img:([\w-]+)$/) : null;
            return m ? <NoteImg id={m[1]} alt={alt} /> : null;
          },
          a: ({ href, children }) =>
            href === '#hl' ? (
              ctx?.hide && !ctx.isRevealed(hlKey(textOf(children))) ? (
                // 复习「遮住重点」：重点先盖住，点开
                <button type="button" className="hl-blank" aria-label="揭开重点" onClick={() => ctx.reveal(hlKey(textOf(children)))}>
                  {children}
                </button>
              ) : (
                <mark>{children}</mark>
              )
            ) : href?.startsWith('#orig:') ? (
              ctx?.onOpen ? (
                <button type="button" className="orig-chip no-print" onClick={() => ctx.onOpen!(href.slice(6))}>
                  {children}
                </button>
              ) : null
            ) : href?.startsWith('#/') ? (
              // 摘录的出处：本站页面，当前页打开
              <a href={href} className="clip-src">
                {children}
              </a>
            ) : (
              <a href={href} target="_blank" rel="noreferrer">
                {children}
              </a>
            ),
        }}
      >
        {markHighlights(markdown)}
      </ReactMarkdown>
    </div>
  );
}

/** 错题页「📝 笔记 / 关键步骤」：内容就是这道题的错题 Note（Notes 里同一篇），在这里也能直接写 */
export default function MistakeNoteCard({ m }: { m: Mistake }) {
  const id = mistakeNoteId(m.id);
  const merged = useLive(()=>db.notes.filter(n=>!!n.mergedFrom?.some(r=>r.mistakeId===m.id)).toArray(),[m.id]);
  const links=merged?.map(n=><p key={n.id}><a href={'#/note/'+n.id}>查看合并篇 · {n.title}</a></p>);
  const note = useLive(() => db.notes.get(id).then((n) => n ?? null), [id]);
  const [draft, setDraft] = useState<string | null>(null);
  const ta = useRef<HTMLTextAreaElement>(null);
  const text = note?.markdown.trim() || '';

  const [tidyOpen, setTidyOpen] = useState(false);
  const md = draft ?? text;
  const images = useNoteImgs({ markdown: md, masks: note?.masks }, { hide: false });
  const preview = (
    <NoteImgContext.Provider value={images.ctx}>
      {note && draft === null ? <NoteInk id={note.id} markdown={md}><NoteView markdown={md} /></NoteInk> : <NoteView markdown={md} />}
      {images.viewerEl}
    </NoteImgContext.Provider>
  );
  const tidy = noteImages(md).length > 0 && (
    <button className="small no-print" onClick={() => setTidyOpen(true)}>✨ 截图整理成文字</button>
  );
  const dialog = tidyOpen && (
    <Suspense fallback={<p>加载中…</p>}>
      <NoteTidy
        note={{ id, title: note?.title || mistakeTitle(m), subject: m.subject, masks: note?.masks }}
        md={md}
        onClose={() => setTidyOpen(false)}
        onApply={(out) => { setDraft(out); setTidyOpen(false); }}
      />
    </Suspense>
  );

  const save = async () => {
    const md = (draft ?? '').trim();
    if (md || note) {
      await ensureMistakeNote(m);
      await db.notes.update(id, { markdown: md, images: noteImageIds(md), updatedAt: Date.now() });
    }
    await pruneNoteImages(id); // 删掉笔记里不再用的图
    setDraft(null);
  };
  const cancel = async () => {
    setDraft(null);
    await pruneNoteImages(id); // 插入后又取消的图
  };
  const open = (
    <a className="small" href={`#/note/${id}`} title="在 Notes 里打开：截图整理成文字、遮挡复习、打印">
      📚 在 Notes 里打开
    </a>
  );

  if (note === undefined) return <p className="muted small">加载中…</p>;
  if (draft === null)
    return text ? (
      <>
        {links}
        {preview}
        {!isParentDevice() && <NoteScratch key={id} id={id} />}
        {dialog}
        <div className="row wrap no-print">
          <button className="ghost small" onClick={() => setDraft(text)}>
            ✎ 编辑笔记
          </button>
          {tidy}
          {open}
          <span className="muted small">{new Date(note!.updatedAt).toLocaleString()} 更新</span>
        </div>
      </>
    ) : (
      <div className="row wrap no-print">
        {links}
        <span className="muted small">记下这题的关键步骤、老师讲的方法、易错点；可以高亮、插图片、贴截图。写好后可在 Notes 查看，标题可单独修改。</span>
        <button onClick={() => setDraft('')}>＋ 写笔记</button>
      </div>
    );

  return (
    <div className="mnote-edit">
      <RichToolbar ta={ta} value={draft} onChange={setDraft} ownerId={id} />
      {tidy}
      {dialog}
      <textarea ref={ta} className="mnote-ta" rows={8} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={'关键步骤、方法、易错点…\n选中文字点「高亮」；「插入图片」可以先裁剪、擦掉多余的地方。'} aria-label="笔记内容" />
      {draft.trim() && (
        <div className="mnote-preview">
          <div className="muted small">预览</div>
          {preview}
        </div>
      )}
      <div className="row">
        <button className="primary" onClick={save}>
          保存笔记
        </button>
        <button className="ghost" onClick={cancel}>
          取消
        </button>
      </div>
    </div>
  );
}

/** 复习、打印时显示这道题的笔记（错题 Note 的正文）；没写就什么都不显示 */
export function MistakeNoteShow({ mistakeId, children }: { mistakeId: string; children: (md: string) => ReactNode }) {
  const md = useLive(() => db.notes.get(mistakeNoteId(mistakeId)).then((n) => n?.markdown.trim() || ''), [mistakeId]);
  return md ? <>{children(md)}</> : null;
}
