import { mistakeImageRoles } from '../lib/imageLinks';
import { useImageURL } from '../lib/mistakes';
import type { Mistake } from '../lib/types';

function Attachment({ id, label }: { id: string; label: string }) {
  const url = useImageURL(id);
  if (!url) return null;
  return <figure className="pimg">
    <a href={url} target="_blank" rel="noreferrer" aria-label={'查看' + label}>
      <img src={url} alt={label} loading="lazy" style={{ width: 120, height: 96, objectFit: 'contain' }} />
    </a>
    <figcaption>{label}</figcaption>
  </figure>;
}

export default function MistakePhotos({ mistake, extraOnly = false }: { mistake: Mistake; extraOnly?: boolean }) {
  const inline = new Set(extraOnly ? [...mistake.images.figures, mistake.images.mine, mistake.images.key] : []);
  const byId = new Map<string, string[]>();
  for (const row of mistakeImageRoles(mistake)) {
    if (!inline.has(row.id)) byId.set(row.id, [...(byId.get(row.id) || []), row.label]);
  }
  if (!byId.size) return null;
  return <section aria-label="已保存的图片">
    <p className="small">已保存的图片</p>
    <div className="thumbs">{[...byId].map(([id, names]) => <Attachment key={id} id={id} label={[...new Set(names)].join('、')} />)}</div>
  </section>;
}
