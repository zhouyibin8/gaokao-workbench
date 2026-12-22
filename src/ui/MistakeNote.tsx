/**
 * 错题里的「笔记 / 关键步骤」：自己写，可以 ==高亮==、**加粗**、插入图片（插入前可以裁剪、擦除）、写公式 $...$。
 * 存成 Markdown，图片存本机 images 表；预览和打印用同一套排版。
 */
import { useRef, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import { db } from '../lib/db';
import { compressImage } from '../lib/image';
import { patchMistake, pruneImages, putImage, useImageURL } from '../lib/mistakes';
import type { Mistake } from '../lib/types';
import ImageEditor from './ImageEditor';
import { P, rehypePlugins, remarkPlugins } from './mdConfig';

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
  return url ? <img className="note-img" src={url} alt="笔记图片" /> : <span className="fig-loading" />;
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
  const [edit, setEdit] = useState<Blob | null>(null);
  const [busy, setBusy] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  const text = m.note?.markdown || '';

  /** 把选中的文字用 left/right 包起来；没选中时插入占位 */
  const wrap = (left: string, right: string, hint: string) => {
    const el = ta.current;
    if (!el || draft === null) return;
    const [a, b] = [el.selectionStart, el.selectionEnd];
    const sel = draft.slice(a, b) || hint;
    const next = draft.slice(0, a) + left + sel + right + draft.slice(b);
    setDraft(next);
    requestAnimationFrame(() => {
      el.focus();
      const end = a + left.length + sel.length + right.length; // 光标放到标记后面，接着写不会写进高亮里
      el.setSelectionRange(end, end);
    });
  };
  const insert = (s: string) => {
    const at = ta.current ? ta.current.selectionEnd : null;
    setDraft((cur0) => {
      const cur = cur0 ?? '';
      const i = at ?? cur.length;
      const before = cur.slice(0, i);
      const pre = before && !before.endsWith('\n') ? '\n' : '';
      return before + pre + s + '\n' + cur.slice(i);
    });
  };
  const addImage = async (b: Blob) => {
    setEdit(null);
    setBusy(true);
    try {
      const id = await putImage(m.id, await compressImage(b, 1600));
      insert(`![图](img:${id})`);
    } finally {
      setBusy(false);
    }
  };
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
      <div className="row wrap toolbar">
        <button className="small" onClick={() => wrap('==', '==', '要高亮的字')} title="选中文字后点">
          <mark>高亮</mark>
        </button>
        <button className="small" onClick={() => wrap('**', '**', '加粗的字')}>
          <b>加粗</b>
        </button>
        <button className="small" onClick={() => insert('1. 第一步：\n2. 第二步：\n3. 第三步：')}>
          步骤列表
        </button>
        <button className="small" onClick={() => wrap('$', '$', 'F=ma')} title="LaTeX 公式">
          公式
        </button>
        <label className="btn small">
          {busy ? '保存图片中…' : '插入图片'}
          <input
            type="file"
            accept="image/*"
            hidden
            aria-label="插入图片"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) setEdit(f);
            }}
          />
        </label>
      </div>
      <textarea ref={ta} className="mnote-ta" rows={8} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={'关键步骤、方法、易错点…\n选中文字点「高亮」；「插入图片」可以先裁剪、擦掉多余的地方。'} aria-label="笔记内容" />
      {draft.trim() && (
        <div className="mnote-preview">
          <div className="muted small">预览</div>
          <NoteView markdown={draft} />
        </div>
      )}
      <div className="row">
        <button className="primary" onClick={save} disabled={busy}>
          保存笔记
        </button>
        <button className="ghost" onClick={cancel}>
          取消
        </button>
      </div>
      {edit && <ImageEditor src={edit} title="插入笔记的图片" onCancel={() => setEdit(null)} onDone={addImage} />}
    </div>
  );
}
