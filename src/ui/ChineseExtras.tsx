/** 语文错题的附加卡片：设误陷阱（选择题）、踩点维度（主观题）、默写入口 */
import { Card } from '../components';
import { dimsFor, isDictation, TRAP_HINT, TRAPS } from '../lib/chinese';
import { patchMistake } from '../lib/mistakes';
import type { Mistake } from '../lib/types';

export function ChineseCard({ m, go }: { m: Mistake; go: (r: string) => void }) {
  if (m.subject !== '语文' || m.questionTypeId === 'qt.yw.xz') return null;
  if (isDictation(m))
    return (
      <Card title="✍️ 名句默写">
        <p className="small">
          默写题不用复盘，直接手写测。
          <button className="small" onClick={() => go('dictation')} style={{ marginLeft: 8 }}>
            去默写小测
          </button>
        </p>
      </Card>
    );
  const choice = !!m.stem.options?.length;
  const toggle = (k: 'traps' | 'dimMissed', v: string) =>
    patchMistake(m.id, (x) => {
      const cur = x[k] || [];
      const next = cur.includes(v) ? cur.filter((y) => y !== v) : [...cur, v];
      return { ...x, [k]: next.length ? next : undefined };
    });
  if (choice)
    return (
      <Card title="🪤 设误陷阱">
        <p className="muted small">错选的那个选项是怎么设的坑？可以多选。看板上会统计你最常掉进的 3 种。</p>
        <div className="row wrap">
          {TRAPS.map((t) => (
            <button key={t} className={`chip ${m.traps?.includes(t) ? 'on' : ''}`} onClick={() => toggle('traps', t)} title={TRAP_HINT[t]}>
              {t}
            </button>
          ))}
        </div>
        {!!m.traps?.length && <p className="small muted">{m.traps.map((t) => `${t}：${TRAP_HINT[t] || ''}`).join('；')}</p>}
      </Card>
    );
  return (
    <Card title="🎯 踩点维度">
      <p className="muted small">对照标准答案，勾出你<b>漏掉</b>的答题角度。复习看答案时会提醒，看板上统计最常漏的。</p>
      <div className="row wrap">
        {dimsFor(m).map((d) => (
          <button key={d} className={`chip ${m.dimMissed?.includes(d) ? 'on' : ''}`} onClick={() => toggle('dimMissed', d)}>
            {m.dimMissed?.includes(d) ? '✗ ' : ''}
            {d}
          </button>
        ))}
      </div>
    </Card>
  );
}
