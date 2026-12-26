import { useEffect, useRef, useState, type ReactNode } from 'react';
import { db } from '../lib/db';
import { isParentDevice } from '../lib/device';
import { useLive } from '../lib/mistakes';
import { noteInkLayout, type DraftStroke } from '../lib/noteInk';
import DraftPaper from './DraftPaper';

export default function NoteInk({ id, markdown, children }: { id: string; markdown: string; children: ReactNode }) {
  const anchor = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const saved = useLive(async () => (await db.notes.get(id))?.annotations, [id]);
  const layout = noteInkLayout(markdown, size.width, size.height);
  useEffect(() => {
    const element = anchor.current;
    if (!element) return;
    const measure = () => {
      const { width, height } = element.getBoundingClientRect();
      setSize(current => current.width === Math.round(width) && current.height === Math.round(height)
        ? current : { width: Math.round(width), height: Math.round(height) });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    measure();
    return () => observer.disconnect();
  }, []);
  async function save(strokes: DraftStroke[], deleteAll = false) {
    await db.transaction('rw', db.notes, async () => {
      const note = await db.notes.get(id);
      if (!note) throw Error('找不到这篇笔记。');
      const annotations = deleteAll ? {} : { ...note.annotations };
      if (strokes.length) annotations[layout] = strokes;
      else delete annotations[layout];
      await db.notes.update(id, { annotations });
    });
  }
  const otherLayout = !!saved && !saved[layout]?.length && Object.values(saved).some(layer => layer.length);
  return <>
    {!isParentDevice() && size.width > 0 && <DraftPaper route={id + ':' + layout} scope={{
      anchor, saved: saved?.[layout], otherLayout, onSave: save,
    }} />}
    <div ref={anchor} className="note-ink-original">{children}</div>
  </>;
}
