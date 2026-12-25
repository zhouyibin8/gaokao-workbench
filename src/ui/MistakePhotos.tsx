import { mistakeImageRoles } from '../lib/imageLinks';
import { useImageURL } from '../lib/mistakes';
import type { Mistake } from '../lib/types';

function Attachment({ id, label, removed, toggle }: { id: string; label: string; removed?: boolean; toggle?: () => void }) {
  const url = useImageURL(id);
  if (!url) return null;
  return <figure className="pimg" style={{ position: 'relative', opacity: removed ? 0.6 : 1 }}>
    <a href={url} target="_blank" rel="noreferrer" aria-label={'查看' + label}>
      <img src={url} alt={label} loading="lazy" style={{ width: 120, height: 96, objectFit: 'contain' }} />
    </a>
    {toggle && <button type="button" className="small" onClick={toggle}
      style={{ position: 'absolute', right: 0, top: 0 }}
      aria-label={(removed ? '撤销移除' : '移除') + label}>{removed ? '撤销' : '×'}</button>}
    <figcaption>{label}{removed ? ' · 保存时移除' : ''}</figcaption>
  </figure>;
}

export default function MistakePhotos({ mistake, extraOnly = false, removed, onToggle }: {
  mistake: Mistake;
  extraOnly?: boolean;
  removed?: Set<string>;
  onToggle?: (id: string) => void;
}) {
  const inline = new Set(extraOnly ? [...mistake.images.figures, mistake.images.mine, mistake.images.key] : []);
  const byId = new Map<string, string[]>();
  for (const row of mistakeImageRoles(mistake)) {
    if (!inline.has(row.id)) byId.set(row.id, [...(byId.get(row.id) || []), row.label]);
  }
  if (!byId.size) return null;
  return <section aria-label="已保存的图片">
    <p className="small">已保存的图片</p>
    <div className="thumbs">{[...byId].map(([id, names]) => <Attachment key={id} id={id} label={[...new Set(names)].join('、')}
      removed={removed?.has(id)} toggle={onToggle && (() => onToggle(id))} />)}</div>
  </section>;
}
