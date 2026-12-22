/**
 * 语文默写小测：从「名篇名句默写」错题里抽最多 10 道（没测过的、上次错的先来），
 * 在草稿板上手写 → AI 逐字批改（或自己对答案）。结果记成一次「抽查」，不改复习间隔。
 */
import { useMemo, useRef, useState } from 'react';
import { Badge, Card } from '../components';
import { checkDictation } from '../lib/ai';
import { pickDictation } from '../lib/chinese';
import { db } from '../lib/db';
import { explainError } from '../lib/llm';
import { patchMistake, useLive } from '../lib/mistakes';
import { useSettings } from '../lib/settings';
import type { DictationOut } from '../lib/schema';
import type { Mistake } from '../lib/types';
import QuestionView from '../ui/QuestionView';
import ScratchBoard, { type ScratchBoardHandle } from '../ui/ScratchBoard';
import { AnswerKey } from './MistakePage';

type Done = { id: string; correct: boolean };

export default function DictationPage({ go }: { go: (r: string) => void }) {
  const all = useLive(() => db.mistakes.filter((m) => m.subject === '语文' && !m.deletedAt).toArray(), []);
  const [round, setRound] = useState(0);
  // 一轮开始时定下题目，做的过程中不再变
  const items = useMemo(() => (all ? pickDictation(all) : null), [all === undefined, round]); // eslint-disable-line react-hooks/exhaustive-deps
  const [i, setI] = useState(0);
  const [done, setDone] = useState<Done[]>([]);

  if (!items) return <p className="muted">加载中…</p>;
  if (!items.length)
    return (
      <div className="page">
        <h2>✍️ 默写小测</h2>
        <p className="muted">还没有默写错题。录题时题型选「语文 › 古代诗文阅读 › 名篇名句默写」，这里就会出现。</p>
        <button onClick={() => go('add')}>去录题</button>
      </div>
    );
  if (i >= items.length) {
    const ok = done.filter((d) => d.correct).length;
    return (
      <div className="page">
        <h2>✍️ 默写小测：{ok} / {done.length}</h2>
        {done.some((d) => !d.correct) && (
          <Card title="写错的">
            {done
              .filter((d) => !d.correct)
              .map((d) => {
                const m = items.find((x) => x.id === d.id)!;
                return (
                  <div key={d.id} className="paper small" style={{ marginBottom: 8 }}>
                    <QuestionView stem={m.stem.markdown} />
                    <AnswerKey m={m} />
                  </div>
                );
              })}
          </Card>
        )}
        <div className="row">
          <button
            className="primary"
            onClick={() => {
              setDone([]);
              setI(0);
              setRound((r) => r + 1);
            }}
          >
            再测一轮
          </button>
          <button onClick={() => go('home')}>回今日</button>
        </div>
      </div>
    );
  }
  return (
    <div className="page">
      <div className="row wrap" style={{ justifyContent: 'space-between' }}>
        <h2>
          ✍️ 默写小测 <span className="muted small">{i + 1} / {items.length}</span>
        </h2>
      </div>
      <p className="muted small">在草稿板上用笔写出来，写完点「批改」：AI 逐字对照，错别字、漏字都会标出来。结果只记一次抽查，不影响复习间隔。</p>
      <DictationItem
        key={items[i].id}
        m={items[i]}
        onNext={(correct) => {
          setDone((d) => [...d, { id: items[i].id, correct }]);
          setI(i + 1);
        }}
      />
    </div>
  );
}

function DictationItem({ m, onNext }: { m: Mistake; onNext: (correct: boolean) => void }) {
  const s = useSettings();
  const board = useRef<ScratchBoardHandle>(null);
  const [ink, setInk] = useState(false);
  const [busy, setBusy] = useState('');
  const [res, setRes] = useState<DictationOut | null>(null);
  const [reveal, setReveal] = useState(false);
  const [err, setErr] = useState('');
  const t0 = useRef(Date.now());

  const save = async (correct: boolean, comment?: string) => {
    await patchMistake(m.id, (x) => ({
      ...x,
      reviews: [...x.reviews, { at: Date.now(), kind: '抽查', track: '背诵', correct, seconds: Math.round((Date.now() - t0.current) / 1000), ...(comment !== undefined ? { aiCheck: { correct, comment } } : {}) }],
    }));
    onNext(correct);
  };
  const grade = async () => {
    const img = await board.current?.exportImage();
    if (!img) return;
    setBusy('AI 逐字批改中…');
    setErr('');
    try {
      setRes(await checkDictation(m, img));
      setReveal(true);
    } catch (e) {
      setErr(`批改失败：${explainError(e)}。可以点「自己对答案」。`);
    } finally {
      setBusy('');
    }
  };
  const comment = res ? (res.correct ? '全对' : res.errors.map((e) => `「${e.wrote || '（漏）'}」→「${e.should}」`).join('，')) : undefined;

  return (
    <Card>
      <div className="paper">
        <QuestionView stem={m.stem.markdown} />
      </div>
      {!reveal && (
        <>
          <ScratchBoard ref={board} onInk={setInk} height="min(40vh, 420px)" />
          <div className="row wrap">
            <button className="primary" disabled={!ink || !!busy || !s?.apiKey} onClick={grade}>
              {busy || '批改'}
            </button>
            <button onClick={() => setReveal(true)}>自己对答案</button>
            {!s?.apiKey && <span className="muted small">没填 API Key，只能自己对答案</span>}
          </div>
          {err && <p className="bad-text small">{err}</p>}
        </>
      )}
      {reveal && (
        <>
          <h3>答案</h3>
          <AnswerKey m={m} />
          {res && (
            <div className="dict-res">
              {res.correct ? <Badge tone="ok">全对</Badge> : <Badge tone="bad">有 {res.errors.length} 处错</Badge>}
              {res.transcript && <p className="small muted">AI 认出你写的：{res.transcript}</p>}
              {res.errors.length > 0 && (
                <ul className="small">
                  {res.errors.map((e, k) => (
                    <li key={k}>
                      写成「<b className="bad-text">{e.wrote || '（漏写）'}</b>」，应为「<b className="ok-text">{e.should}</b>」{e.hint && <span className="muted"> · {e.hint}</span>}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
          <div className="row wrap">
            {res ? (
              <>
                <button className="primary" onClick={() => save(res.correct, comment)}>
                  下一题
                </button>
                <button className="ghost small" onClick={() => save(!res.correct, `${comment}（自己改判）`)}>
                  AI 判得不对，改成{res.correct ? '错' : '对'}
                </button>
              </>
            ) : (
              <>
                <span>写对了吗？（一个字都不错才算对）</span>
                <button className="primary" onClick={() => save(true)}>
                  全对
                </button>
                <button onClick={() => save(false)}>有错字</button>
              </>
            )}
          </div>
        </>
      )}
    </Card>
  );
}
