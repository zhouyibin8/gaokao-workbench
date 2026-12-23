/**
 * 变式待做（学生）：家长后台发来的变式题，可以自己找时间做，不用等复习排到。
 * - 选择题点选项自动判；其他题做完看答案，自己判对错。
 * - 做错了：这道错题放进今天的复习。
 * - 做过的会同步给家长后台（家长能看到做没做、对没对）。
 */
import { useMemo, useState } from 'react';
import { Badge } from '../components';
import { mistakeTitle } from '../lib/kb';
import { alive, patchMistake, useLive } from '../lib/mistakes';
import { db } from '../lib/db';
import { markVariantDone, parentVariants } from '../lib/variantTodo';
import type { Mistake, Variant } from '../lib/types';
import QuestionView, { FigMd, LETTERS, Options } from '../ui/QuestionView';

const SUBS = ['数学', '物理', '化学', '生物', '英语', '语文'];
const day = (t: number) => new Date(t).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });

export default function VariantsPage({ go }: { go: (r: string) => void }) {
  const ms = useLive(async () => (await db.mistakes.toArray()).filter(alive), []);
  const [tab, setTab] = useState<'待做' | '做过'>('待做');
  const [sub, setSub] = useState('');
  // 这次打开刚做完的题先留在「待做」里，好看答案；下次进来才挪到「做过」
  const [just, setJust] = useState<Set<string>>(new Set());
  const all = useMemo(() => (ms ? parentVariants(ms) : []), [ms]);
  if (!ms) return <p className="muted">加载中…</p>;
  const todo = all.filter((x) => !x.v.doneAt || just.has(x.v.pid!));
  const done = all.filter((x) => x.v.doneAt).sort((a, b) => b.v.doneAt! - a.v.doneAt!);
  const list = (tab === '待做' ? todo.sort((a, b) => a.v.createdAt - b.v.createdAt) : done).filter((x) => !sub || x.m.subject === sub);
  const subs = SUBS.filter((s) => all.some((x) => x.m.subject === s));
  return (
    <div className="page">
      <h1>
        变式待做 <span className="muted small">{all.filter((x) => !x.v.doneAt).length} 道</span>
      </h1>
      <p className="muted small">家长后台出给你的变式题（考的是你错过的同一个点）。有空就做，不用等复习排到；做错了，原题会放进今天的复习。</p>
      <div className="row wrap">
        <div className="seg">
          <button className={tab === '待做' ? 'on' : ''} onClick={() => setTab('待做')}>
            待做（{all.filter((x) => !x.v.doneAt).length}）
          </button>
          <button className={tab === '做过' ? 'on' : ''} onClick={() => setTab('做过')}>
            做过（{done.length}）
          </button>
        </div>
        {subs.length > 1 && (
          <div className="seg wrap">
            <button className={!sub ? 'on' : ''} onClick={() => setSub('')}>
              全部
            </button>
            {subs.map((s) => (
              <button key={s} className={sub === s ? 'on' : ''} onClick={() => setSub(s)}>
                {s}
              </button>
            ))}
          </div>
        )}
      </div>
      {!list.length && <p className="muted">{tab === '待做' ? '没有待做的变式题 🎉' : '还没做过。'}</p>}
      <ol className="vlist">
        {list.map(({ m, v }, i) => (
          <VariantItem key={v.pid} m={m} v={v} n={i + 1} go={go} onDone={() => setJust((s) => new Set(s).add(v.pid!))} />
        ))}
      </ol>
    </div>
  );
}

