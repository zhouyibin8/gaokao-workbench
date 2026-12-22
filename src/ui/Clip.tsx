/**
 * 随手摘录的界面（全站一份，挂在 App 上）：
 *  - 底部抽屉「存入 Note」：不跳页；自动猜放进哪篇，或者「随手摘」/ 当场新建；可以原样存，也可以让 AI 压成一句话 / 几条要点（按自己的要求）。
 *  - 划选文字后底部出「📝 摘进 Note」（贴在屏幕底部，不和 iPad 自带的「拷贝」黑条打架）。
 *  - 「📋 贴进 Note」读剪贴板（Pencil 左下角截屏 → 拷贝并删除 → 点一下）；从别的 App 拖进来的图、文字也接。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { condenseClip } from '../lib/ai';
import { db } from '../lib/db';
import { compressImage } from '../lib/image';
import { explainError } from '../lib/llm';
import { useLive } from '../lib/mistakes';
import { createNote, inboxNote, INBOX_CAT, onClip, openClip, rankNotes, saveClip, type Clip } from '../lib/clip';
import { displayPath } from '../lib/curriculum/knowledge';
import { NOTE_CATEGORIES } from '../prompts/notes';
import type { ClipMode } from '../prompts/clip';
import type { NoteSubject } from '../lib/types';
import { NoteView } from './MistakeNote';
import ImageEditor from './ImageEditor';

const SUBJECTS: NoteSubject[] = ['数学', '物理', '化学', '生物', '英语', '语文'];
const SUBJ_KEY = 'clipSubject';

// ---------------- 选区 → Markdown（KaTeX 公式还原成 $...$） ----------------
export function selectionMarkdown(range: Range): string {
  const div = document.createElement('div');
  div.appendChild(range.cloneContents());
  div.querySelectorAll('.katex').forEach((k) => {
    const tex = k.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
    const disp = !!k.closest('.katex-display');
    k.replaceWith(document.createTextNode(tex ? (disp ? `$$${tex}$$` : `$${tex}$`) : k.textContent || ''));
  });
  div.querySelectorAll('.katex-display').forEach((k) => k.replaceWith(document.createTextNode(k.textContent || '')));
  div.querySelectorAll('button, .ann-no, .no-clip').forEach((b) => b.remove());
  div.querySelectorAll('p, div, li, h1, h2, h3, h4, tr, br, blockquote').forEach((b) => b.append(document.createTextNode('\n')));
  return (div.textContent || '').replace(/\u200B/g, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

function editable(n: Node | null): boolean {
  const el = n && (n.nodeType === 1 ? (n as Element) : n.parentElement);
  return !!el?.closest('input, textarea, [contenteditable="true"], [contenteditable=""], [data-noclip]');
}

async function shrink(b: Blob): Promise<Blob> {
  try {
    return await compressImage(b, 1400, 0.85);
  } catch {
    return b;
  }
}

/** 读剪贴板（必须在点按里调用）；读不到返回 null */
async function readClipboard(): Promise<{ images: Blob[]; text: string } | null> {
  try {
    const items = await navigator.clipboard.read();
    const images: Blob[] = [];
    let text = '';
    for (const it of items) {
      const im = it.types.find((t) => t.startsWith('image/'));
      if (im) images.push(await shrink(await it.getType(im)));
      else if (it.types.includes('text/plain')) text += await (await it.getType('text/plain')).text();
    }
    if (images.length || text.trim()) return { images, text };
  } catch {
    /* 有的浏览器只给 readText */
  }
  try {
    const text = await navigator.clipboard.readText();
    if (text.trim()) return { images: [], text };
  } catch {
    /* 没权限 */
  }
  return null;
}

/** 侧栏里的「📋 贴进 Note」 */
export function PasteToNote({ compact }: { compact?: boolean }) {
  return (
    <button
      className={compact ? 'side-show paste-mini no-print' : 'nav paste-note no-print'}
      title="把剪贴板里的截图或文字存进 Note（Pencil 从左下角滑出截屏 → 拷贝并删除 → 点这里）"
      aria-label="贴进 Note"
      onClick={async () => {
        const got = await readClipboard();
        openClip(got ? { markdown: got.text.trim(), images: got.images, title: undefined } : { markdown: '', pasteBox: true } as Clip);
      }}
    >
      {compact ? '📋' : '📋 贴进 Note'}
    </button>
  );
}

