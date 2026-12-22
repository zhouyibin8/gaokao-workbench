/**
 * 错题里的「笔记 / 关键步骤」：自己写，可以 ==高亮==、**加粗**、插入图片（插入前可以裁剪、擦除）、写公式 $...$。
 * 存成 Markdown，图片存本机 images 表；预览和打印用同一套排版。
 */
import { useContext, useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import { db } from '../lib/db';
import { patchMistake, pruneImages, useImageURL } from '../lib/mistakes';
import type { Mistake } from '../lib/types';
import RichToolbar from './RichToolbar';
import { P, rehypePlugins, remarkPlugins } from './mdConfig';
import { MaskedImg, NoteImgContext } from './NoteStudy';

const IMG_RE = /!\[[^\]]*\]\(img:([\w-]+)\)/g;
/** 笔记里引用到的图片 id */
export function noteImageIds(md: string): string[] {
  return [...new Set([...md.matchAll(IMG_RE)].map((m) => m[1]))];
}
/** ==高亮== 换成一个特殊链接，渲染时画成 <mark>（react-markdown 默认不认 ==） */
export function markHighlights(md: string): string {
  return md.replace(/==([^\n]+?)==/g, (_, t) => `[${t}](#hl)`);
}

function NoteImg({ id }: { id: string }) {
  const url = useImageURL(id);
  const ctx = useContext(NoteImgContext);
  if (!url) return <span className="fig-loading" />;
  if (!ctx) return <img className="note-img" src={url} alt="笔记图片" />;
  return <MaskedImg id={id} url={url} ctx={ctx} />;
}

export function NoteView({ markdown }: { markdown: string }) {
  return (
    <div className="md mnote">
      <ReactMarkdown
        remarkPlugins={remarkPlugins}
        rehypePlugins={rehypePlugins}
        urlTransform={(u) => u}
        components={{
          p: P,
          img: ({ src }) => {
            const m = typeof src === 'string' ? src.match(/^img:([\w-]+)$/) : null;
            return m ? <NoteImg id={m[1]} /> : null;
          },
          a: ({ href, children }) =>
            href === '#hl' ? (
              <mark>{children}</mark>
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

export default function MistakeNoteCard({ m }: { m: Mistake }) {
  const [draft, setDraft] = useState<string | null>(null);
  const ta = useRef<HTMLTextAreaElement>(null);
  const text = m.note?.markdown || '';

  const save = async () => {
    const md = (draft ?? '').trim();
    const updated = await patchMistake(m.id, (x) => ({ ...x, note: md ? { markdown: md, images: noteImageIds(md), updatedAt: Date.now() } : undefined }));
    if (updated) await pruneImages(updated); // 删掉笔记里不再用的图
    setDraft(null);
  };
  const cancel = async () => {
    setDraft(null);
    const cur = await db.mistakes.get(m.id);
    if (cur) await pruneImages(cur); // 插入后又取消的图
  };

  if (draft === null)
    return text ? (
      <>
        <NoteView markdown={text} />
        <div className="row no-print">
          <button className="ghost small" onClick={() => setDraft(text)}>
            ✎ 编辑笔记
          </button>
          <span className="muted small">{new Date(m.note!.updatedAt).toLocaleString()} 更新</span>
        </div>
      </>
    ) : (
      <div className="row wrap no-print">
        <span className="muted small">记下这题的关键步骤、老师讲的方法、易错点；可以高亮、插图片。</span>
        <button onClick={() => setDraft('')}>＋ 写笔记</button>
      </div>
    );

  return (
    <div className="mnote-edit">
      <RichToolbar ta={ta} value={draft} onChange={setDraft} ownerId={m.id} />
      <textarea ref={ta} className="mnote-ta" rows={8} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={'关键步骤、方法、易错点…\n选中文字点「高亮」；「插入图片」可以先裁剪、擦掉多余的地方。'} aria-label="笔记内容" />
      {draft.trim() && (
        <div className="mnote-preview">
          <div className="muted small">预览</div>
          <NoteView markdown={draft} />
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