function VariantItem({ m, v, n, go, onDone }: { m: Mistake; v: Variant; n: number; go: (r: string) => void; onDone: () => void }) {
  const [picked, setPicked] = useState<string[]>([]);
  const [shown, setShown] = useState(!!v.doneAt);
  const keyLetters = v.options?.length && /^[A-H]+$/.test(v.answer.replace(/[\s,，、]/g, '')) ? v.answer.replace(/[\s,，、]/g, '').split('') : null;
  const multi = (keyLetters?.length || 0) > 1;
  const autoRight = keyLetters ? picked.length === keyLetters.length && picked.every((l) => keyLetters.includes(l)) : null;
  const marks =
    shown && keyLetters && v.options
      ? (Object.fromEntries(v.options.map((_, j) => [j, keyLetters.includes(LETTERS[j]) ? 'ok' : picked.includes(LETTERS[j]) ? 'bad' : undefined]).filter((x) => x[1])) as Record<number, 'ok' | 'bad'>)
      : (Object.fromEntries(picked.map((l) => [LETTERS.indexOf(l), 'sel'])) as Record<number, 'sel'>);
  const finish = async (correct: boolean) => {
    onDone();
    await markVariantDone(m.id, v.pid!, correct);
  };
  return (
    <li className="vitem card">
      <div className="row wrap small" style={{ justifyContent: 'space-between' }}>
        <span className="muted">
          {n}. {m.subject} · 原题：<FigMd text={mistakeTitle(m)} inline />
        </span>
        <span className="row">
          {v.doneAt && <Badge tone={v.doneCorrect ? 'ok' : 'bad'}>{v.doneCorrect ? '✓ 做对' : '✗ 做错'} · {day(v.doneAt)}</Badge>}
          <a href={`#/m/${m.id}`} className="small">
            看原题
          </a>
        </span>
      </div>
      <QuestionView stem={v.stem} />
      {v.options?.length ? <Options options={v.options} marks={marks} /> : null}
      {keyLetters && !v.doneAt && !shown && (
        <div className="row wrap">
          {v.options!.map((_, j) => (
            <button
              key={j}
              className={picked.includes(LETTERS[j]) ? 'primary' : ''}
              onClick={() => setPicked((p) => (multi ? (p.includes(LETTERS[j]) ? p.filter((x) => x !== LETTERS[j]) : [...p, LETTERS[j]].sort()) : [LETTERS[j]]))}
            >
              {LETTERS[j]}
            </button>
          ))}
          <button
            className="primary"
            disabled={!picked.length}
            onClick={async () => {
              setShown(true);
              await finish(!!autoRight);
            }}
          >
            交卷
          </button>
          {multi && <span className="muted small">多选</span>}
        </div>
      )}
      {!keyLetters && !shown && (
        <div className="row">
          <button className="primary" onClick={() => setShown(true)}>
            做完了，看答案
          </button>
          <span className="muted small">在纸上或草稿里做完再看</span>
        </div>
      )}
      {shown && (
        <div className="vans">
          {keyLetters && picked.length > 0 && <p>{autoRight ? '✓ 做对了' : `✗ 你选了 ${picked.join('')}`}</p>}
          <p>
            <b>答案：</b>
            <FigMd text={v.answer} inline />
          </p>
          {v.solution && <FigMd text={v.solution} />}
          {m.core?.text && <p className="small">💡 原题的一句话：{m.core.text}</p>}
          {!keyLetters && !v.doneAt && (
            <div className="row">
              <button className="primary" onClick={() => finish(true)}>
                做对了
              </button>
              <button onClick={() => finish(false)}>做错了</button>
            </div>
          )}
          {v.doneAt && v.doneCorrect === false && <p className="small muted">原题已经放进今天的复习。</p>}
          <div className="row small">
            {v.doneAt && (
              <button className="ghost" onClick={() => { setPicked([]); setShown(false); markVariantDone(m.id, v.pid!, null); }}>
                再做一次
              </button>
            )}
            <button
              className="ghost"
              onClick={async () => {
                if (!confirm('这道变式题有问题（条件不够、答案不对）？会删掉它。')) return;
                await patchMistake(m.id, (x) => ({ ...x, variants: x.variants.filter((y) => y.pid !== v.pid), variantFlags: [...(x.variantFlags || []), v.stem.slice(0, 60)] }));
              }}
            >
              题目有问题
            </button>
            {v.doneCorrect === false && (
              <button className="ghost" onClick={() => go('review')}>
                去复习
              </button>
            )}
          </div>
        </div>
      )}
    </li>
  );
}
