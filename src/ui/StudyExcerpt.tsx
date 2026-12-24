import { useEffect, useRef, useState, type ReactNode } from 'react';
import { db } from '../lib/db';
import { clipBlock, saveClip } from '../lib/clip';
import { ensureMistakeNote } from '../lib/kb';
import type { Mistake, NoteSubject } from '../lib/types';

export default function StudyExcerpt({ children, mistake, subject, onSave }: {
  children: ReactNode;
  mistake?: Mistake;
  subject?: NoteSubject;
  onSave?: (text: string, onlyNotes: boolean) => Promise<unknown>;
}) {
  const region = useRef<HTMLDivElement>(null);
  const saving = useRef(false);
  const [selection, setSelection] = useState<{ text: string; bottom: number; left: number }>();
  const [status, setStatus] = useState('');
  useEffect(() => {
    function read() {
      const selected = window.getSelection();
      if (!selected?.rangeCount || selected.isCollapsed || !region.current ||
        !region.current.contains(selected.anchorNode) || !region.current.contains(selected.focusNode)) {
        setSelection(undefined);
        return;
      }
      const range = selected.getRangeAt(0);
      const fragment = range.cloneContents();
      for (const formula of fragment.querySelectorAll('.katex')) {
        const tex = formula.querySelector('annotation')?.textContent;
        if (tex) formula.replaceWith('$' + tex + '$');
      }
      const text = fragment.textContent?.trim();
      const box = range.getBoundingClientRect();
      setSelection(text ? { text, bottom: box.bottom + 5, left: Math.max(6, Math.min(box.left, innerWidth - 230)) } : undefined);
      setStatus('');
    }
    document.addEventListener('selectionchange', read);
    window.addEventListener('scroll', read, true);
    return () => {
      document.removeEventListener('selectionchange', read);
      window.removeEventListener('scroll', read, true);
    };
  }, []);
  async function append(onlyNotes: boolean) {
    if (!selection || saving.current) return;
    saving.current = true;
    const { text } = selection;
    try {
      if (onSave) await onSave(text, onlyNotes);
      else await db.transaction('rw', db.notes, db.images, async () => {
        const category = '解析摘录';
        const id = 'excerpt-' + mistake?.id;
        if (!mistake) throw Error('缺少题目');
        const note = mistake && !onlyNotes ? await ensureMistakeNote(mistake) :
          await db.notes.get(id) || {
            id, subject: subject || mistake.subject, title: mistake.stem.markdown.slice(0, 38) || '解析摘录',
            category, markdown: '', status: '已修改' as const, createdAt: Date.now(), updatedAt: Date.now(),
          };
        if (!await db.notes.get(note.id)) await db.notes.add(note);
        if (!note.markdown.includes(clipBlock(text, {}))) await saveClip(note.id, text, {});
      });
      window.getSelection()?.removeAllRanges();
      setSelection(undefined);
      setStatus('已加入笔记');
    } catch {
      setStatus('摘录未保存，请重试');
    } finally { saving.current = false; }
  }
  return <div ref={region}>
    {children}
    {selection && <div className="no-print row" style={{
      position: 'fixed', zIndex: 60, top: Math.min(selection.bottom, innerHeight - 48),
      left: selection.left, padding: 4, borderRadius: 8, background: 'var(--paper, white)',
      boxShadow: '0 2px 8px #0003',
    }}>
      <button onPointerDown={e => e.preventDefault()} onClick={() => append(false)}>加入笔记</button>
      {mistake && <button onPointerDown={e => e.preventDefault()} onClick={() => append(true)}>仅 Notes</button>}
    </div>}
    {status && <small role="status">{status}</small>}
  </div>;
}
