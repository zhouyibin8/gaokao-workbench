import { noteImageIds } from '../lib/noteImages';
import { getNoteVariants } from '../lib/noteVariants';
import { useState } from 'react';
import { db } from '../lib/db';
import { isParentDevice } from '../lib/device';
import { exportBackup, LAST_BACKUP_KEY } from '../lib/backup';
import { formatBytes } from '../lib/image';
import { useImageURL, useLive } from '../lib/mistakes';
import { candidates, release, removeVariantWorkImage, variantWorkImages, workImagesWithOtherReferences } from '../lib/originals';
import Storage from '../ui/Storage';

const categories = ['全部', '错题原截图', '错题配图或作答', '变式作答', '变式配图', 'Notes', '其他'] as const;
type Category = typeof categories[number];
type Link = { category: Category; title: string; href: string };
const pageSize = 18;

function Preview({ id, label }: { id: string; label: string }) {
  const url = useImageURL(id);
  return url ? <a href={url} target="_blank" rel="noreferrer" aria-label={'查看大图：' + label}>
    <img src={url} loading="lazy" alt={label} style={{ width: '100%', height: 112, objectFit: 'contain' }} />
  </a> : null;
}

export default function ImageManagementPage() {
  const [kind, setKind] = useState<Category>('全部');
  const [cleanable, setCleanable] = useState(false);
  const [page, setPage] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const requested = new URLSearchParams(location.hash.split('?')[1] || '').get('image');
  const index = useLive(async () => {
    const [keys, mistakes, notes, works, safe, combinations] = await Promise.all([
      db.images.toCollection().primaryKeys(), db.mistakes.toArray(), db.notes.toArray(), variantWorkImages(), candidates(), getNoteVariants(),
    ]);
    const links = new Map<string, Link>();
    const map = (ids: (string | undefined)[], link: Link) => ids.forEach(id => { if (id && !links.has(id)) links.set(id, link); });
    for (const m of mistakes) {
      const href = '#/m/' + m.id;
      const title = m.subject + ' · ' + m.stem.markdown.slice(0, 42);
      map([...m.images.figures, m.images.mine, m.images.key, m.images.stem], { category: '错题配图或作答', title, href });
      map([...m.images.photos, ...(m.images.originals || [])], { category: '错题原截图', title, href });
      for (const v of m.variants) map(v.figures || [], { category: '变式配图', title: v.stem.slice(0, 48), href: '#/variants' });
    }
    for (const v of combinations) map(v.figures || [], { category: '变式配图', title: v.stem.slice(0, 48), href: '#/variants' });
    for (const n of notes) map([...(n.images || []), ...noteImageIds(n.markdown)], { category: 'Notes', title: n.title, href: '#/note/' + n.id });
    for (const work of works) map([work.id], { category: '变式作答', title: work.title.slice(0, 48), href: '#/variants' });
    const referenced = new Set(await workImagesWithOtherReferences(works));
    const allowed = new Map(works.filter(row => row.ready && !referenced.has(row.id)).map(row => [row.id, row.owner]));
    return { keys, links, safe, allowed };
  }, []);
  const matching = (index?.keys || []).filter(id =>
    (kind === '全部' || (index?.links.get(id)?.category || '其他') === kind) &&
    (!cleanable || index?.allowed.has(id) || index?.safe.some(row => row.id === id)));
  const requestedIndex = requested ? matching.indexOf(requested) : -1;
  if (requestedIndex > 0) matching.unshift(matching.splice(requestedIndex, 1)[0]);
  const current = Math.min(page, Math.max(0, Math.ceil(matching.length / pageSize) - 1));
  const pageIds = matching.slice(current * pageSize, (current + 1) * pageSize);
  const images = useLive(() => db.images.bulkGet(pageIds), [pageIds.join(':')]);
  async function backup() {
    try {
      const { blob, name } = await exportBackup();
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = name;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      setMessage('备份已导出，请确认文件保存成功。');
      return true;
    } catch {
      setMessage('备份失败，图片未删除。');
      return false;
    }
  }
  async function remove(id: string, createdAt: number) {
    if (busy) return;
    setBusy(true);
    try {
      const saved = Number((await db.kv.get(LAST_BACKUP_KEY))?.value || 0);
      if ((!saved || saved < createdAt) && (!confirm('先导出完整备份？') || !await backup())) return;
      const candidate = index?.safe.find(row => row.id === id);
      if (!confirm(candidate ? '请确认备份已经保存。删除这张原截图，保留文字与其他图片？'
        : '请确认备份已经保存。删除这张变式作答照片，保留交卷结果、答案与追问？')) return;
      if (candidate) await release([candidate]);
      else await removeVariantWorkImage(id);
      setMessage('已删除所选图片。');
    } catch (error) { setMessage(error instanceof Error ? error.message : '图片未删除。'); }
    finally { setBusy(false); }
  }

  if (isParentDevice()) return <p className="muted">请在学生设备打开图片管理。</p>;
  return <div className="page">
    <h1>图片管理 <span className="small muted">{index?.keys.length ?? '…'} 张本机图片</span></h1>
    <div className="row wrap">
      <label>类型 <select value={kind} onChange={e => { setKind(e.target.value as Category); setPage(0); }}>
        {categories.map(category => <option key={category}>{category}</option>)}
      </select></label>
      <label><input type="checkbox" checked={cleanable} onChange={e => { setCleanable(e.target.checked); setPage(0); }} /> 只看可清理</label>
    </div>
    <Storage backup={backup} />
    <p className="small muted">点缩略图查看大图。仍供题面、笔记或其他记录使用的图片会保留。清理后可同步给家长，私库文件另行预览清理。</p>
    {message && <p role="status">{message}</p>}
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
      {(images || []).flatMap(row => {
        if (!row || !pageIds.includes(row.id)) return [];
        const link = index?.links.get(row.id);
        const safe = index?.safe.some(item => item.id === row.id);
        const work = index?.allowed.get(row.id) === row.mistakeId;
        return [<article className="card small" key={row.id}>
          <Preview id={row.id} label={link?.title || '本机图片'} />
          <div>{link?.category || '其他'} · {formatBytes(row.blob.size)}</div>
          {link && <a href={link.href}>{link.title}</a>}
          {(safe || work)
            ? <div><button disabled={busy} onClick={() => remove(row.id, row.createdAt)}>{safe ? '删除原截图' : '删除作答照片'}</button></div>
            : <p className="muted">保留 · 仍有引用或无法核实</p>}
        </article>];
      })}
    </div>
    {index && !matching.length && <p className="muted">没有符合条件的本机图片。</p>}
    {matching.length > pageSize && <div className="row wrap">
      <button disabled={current === 0} onClick={() => setPage(current - 1)}>上一页</button>
      <span>第 {current + 1} / {Math.ceil(matching.length / pageSize)} 页</span>
      <button disabled={(current + 1) * pageSize >= matching.length} onClick={() => setPage(current + 1)}>下一页</button>
    </div>}
  </div>;
}
