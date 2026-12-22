/**
 * 笔记编辑工具栏（错题笔记、Notes 共用）：高亮、加粗、步骤、公式、插入图片（先裁剪擦除）、
 * 上传文件（图片或 PDF，PDF 每页转成一张图）、手写（默认保留笔迹当图片；也可以转成文字）。
 * 图片都存本机 images 表（mistakeId = ownerId），Markdown 里写 ![](img:id)。
 */
import { useEffect, useRef, useState, type RefObject } from 'react';
import { transcribeHandwriting } from '../lib/ai';
import { compressImage } from '../lib/image';
import { explainError } from '../lib/llm';
import { putImage } from '../lib/mistakes';
import HandwritePad from './HandwritePad';
import ImageEditor from './ImageEditor';
import { ShotCropper } from './NoteStudy';

/** 剪贴板 / 拖进来的图片和 PDF */
function filesOf(dt: DataTransfer | null): File[] {
  return dt ? [...dt.files].filter((f) => f.type.startsWith('image/') || f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) : [];
}

const PDF_MAX_PAGES = 20;

/**
 * only="images"：只有「＋ 加截图」一个按钮（Note 阅读模式用，图片接在最后）；pasteAnywhere：页面上任何地方粘贴图片都插进来。
 * 编辑框里粘贴、拖进图片也能直接插。
 */
