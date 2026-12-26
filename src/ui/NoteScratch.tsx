import { useRef, useState } from 'react';
import { db } from '../lib/db';
import { explainError } from '../lib/llm';
import { putImage, useImageURL, useLive } from '../lib/mistakes';
import { detachAndRemoveImage } from '../lib/originals';
import ScratchBoard, { type ScratchBoardHandle } from './ScratchBoard';

function SavedScratch({ id, deleting, remove }: { id: string; deleting: boolean; remove: () => void }) {
  const url = useImageURL(id);
  return <details>
    <summary>查看这张草稿</summary>
    {url ? <img className="note-scratch-image" src={url} alt="已保存的复习草稿" /> : <span>图片暂不可用</span>}
    <button type="button" className="small ghost" disabled={deleting} onClick={remove}>删除这张草稿</button>
  </details>;
}

export default function NoteScratch({ id }: { id: string }) {
  const saved = useLive(async () => (await db.notes.get(id))?.scratchImages ?? [], [id]) ?? [];
  const [open, setOpen] = useState(false);
  const [ink, setInk] = useState(false);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  const board = useRef<ScratchBoardHandle>(null);

  async function save() {
    if (busy) return;
    setBusy(true);
    setStatus('');
    try {
      const blob = await board.current?.exportImage();
      if (!blob) return;
      await db.transaction('rw', db.notes, db.images, async () => {
        const note = await db.notes.get(id);
        if (!note) throw Error('这篇笔记已不存在');
        const image = await putImage(id, blob);
        await db.notes.update(id, { scratchImages: [...(note.scratchImages ?? []), image] });
      });
      setOpen(false);
      setInk(false);
      setStatus('草稿已保存到这篇笔记');
    } catch (error) {
      setStatus(explainError(error));
    } finally {
      setBusy(false);
    }
  }

  return <section className="no-print note-scratch">
    <button type="button" className="small" aria-expanded={open} disabled={busy} onClick={() => {
      setOpen(!open);
      setInk(false);
      setStatus('');
    }}>{open ? '关闭草稿纸（不保存）' : '打开空白草稿纸'}</button>
    {open && <>
      <ScratchBoard ref={board} pencilFirst onInk={setInk} />
      <button type="button" className="primary small" disabled={!ink || busy} onClick={save}>保存草稿到笔记</button>
    </>}
    {!!saved.length && <div className="row wrap" aria-label="这篇笔记的草稿">
      {saved.map(image => <SavedScratch key={image} id={image} deleting={busy} remove={async () => {
        if (busy || !window.confirm('删除这张复习草稿？')) return;
        setBusy(true);
        setStatus('');
        try {
          await detachAndRemoveImage(image, [{ id: image, record: id, kind: 'note' }], undefined, true);
          setStatus('这张草稿已从笔记移除');
        } catch (error) {
          setStatus(explainError(error));
        } finally {
          setBusy(false);
        }
      }} />)}
    </div>}
    {status && <p className="small" role="status">{status}</p>}
  </section>;
}