/** 卡片右上角的 📌 */
export function ClipBtn({ make, label = '存进 Note' }: { make: () => Clip | null; label?: string }) {
  return (
    <button
      type="button"
      className="ghost small clip-btn no-print"
      title={label}
      aria-label={label}
      onClick={(e) => {
        e.stopPropagation();
        const c = make();
        if (c) openClip(c);
      }}
    >
      📌
    </button>
  );
}

/** 「✂️ 截一块进 Note」：在原图上框一块（也可以擦掉不要的），存进 Note */
export function CutToNote({ imageId, blob, base, onClose }: { imageId?: string; blob?: Blob; base: Omit<Clip, 'markdown'>; onClose: () => void }) {
  const stored = useLive(async () => (imageId ? (await db.images.get(imageId))?.blob ?? null : null), [imageId]);
  const src = blob || stored;
  if (!src) return null;
  return (
    <ImageEditor
      src={src}
      title="截一块进 Note：框出要的部分"
      startCrop
      onCancel={onClose}
      onDone={async (b) => {
        onClose();
        openClip({ ...base, markdown: '', images: [await shrink(b)] });
      }}
    />
  );
}

/** 「✂️ 截一块」按钮 + 编辑器 */
export function CutButton({ imageId, blob, base, label = '✂️ 截一块进 Note' }: { imageId?: string; blob?: Blob | null; base: Omit<Clip, 'markdown'>; label?: string }) {
  const [on, setOn] = useState(false);
  return (
    <>
      <button type="button" className="ghost small no-print" disabled={!imageId && !blob} onClick={() => setOn(true)}>
        {label}
      </button>
      {on && <CutToNote imageId={imageId} blob={blob || undefined} base={base} onClose={() => setOn(false)} />}
    </>
  );
}

type Target = { kind: 'note'; id: string } | { kind: 'inbox' } | { kind: 'new' };

