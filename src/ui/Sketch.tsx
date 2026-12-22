/** 手写草图：画 → 存成图片（不识别）。用于「草图 + 一句话」和实验装置图 */
import { useState } from 'react';
import { db } from '../lib/db';
import { putImage, useImageURL } from '../lib/mistakes';
import HandwritePad from './HandwritePad';

export function SketchImg({ id, alt = '草图' }: { id?: string; alt?: string }) {
  const url = useImageURL(id);
  return url ? <img className="sketch-img" src={url} alt={alt} /> : null;
}

/** 草图编辑：显示已有草图 + 画 / 重画 / 删除。onChange 传新的图片 id（删除传 undefined），旧图会删掉 */
export function SketchField({ owner, id, onChange, label = '草图', hint }: { owner: string; id?: string; onChange: (id: string | undefined) => Promise<unknown> | void; label?: string; hint?: string }) {
  const [drawing, setDrawing] = useState(false);
  const replace = async (next: string | undefined) => {
    await onChange(next);
    if (id && id !== next) await db.images.delete(id);
  };
  return (
    <div className="sketch-field">
      {id && <SketchImg id={id} alt={label} />}
      <div className="row wrap">
        <button className="small" onClick={() => setDrawing(true)}>
          ✏️ {id ? `重画${label}` : `画${label}`}
        </button>
        {id && (
          <button className="ghost small" onClick={() => replace(undefined)}>
            删除{label}
          </button>
        )}
        {!id && hint && <span className="muted small">{hint}</span>}
      </div>
      {drawing && (
        <HandwritePad
          title={label}
          doneLabel={`保存${label}`}
          onCancel={() => setDrawing(false)}
          onDone={async (png) => {
            setDrawing(false);
            await replace(await putImage(owner, png));
          }}
        />
      )}
    </div>
  );
}
