/** 题型列表选择：按大类分组，点具体题型。AI 预选的会高亮，也可以改。 */
import { typeGroups } from '../lib/qtypes';
import type { Subject } from '../lib/types';

export default function TypePicker({ subject, value, onChange }: { subject: Subject; value?: string; onChange: (id: string) => void }) {
  return (
    <div className="typepick">
      {typeGroups(subject).map(({ group, leaves }) => (
        <div key={group.id} className="typepick-g">
          <div className="typepick-h">{group.name}</div>
          <div className="row wrap">
            {(leaves.length ? leaves : [group]).map((t) => (
              <button key={t.id} className={`chip ${value === t.id ? 'on' : ''}`} title={t.desc} onClick={() => onChange(t.id)}>
                {t.name}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
