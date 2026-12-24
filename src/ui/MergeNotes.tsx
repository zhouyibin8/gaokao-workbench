import { useState } from 'react';
import { mergeNotes, mergedBody } from '../lib/mergeNotes';
import type { KbEntry } from '../lib/kb';
import { NoteView } from './MistakeNote';
export default function MergeNotes({ items, close, created }: { items: KbEntry[]; close: () => void; created: (id: string) => void }) {
  const [title, setTitle] = useState(items[0].note.title + ' · 汇编');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <div className="sheet-backdrop">
      <section className="sheet" role="dialog" aria-label="预览合并正文" style={{ maxHeight: '85dvh', overflow: 'auto' }}>
        <h2>合并正文 · {items.length} 篇</h2>
        <p>另存为一篇可编辑的笔记，复制正文图片，原篇移入「合并归档」，可单独恢复。错题与复习进度不变。新篇未修改或加入复习前可撤回。</p>
        <input aria-label="合并篇标题" style={{ width: '100%' }} value={title} onChange={(e) => setTitle(e.target.value)} />
        <NoteView markdown={mergedBody(items)} />
        {error && <p role="alert">{error}</p>}
        <div className="row">
          <button disabled={busy} onClick={close}>
            取消
          </button>
          <button
            className="primary"
            disabled={busy || !title.trim()}
            onClick={async () => {
              setBusy(true);
              try {
                created((await mergeNotes(items, title)).id);
              } catch (e) {
                setError(String(e));
                setBusy(false);
              }
            }}
          >
            确认合并为新篇
          </button>
        </div>
      </section>
    </div>
  );
}
