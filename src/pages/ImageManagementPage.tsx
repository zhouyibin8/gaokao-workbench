import BrowseDates, { inBrowseDates, useBrowseDates } from '../ui/BrowseDates';
import type { Detachment } from '../lib/imageLinks';
import { noteImageIds } from '../lib/noteImages';
import { getNoteVariants } from '../lib/noteVariants';
import { useState } from 'react';
import { db } from '../lib/db';
import { isParentDevice } from '../lib/device';
import { exportBackup, LAST_BACKUP_KEY } from '../lib/backup';
import { formatBytes } from '../lib/image';
import { useImageURL, useLive } from '../lib/mistakes';
import { candidates, release, removeVariantWorkImage, variantWorkImages, workImagesWithOtherReferences, inspectImageUsage, detachAndRemoveImage, type ImageUse } from '../lib/originals';
import Storage from '../ui/Storage';

const categories = ['全部', '错题原截图', '错题配图或作答', '变式作答', '变式配图', 'Notes', '作文', '其他'] as const;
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
  const dates = useBrowseDates('images');
  const [kind, setKind] = useState<Category>('全部');
  const [cleanable, setCleanable] = useState(false);
  const [page, setPage] = useState(0);
  const [details, setDetails] = useState<{ id: string; at: number; external: boolean; uses: ImageUse[] }>();
  const [picked, setPicked] = useState<Detachment[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const requested = new URLSearchParams(location.hash.split('?')[1] || '').get('image');
  const index = useLive(async () => {
    const savedDates = new Map<string, number>();
    const [_, mistakes, notes, works, safe, combinations, essays, prompts] = await Promise.all([
      db.images.each(row => { savedDates.set(row.id, row.mistakeId === '_remote' ? 0 : row.createdAt); }), db.mistakes.toArray(), db.notes.toArray(), variantWorkImages(), candidates(), getNoteVariants(), db.essays.toArray(), db.essayPrompts.toArray(),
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
    for (const essay of essays) for (const draft of essay.drafts)
      map(draft.images, { category: '作文', title: (draft.title || '作文') + ' · 第 ' + draft.version + ' 稿', href: '#/essay/' + essay.id + '?draft=' + draft.version });
    for (const prompt of prompts)
      map(prompt.images || [], { category: '作文', title: prompt.title || '作文题目', href: '#/eprompt/' + prompt.id });
    for (const work of works) map([work.id], { category: '变式作答', title: work.title.slice(0, 48), href: '#/variants' });
    const referenced = new Set(await workImagesWithOtherReferences(works));
    const allowed = new Map(works.filter(row => row.ready && !referenced.has(row.id)).map(row => [row.id, row.owner]));
    return { savedDates, links, safe, allowed };
  }, []);
  const onDate = (id: string) => inBrowseDates(index?.savedDates.get(id) || 0, dates);
  const inCategory = (id: string) => kind === '全部' || (index?.links.get(id)?.category || '其他') === kind;
  const matching = [...(index?.savedDates.keys() || [])].filter(id =>
    onDate(id) &&
    inCategory(id) &&
    (!cleanable || index?.allowed.has(id) || index?.safe.some(row => row.id === id)));
  const requestedIndex = requested ? matching.indexOf(requested) : -1;
  if (requestedIndex > 0) matching.unshift(matching.splice(requestedIndex, 1)[0]);
  const current = Math.min(page, Math.max(0, Math.ceil(matching.length / pageSize) - 1));
  const pageIds = matching.slice(current * pageSize, (current + 1) * pageSize);
  const images = useLive(() => db.images.bulkGet(pageIds), [pageIds.join(':')]);
  const loaded = new Map((images || []).flatMap(row => row ? [[row.id, row] as const] : []));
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

  async function inspect(id: string, at: number, owner: string) {
    setBusy(true);
    setPicked([]);
    try {
      setDetails({ id, at, external: owner === '_remote' || owner === '_parent', uses: await inspectImageUsage(id) });
    } catch { setMessage('暂时无法查看图片关联，请重试。'); }
    finally { setBusy(false); }
  }
  async function applyDetails() {
    if (!details || details.external || busy) return;
    setBusy(true);
    try {
      const saved = Number((await db.kv.get(LAST_BACKUP_KEY))?.value || 0);
      if ((!saved || saved < details.at) && (!confirm('先导出完整备份？') || !await backup())) return;
      const message = picked.length
        ? '请确认备份已保存。将解除 ' + picked.length + ' 条所选关联。相关记录可能少一张配图、作答或原稿照片。还有其他引用时会保留图片。继续？'
        : '请确认备份已保存。移除这张未发现本机引用的图片？私库和其他设备的文件不在本次操作范围内。';
      if (!confirm(message)) return;
      const deleted = await detachAndRemoveImage(details.id, picked, details.uses);
      setDetails(undefined);
      setMessage(deleted ? '已从本机删除所选图片。' : '已解除所选关联，其他记录仍在使用这张图片。');
    } catch (error) { setMessage(error instanceof Error ? error.message : '图片未删除。'); }
    finally { setBusy(false); }
  }

  if (isParentDevice()) return <p className="muted">请在学生设备打开图片管理。</p>;
  return <div className="page">
    <h1>图片管理 <span className="small muted">{index?.savedDates.size ?? '…'} 张本机图片</span></h1>
    <div className="row wrap">
      <BrowseDates range={{ ...dates, change(value) { dates.change(value); setPage(0); setDetails(undefined); } }} />
      <label>类型 <select value={kind} onChange={e => { setKind(e.target.value as Category); setPage(0); setDetails(undefined); }}>
        {categories.map(category => <option key={category}>{category}</option>)}
      </select></label>
      <label><input type="checkbox" checked={cleanable} onChange={e => { setCleanable(e.target.checked); setPage(0); setDetails(undefined); }} /> 只看可清理</label>
    </div>
    {requested && dates.today && index?.savedDates.has(requested) && !onDate(requested) &&
      <p className="small muted">这张图片不在今天的范围。切换「全部」后可查看。</p>}
    <Storage key={JSON.stringify([dates.today, dates.start, kind])} backup={backup}
      scope={(dates.today ? '今天' : '全部日期') + (kind === '全部' ? '' : ' · ' + kind)}
      include={row => onDate(row.id) && inCategory(row.id)} />
    <p className="small muted">点缩略图查看大图。逐张查看使用位置，确认要解除的关联。私库文件另行预览清理。</p>
    {message && <p role="status">{message}</p>}
    {details && matching.includes(details.id) && <section className="card" aria-label="图片使用位置">
      <div className="row wrap"><h2>图片使用位置</h2><button onClick={() => setDetails(undefined)}>关闭</button></div>
      <Preview id={details.id} label="当前图片" />
      {!details.uses.length && <p>未发现本机关联。无法核实其他设备或私库里的引用。</p>}
      {!!details.uses.length && <p className="small muted">勾选要解除的记录。同一张图仍有其他用途时会保留。若移除的是唯一题图或作答图，这道题将缺少该材料。</p>}
      {details.uses.map((use, i) => {
        const item = use.detachment;
        const isPicked = !!item && picked.some(row => row.kind === item.kind && row.record === item.record && row.draftVersion === item.draftVersion);
        return <p key={i} className="row wrap small">
          {item && !details.external && <label><input type="checkbox" checked={isPicked} onChange={e =>
            setPicked(rows => e.target.checked ? [...rows, item] : rows.filter(row => row.kind !== item.kind || row.record !== item.record || row.draftVersion !== item.draftVersion))}
          />解除关联</label>}
          {use.href ? <a href={use.href}>{use.title}</a> : <span>{use.title}</span>} · {use.label}
        </p>;
      })}
      {details.external ? <p>这是远端缓存或家长上传的图。请从家长变式编辑或对应原记录处理。</p>
        : <button disabled={busy || (!!details.uses.length && !picked.length)} onClick={applyDetails}>
          {details.uses.length ? '解除所选关联' : '备份并从本机移除'}
        </button>}
    </section>}
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))', gap: 10 }}>
      {pageIds.flatMap(id => {
        const row = loaded.get(id);
        if (!row) return [];
        const link = index?.links.get(row.id);
        const safe = index?.safe.some(item => item.id === row.id);
        const work = index?.allowed.get(row.id) === row.mistakeId;
        return [<article className="card small" key={row.id}>
          <Preview id={row.id} label={link?.title || '本机图片'} />
          <div>{link?.category || '其他'} · {formatBytes(row.blob.size)}</div>
          {link ? <a href={link.href}>{link.title}</a> : <p className="muted">暂无可直接打开的题目或笔记</p>}
          <div><button disabled={busy} onClick={() => inspect(row.id, row.createdAt, row.mistakeId)}>查看使用位置</button></div>
          {(safe || work)
            ? <div><button disabled={busy} onClick={() => remove(row.id, row.createdAt)}>{safe ? '删除原截图' : '删除作答照片'}</button></div>
            : null}
        </article>];
      })}
    </div>
    {index && !matching.length && <p className="muted">没有符合条件的本机图片。{dates.today ? '可切换到「全部」。' : ''}</p>}
    {matching.length > pageSize && <div className="row wrap">
      <button disabled={current === 0} onClick={() => setPage(current - 1)}>上一页</button>
      <span>第 {current + 1} / {Math.ceil(matching.length / pageSize)} 页</span>
      <button disabled={(current + 1) * pageSize >= matching.length} onClick={() => setPage(current + 1)}>下一页</button>
    </div>}
  </div>;
}
