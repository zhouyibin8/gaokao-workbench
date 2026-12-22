/**
 * 生理过程排序：步骤打乱，按顺序点，点完自动对答案；错的位置标红，可以再排一次。
 * 用在生物错题复习（看答案后）、生物 Note / 知识卡里的有序列表。
 */
import { useMemo, useState } from 'react';
import { orderResult, shuffled } from '../lib/ordering';
import { patchMistake } from '../lib/mistakes';
import type { Mistake } from '../lib/types';

export function OrderQuiz({ steps, seed = 0, title = '🔀 过程排序' }: { steps: string[]; seed?: number; title?: string }) {
  const [round, setRound] = useState(0);
  const order = useMemo(() => shuffled(steps, seed + round * 31 + steps.length), [steps, seed, round]);
  const [picked, setPicked] = useState<number[]>([]);
  const done = picked.length === steps.length;
  const res = done ? orderResult(picked) : null;
  return (
    <div className="order-quiz">
      <p className="small" style={{ margin: 0 }}>
        <b>{title}</b>
        <span className="muted"> · 按发生的先后顺序点（点错了点上面的步骤撤回）</span>
      </p>
      <ol className="oq-picked">
        {picked.map((i, k) => (
          <li key={k} className={res ? (res.right[k] ? 'ok' : 'bad') : ''}>
            <button className="linkish" disabled={!!res} onClick={() => setPicked(picked.slice(0, k))}>
              {steps[i]}
            </button>
            {res && !res.right[k] && <span className="muted small"> → 应为：{steps[k]}</span>}
          </li>
        ))}
      </ol>
      {!done && (
        <div className="oq-pool">
          {order
            .filter((i) => !picked.includes(i))
            .map((i) => (
              <button key={i} className="chip" onClick={() => setPicked([...picked, i])}>
                {steps[i]}
              </button>
            ))}
        </div>
      )}
      {res && (
        <div className="row wrap">
          <span className={res.ok ? 'ok-text' : 'bad-text'}>{res.ok ? '✓ 顺序全对' : `✗ 对了 ${res.right.filter(Boolean).length}/${steps.length} 个位置`}</span>
          <button
            className="ghost small"
            onClick={() => {
              setPicked([]);
              setRound(round + 1);
            }}
          >
            再排一次
          </button>
        </div>
      )}
    </div>
  );
}

/** 错题详情里编辑过程步骤（一行一步，按正确顺序） */
export function StepsEditor({ m }: { m: Mistake }) {
  const [text, setText] = useState((m.steps || []).join('\n'));
  const [quiz, setQuiz] = useState(false);
  const steps = (m.steps || []).filter(Boolean);
  return (
    <>
      <p className="muted small">生理过程、调节过程按先后一行一步写（3–10 步）。复习时打乱了让你排回来。按采分点批改过的题会自动填上采分点。</p>
      <textarea
        rows={Math.min(8, Math.max(3, text.split('\n').length))}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          const xs = text.split('\n').map((x) => x.replace(/^\s*\d+[.)、]\s*/, '').trim()).filter(Boolean);
          patchMistake(m.id, (x) => ({ ...x, steps: xs.length ? xs : undefined }));
        }}
        placeholder={'血糖升高\n胰岛 B 细胞分泌胰岛素增加\n组织细胞摄取、利用、储存葡萄糖加快\n血糖降低'}
        aria-label="过程步骤"
        style={{ width: '100%' }}
      />
      {steps.length >= 3 && (
        <button className="small" onClick={() => setQuiz(!quiz)}>
          {quiz ? '收起' : '🔀 排一次试试'}
        </button>
      )}
      {quiz && steps.length >= 3 && <OrderQuiz steps={steps} seed={m.reviews.length} />}
    </>
  );
}