function Drawer({ clip: c0, onClose, onSaved }: { clip: Clip & { pasteBox?: boolean }; onClose: () => void; onSaved: (msg: string, noteId: string) => void }) {
  const [clip, setClip] = useState(c0);
  const [subject, setSubject] = useState<NoteSubject>(clip.subject || (localStorage.getItem(SUBJ_KEY) as NoteSubject) || '数学');
  const hasImg = !!(clip.images?.length || clip.imageIds?.length);
  const hasText = !!clip.markdown.trim();
  // 有字的（错题笔记有字又有图）也能精简；只有图的才「转文字」
  const modes: ClipMode[] = hasText ? (hasImg ? ['原样', '一句话', '知识点', '转文字'] : ['原样', '一句话', '知识点']) : ['原样', '转文字'];
  const [mode, setMode] = useState<ClipMode>('原样');
  const [keepImg, setKeepImg] = useState(true);
  const [req, setReq] = useState('');
  const [out, setOut] = useState('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const notes = useLive(() => db.notes.where('subject').equals(subject).toArray(), [subject]);
  const ranked = useMemo(() => rankNotes(notes || [], { ...clip, subject }), [notes, clip, subject]);
  const [target, setTarget] = useState<Target | null>(null);
  useEffect(() => setTarget(null), [subject]);
  const tgt: Target = target || (ranked.best ? { kind: 'note', id: ranked.best.id } : { kind: 'inbox' });
  const topic = clip.nodeIds?.[0] ? displayPath(subject, clip.nodeIds[0]).at(-1) || '' : '';
  const [newTitle, setNewTitle] = useState(clip.title || topic);
  const cats = NOTE_CATEGORIES[subject];
  const [newCat, setNewCat] = useState(clip.hint && cats.includes(clip.hint) ? clip.hint : cats[0]);
  useEffect(() => setNewCat(clip.hint && cats.includes(clip.hint) ? clip.hint : cats[0]), [subject]); // eslint-disable-line react-hooks/exhaustive-deps

  const run = async (m: ClipMode, r = req) => {
    setMode(m);
    setErr('');
    if (m === '原样') return setOut('');
    abort.current?.abort();
    abort.current = new AbortController();
    setBusy(m === '转文字' ? '识别中…' : 'AI 精简中…');
    try {
      const image = clip.images?.[0] || (clip.imageIds?.[0] ? (await db.images.get(clip.imageIds[0]))?.blob : undefined);
      setOut(await condenseClip(m, subject, clip.markdown, r, m === '转文字' ? image : undefined, abort.current.signal));
    } catch (e) {
      if ((e as Error).name !== 'AbortError') setErr(explainError(e));
    } finally {
      setBusy('');
    }
  };

  const save = async () => {
    setErr('');
    try {
      localStorage.setItem(SUBJ_KEY, subject);
      const note =
        tgt.kind === 'note'
          ? (await db.notes.get(tgt.id))!
          : tgt.kind === 'inbox'
            ? await inboxNote(subject)
            : await createNote(subject, newTitle.trim() || topic || '新笔记', newCat, clip.nodeIds?.[0]);
      const body = mode === '原样' ? clip.markdown : out;
      const withImg = mode === '原样' || keepImg;
      await saveClip(note.id, body, { title: mode === '原样' ? clip.title : undefined, source: clip.source, images: withImg ? clip.images : undefined, imageIds: withImg ? clip.imageIds : undefined });
      onSaved(`已存进《${note.title}》`, note.id);
    } catch (e) {
      setErr(explainError(e));
    }
  };

  const onPaste = async (e: React.ClipboardEvent) => {
    e.preventDefault();
    const files = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'));
    const images = await Promise.all(files.map(shrink));
    const text = e.clipboardData.getData('text/plain');
    if (images.length || text.trim()) setClip({ ...clip, markdown: text.trim(), images, pasteBox: false });
  };

  const empty = !hasText && !hasImg;
  const chips = ranked.list.slice(0, 4);
  return (
    <div className="clip-drawer no-print" role="dialog" aria-label="存入 Note">
      <div className="row" style={{ justifyContent: 'space-between' }}>
        <b>📝 存入 Note</b>
        <button className="ghost small" onClick={onClose} aria-label="关闭">
          ✕
        </button>
      </div>
      {empty ? (
        <div className="clip-paste" contentEditable suppressContentEditableWarning onPaste={onPaste} aria-label="粘贴区" data-noink>
          没读到剪贴板。长按这里点「粘贴」，或者把图片、文字拖进来。
        </div>
      ) : (
        <div className="clip-preview">
          {mode === '原样' || (mode === '转文字' && keepImg) ? <ClipPreview clip={clip} /> : null}
          {mode !== '原样' && (busy ? <p className="muted small"><span className="spinner" /> {busy}</p> : out && <textarea className="clip-out" value={out} onChange={(e) => setOut(e.target.value)} rows={Math.min(6, out.split('\n').length + 1)} aria-label="精简结果" />)}
          {clip.source && <div className="muted small">📎 {clip.source.label}</div>}
        </div>
      )}
      {!empty && (
        <div className="row wrap">
          <div className="seg small">
            {modes.map((m) => (
              <button key={m} className={mode === m ? 'on' : ''} disabled={!!busy} onClick={() => run(m)}>
                {m === '原样' ? (hasImg ? '存原图' : '原样') : m}
              </button>
            ))}
          </div>
          {mode === '转文字' && (
            <label className="check small">
              <input type="checkbox" checked={keepImg} onChange={(e) => setKeepImg(e.target.checked)} /> 原图也留着
            </label>
          )}
          {!hasImg && (
            <input
              className="clip-req"
              value={req}
              onChange={(e) => setReq(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && run(mode === '原样' ? '一句话' : mode, req)}
              placeholder="我的要求（可选），如：只留公式和适用条件"
              aria-label="我的要求"
            />
          )}
          {req.trim() && !hasImg && (
            <button className="small" disabled={!!busy} onClick={() => run(mode === '原样' ? '知识点' : mode)}>
              按要求生成
            </button>
          )}
        </div>
      )}
      <div className="row wrap clip-targets">
        <select value={subject} onChange={(e) => setSubject(e.target.value as NoteSubject)} aria-label="科目" style={{ width: 'auto' }}>
          {SUBJECTS.map((s) => (
            <option key={s}>{s}</option>
          ))}
        </select>
        {chips.map((n) => (
          <button key={n.id} className={`chip ${tgt.kind === 'note' && tgt.id === n.id ? 'on' : ''}`} onClick={() => setTarget({ kind: 'note', id: n.id })}>
            {n.title}
          </button>
        ))}
        <button className={`chip ${tgt.kind === 'inbox' ? 'on' : ''}`} onClick={() => setTarget({ kind: 'inbox' })}>
          📥 随手摘
        </button>
        <button className={`chip ${tgt.kind === 'new' ? 'on' : ''}`} onClick={() => setTarget({ kind: 'new' })}>
          ＋ 新建
        </button>
      </div>
      {tgt.kind === 'new' && (
        <div className="row wrap">
          <input value={newTitle} onChange={(e) => setNewTitle(e.target.value)} placeholder="新笔记的标题" aria-label="新笔记标题" style={{ flex: 1, minWidth: 200 }} />
          <select value={newCat} onChange={(e) => setNewCat(e.target.value)} aria-label="分类" style={{ width: 'auto' }}>
            {cats.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </select>
        </div>
      )}
      {err && <p className="err">{err}</p>}
      <div className="row">
        <button className="primary" disabled={!notes || empty || !!busy || (mode !== '原样' && !out.trim())} onClick={save}>
          存入
        </button>
        <button className="ghost" onClick={onClose}>
          取消
        </button>
      </div>
    </div>
  );
}

function ClipPreview({ clip }: { clip: Clip }) {
  const urls = useMemo(() => (clip.images || []).map((b) => URL.createObjectURL(b)), [clip.images]);
  useEffect(() => () => urls.forEach((u) => URL.revokeObjectURL(u)), [urls]);
  return (
    <>
      {clip.title && <b>{clip.title}</b>}
      {clip.markdown.trim() && <NoteView markdown={clip.markdown} />}
      {urls.map((u) => (
        <img key={u} src={u} alt="截图" className="clip-img" />
      ))}
      {(clip.imageIds || [])
        .filter((id) => !clip.markdown.includes(`img:${id})`))
        .map((id) => (
          <span key={id} className="muted small">＋ 一张图</span>
        ))}
    </>
  );
}

/** 全站：抽屉 + 划选摘录条 + 拖放 + 提示 */
export default function ClipHost({ go }: { go: (r: string) => void }) {
  const [clip, setClip] = useState<(Clip & { pasteBox?: boolean }) | null>(null);
  const [n, setN] = useState(0);
  const [sel, setSel] = useState<string | null>(null);
  const [toast, setToast] = useState<{ msg: string; id: string } | null>(null);
  useEffect(() => {
    onClip((c) => {
      setClip(c);
      setN((x) => x + 1);
    });
    return () => void onClip(null);
  }, []);

  // 划选文字 → 底部摘录条
  useEffect(() => {
    let t: ReturnType<typeof setTimeout>;
    const on = () => {
      clearTimeout(t);
      t = setTimeout(() => {
        const s = document.getSelection();
        if (!s || s.isCollapsed || !s.rangeCount || editable(s.anchorNode) || editable(s.focusNode)) return setSel(null);
        const el = s.anchorNode && (s.anchorNode.nodeType === 1 ? (s.anchorNode as Element) : s.anchorNode.parentElement);
        if (!el?.closest('.main, .sheet') || el.closest('.clip-drawer, nav.side')) return setSel(null);
        const md = selectionMarkdown(s.getRangeAt(0));
        setSel(md.length >= 2 ? md : null);
      }, 250);
    };
    document.addEventListener('selectionchange', on);
    return () => {
      clearTimeout(t);
      document.removeEventListener('selectionchange', on);
    };
  }, []);

  // 从别的 App 拖进来的图片、文字
  useEffect(() => {
    const wants = (e: DragEvent) => !editable(e.target as Node) && !!e.dataTransfer && [...e.dataTransfer.types].some((t) => t === 'Files' || t === 'text/plain');
    const over = (e: DragEvent) => {
      if (wants(e)) e.preventDefault();
    };
    const drop = async (e: DragEvent) => {
      if (!wants(e) || !e.dataTransfer) return;
      e.preventDefault();
      const files = [...e.dataTransfer.files].filter((f) => f.type.startsWith('image/'));
      const text = e.dataTransfer.getData('text/plain');
      if (!files.length && !text.trim()) return;
      openClip({ markdown: text.trim(), images: await Promise.all(files.map(shrink)) });
    };
    window.addEventListener('dragover', over);
    window.addEventListener('drop', drop);
    return () => {
      window.removeEventListener('dragover', over);
      window.removeEventListener('drop', drop);
    };
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 5000);
    return () => clearTimeout(t);
  }, [toast]);

  return (
    <>
      {sel && !clip && (
        <div className="clip-selbar no-print">
          <span className="small clip-sel-text">“{sel.length > 60 ? sel.slice(0, 60) + '…' : sel}”</span>
          <button
            className="primary small"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              openClip({ markdown: sel });
              document.getSelection()?.removeAllRanges();
              setSel(null);
            }}
          >
            📝 摘进 Note
          </button>
        </div>
      )}
      {clip && (
        <Drawer
          key={n}
          clip={clip}
          onClose={() => setClip(null)}
          onSaved={(msg, id) => {
            setClip(null);
            setToast({ msg, id });
          }}
        />
      )}
      {toast && (
        <div className="clip-toast no-print" role="status">
          {toast.msg}
          <button className="ghost small" onClick={() => (setToast(null), go(`note/${toast.id}`))}>
            去看看
          </button>
        </div>
      )}
    </>
  );
}

export { INBOX_CAT };