export default function RichToolbar({ ta, value, onChange, ownerId, only, pasteAnywhere }: { ta: RefObject<HTMLTextAreaElement>; value: string; onChange: (v: string) => void; ownerId: string; only?: 'images'; pasteAnywhere?: boolean }) {
  const [queue, setQueue] = useState<Blob[]>([]);
  const [shots, setShots] = useState<Blob[]>([]);
  const [pad, setPad] = useState<'' | 'ink' | 'text'>('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');

  /** 把选中的文字用 left/right 包起来；没选中时插入占位。光标放到标记后面，接着写不会写进去 */
  const wrap = (left: string, right: string, hint: string) => {
    const el = ta.current;
    if (!el) return;
    const [a, b] = [el.selectionStart, el.selectionEnd];
    const sel = value.slice(a, b) || hint;
    onChange(value.slice(0, a) + left + sel + right + value.slice(b));
    requestAnimationFrame(() => {
      el.focus();
      const end = a + left.length + sel.length + right.length;
      el.setSelectionRange(end, end);
    });
  };
  /** 在光标处另起一行插入 */
  const insert = (s: string, cur = value) => {
    // 没点进编辑框时（光标默认在开头）接在最后，不会插到标题前面
    const el = ta.current;
    const i = el && (document.activeElement === el || el.selectionEnd > 0) ? Math.min(el.selectionEnd, cur.length) : cur.length;
    const before = cur.slice(0, i);
    const pre = before && !before.endsWith('\n') ? '\n' : '';
    const next = before + pre + s + '\n' + cur.slice(i);
    onChange(next);
    return next;
  };
  const saveImages = async (blobs: Blob[], label = '图') => {
    let cur = value;
    for (const b of blobs) {
      const id = await putImage(ownerId, await compressImage(b, 1600));
      cur = insert(`![${label}](img:${id})`, cur);
    }
  };
  const run = async (msg: string, fn: () => Promise<void>) => {
    setBusy(msg);
    setErr('');
    try {
      await fn();
    } catch (e) {
      setErr(explainError(e));
    } finally {
      setBusy('');
    }
  };
  const onFiles = (files: File[]) =>
    run('读取文件…', async () => {
      const imgs: Blob[] = [];
      for (const f of files) {
        if (f.type === 'application/pdf' || /\.pdf$/i.test(f.name)) {
          const { openPdf, renderPageJpeg } = await import('../lib/pdf');
          const doc = await openPdf(await f.arrayBuffer());
          const n = Math.min(doc.numPages, PDF_MAX_PAGES);
          const pages: Blob[] = [];
          for (let p = 1; p <= n; p++) {
            setBusy(`PDF 第 ${p}/${n} 页…`);
            pages.push(await renderPageJpeg(doc, p, 1600));
          }
          await saveImages(pages, f.name.replace(/\.pdf$/i, ''));
          if (doc.numPages > n) setErr(`PDF 只插入了前 ${n} 页`);
        } else if (f.type.startsWith('image/')) imgs.push(f);
      }
      if (imgs.length) setShots(imgs); // 先裁：几张截图用同一个框
    });
  // 粘贴、拖进来的图片：编辑框里，或者（阅读模式）页面上任何不是输入框的地方
  const filesRef = useRef(onFiles);
  filesRef.current = onFiles;
  useEffect(() => {
    const el = ta.current;
    const take = (e: ClipboardEvent | DragEvent, dt: DataTransfer | null) => {
      const fs = filesOf(dt);
      if (!fs.length) return;
      e.preventDefault();
      e.stopPropagation();
      void filesRef.current(fs);
    };
    const paste = (e: ClipboardEvent) => take(e, e.clipboardData);
    const drop = (e: DragEvent) => take(e, e.dataTransfer);
    const over = (e: DragEvent) => {
      if (e.dataTransfer && [...e.dataTransfer.types].includes('Files')) e.preventDefault();
    };
    const pasteDoc = (e: ClipboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (t?.closest?.('input, textarea, [contenteditable]')) return;
      paste(e);
    };
    el?.addEventListener('paste', paste);
    el?.addEventListener('drop', drop);
    el?.addEventListener('dragover', over);
    if (pasteAnywhere) document.addEventListener('paste', pasteDoc);
    return () => {
      el?.removeEventListener('paste', paste);
      el?.removeEventListener('drop', drop);
      el?.removeEventListener('dragover', over);
      document.removeEventListener('paste', pasteDoc);
    };
  }, [ta, pasteAnywhere]);
  const onPad = (png: Blob) => {
    const mode = pad;
    setPad('');
    if (mode === 'ink') run('保存手写…', () => saveImages([png], '手写'));
    else
      run('识别手写…', async () => {
        insert(await transcribeHandwriting(png));
      });
  };

  const dialogs = (
    <>
      {err && <p className="small warn-text">{err}</p>}
      {shots.length > 0 && (
        <ShotCropper
          files={shots}
          onCancel={() => setShots([])}
          onEdit={(b) => (setShots([]), setQueue([b]))}
          onDone={(bs) => {
            setShots([]);
            run('保存图片…', () => saveImages(bs, bs.length > 1 ? '截图' : '图'));
          }}
        />
      )}
    </>
  );
  if (only === 'images')
    return (
      <>
        <label className="btn small">
          ＋ 加截图
          <input
            type="file"
            accept="image/*,application/pdf,.pdf"
            multiple
            hidden
            aria-label="加截图"
            onChange={(e) => {
              const fs = [...(e.target.files || [])];
              e.target.value = '';
              if (fs.length) onFiles(fs);
            }}
          />
        </label>
        {busy && <span className="small muted">{busy}</span>}
        {dialogs}
        {queue[0] && <ImageEditor src={queue[0]} title="插入的图片" onCancel={() => setQueue((q) => q.slice(1))} onDone={(b) => (setQueue((q) => q.slice(1)), run('保存图片…', () => saveImages([b])))} />}
      </>
    );

  return (
    <>
      <div className="row wrap toolbar">
        <button type="button" className="small" onClick={() => wrap('==', '==', '要高亮的字')} title="选中文字后点">
          <mark>高亮</mark>
        </button>
        <button type="button" className="small" onClick={() => wrap('**', '**', '加粗的字')}>
          <b>加粗</b>
        </button>
        <button type="button" className="small" onClick={() => insert('1. 第一步：\n2. 第二步：\n3. 第三步：')}>
          步骤列表
        </button>
        <button type="button" className="small" onClick={() => wrap('$', '$', 'F=ma')} title="LaTeX 公式">
          公式
        </button>
        <label className="btn small">
          插入图片
          <input
            type="file"
            accept="image/*"
            multiple
            hidden
            aria-label="插入图片"
            onChange={(e) => {
              const fs = [...(e.target.files || [])];
              e.target.value = '';
              if (fs.length) onFiles(fs);
            }}
          />
        </label>
        <label className="btn small">
          上传文件
          <input
            type="file"
            accept="image/*,application/pdf,.pdf"
            multiple
            hidden
            aria-label="上传文件"
            onChange={(e) => {
              const fs = [...(e.target.files || [])];
              e.target.value = '';
              if (fs.length) onFiles(fs);
            }}
          />
        </label>
        <button type="button" className="small" onClick={() => setPad('ink')} title="笔迹原样保存成图片，不识别">
          ✍️ 手写
        </button>
        <button type="button" className="small" onClick={() => setPad('text')} title="写完由 AI 识别成文字（要联网）">
          ✍️ 手写转文字
        </button>
        {busy && <span className="small muted">{busy}</span>}
      </div>
      {dialogs}
      {queue[0] && (
        <ImageEditor
          src={queue[0]}
          title="插入的图片"
          onCancel={() => setQueue((q) => q.slice(1))}
          onDone={(b) => {
            setQueue((q) => q.slice(1));
            run('保存图片…', () => saveImages([b]));
          }}
        />
      )}
      {pad && <HandwritePad title={pad === 'ink' ? '手写（保留笔迹）' : '手写（写完识别成文字）'} doneLabel={pad === 'ink' ? '插入笔迹' : '识别成文字'} onDone={onPad} onCancel={() => setPad('')} />}
    </>
  );
}
