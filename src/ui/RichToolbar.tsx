/**
 * 笔记编辑工具栏（错题笔记、Notes 共用）：高亮、加粗、步骤、公式、插入图片（先裁剪擦除）、
 * 上传文件（图片或 PDF，PDF 每页转成一张图）、手写（默认保留笔迹当图片；也可以转成文字）。
 * 图片都存本机 images 表（mistakeId = ownerId），Markdown 里写 ![](img:id)。
 */
import { useState, type RefObject } from 'react';
import { transcribeHandwriting } from '../lib/ai';
import { compressImage } from '../lib/image';
import { explainError } from '../lib/llm';
import { putImage } from '../lib/mistakes';
import HandwritePad from './HandwritePad';
import ImageEditor from './ImageEditor';

const PDF_MAX_PAGES = 20;

export default function RichToolbar({ ta, value, onChange, ownerId }: { ta: RefObject<HTMLTextAreaElement>; value: string; onChange: (v: string) => void; ownerId: string }) {
  const [queue, setQueue] = useState<Blob[]>([]);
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
    const i = ta.current ? Math.min(ta.current.selectionEnd, cur.length) : cur.length;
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
      if (imgs.length === 1) setQueue(imgs); // 一张图：先裁剪擦除
      else if (imgs.length) await saveImages(imgs);
    });
  const onPad = (png: Blob) => {
    const mode = pad;
    setPad('');
    if (mode === 'ink') run('保存手写…', () => saveImages([png], '手写'));
    else
      run('识别手写…', async () => {
        insert(await transcribeHandwriting(png));
      });
  };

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
      {err && <p className="small warn-text">{err}</p>}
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
