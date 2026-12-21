/**
 * 今日复习（SPEC 4.4、4.6）：知识检验（回忆核心一句话）→ 原题/变式重做（纸上或 Goodnotes）→ 自评 → 对答案 → 记录。
 * 离线也能复习（只有变式题第一次生成需要联网）。
 */
import { useEffect, useRef, useState } from 'react';
import { Badge, Card } from '../components';
import { db } from '../lib/db';
import { makeVariant } from '../lib/ai';
import { explainError } from '../lib/llm';
import { patchMistake } from '../lib/mistakes';
import { isLight, loadSettings, useSettings } from '../lib/settings';
import { applyReview, dueQueue, reviewKindFor } from '../lib/srs';
import type { Mistake, ReviewKind, SelfRating, Variant } from '../lib/types';
import QuestionView, { FigMd, LETTERS, Options } from '../ui/QuestionView';
import { AnswerKey } from './MistakePage';

/** 变式题在后台预先生成（进入「待变式验证」时），复习时就不用等 */
export function prefetchVariant(m: Mistake) {
  if (m.variants.length || m.variantSkipped || !navigator.onLine) return;
  makeVariant(m)
    .then((v) => patchMistake(m.id, (x) => (v ? { ...x, variants: [...x.variants, v] } : { ...x, variantSkipped: true })))
    .catch(() => {});
}

async function record(m: Mistake, kind: ReviewKind, correct: boolean, selfRating?: SelfRating, seconds?: number) {
  const s = await loadSettings();
  const at = Date.now();
  const next = await patchMistake(m.id, (x) => {
    const r = kind === '知识检验' ? { status: x.status, srs: x.srs } : applyReview({ status: x.status, srs: x.srs }, kind, correct, at, s.srsIntervals);
    return { ...x, ...r, reviews: [...x.reviews, { at, kind, correct, selfRating, seconds }] };
  });
  if (next?.status === '待变式验证') prefetchVariant(next);
}

function ReviewItem({ m, onDone }: { m: Mistake; onDone: () => void }) {
  const s = useSettings();
  const [kind, setKind] = useState<ReviewKind>(reviewKindFor(m));
  const [variant, setVariant] = useState<Variant | null>(kind === '变式' ? m.variants[m.variants.length - 1] || null : null);
  const [vMsg, setVMsg] = useState('');
  const wantCheck = !!s?.knowledgeCheck && m.core?.status === '已确认';
  const [phase, setPhase] = useState<'check' | 'redo' | 'rate' | 'judge'>(wantCheck ? 'check' : 'redo');
  const [showCore, setShowCore] = useState(false);
  const [rating, setRating] = useState<SelfRating>();
  const [picked, setPicked] = useState<string[]>([]);
  const t0 = useRef(Date.now());

  useEffect(() => {
    if (kind !== '变式' || variant) return;
    let alive = true;
    setVMsg('正在生成变式题…');
    makeVariant(m, { onStatus: (x) => alive && setVMsg(x) })
      .then(async (v) => {
        if (!alive) return;
        if (v) {
          await patchMistake(m.id, (x) => ({ ...x, variants: [...x.variants, v] }));
          setVariant(v);
        } else {
          await patchMistake(m.id, (x) => ({ ...x, variantSkipped: true }));
          setKind('原题');
        }
        setVMsg('');
      })
      .catch((e) => alive && setVMsg(`变式题生成失败：${explainError(e)}`));
    return () => {
      alive = false;
    };
  }, [kind, variant, m]);
  useEffect(() => {
    if (phase === 'redo') t0.current = Date.now();
  }, [phase]);

  const isVariant = kind === '变式';
  const stem = isVariant && variant ? variant.stem : m.stem.markdown;
  const options = isVariant ? variant?.options : m.stem.options;
  const keyLetters = isVariant ? (variant && /^[A-H]+$/.test(variant.answer.replace(/[\s,，、]/g, '')) ? [...variant.answer.replace(/[\s,，、]/g, '')].sort() : undefined) : m.answerKey.choice;
  const autoJudge = !!options?.length && !!keyLetters?.length;

  const finish = async (correct: boolean) => {
    await record(m, kind, correct, rating, Math.round((Date.now() - t0.current) / 1000));
    onDone();
  };

  if (phase === 'check') {
    return (
      <Card title={<>知识检验 <span className="muted small">先回忆，再看</span></>}>
        <p>这道题的「核心一句话」是什么？先在心里说一遍。</p>
        {showCore ? (
          <>
            <div className="core-text">
              <FigMd text={m.core!.text} inline />
            </div>
            <div className="row">
              <button className="primary" onClick={() => record(m, '知识检验', true).then(() => setPhase('redo'))}>
                记得
              </button>
              <button onClick={() => record(m, '知识检验', false).then(() => setPhase('redo'))}>没记住</button>
            </div>
          </>
        ) : (
          <button onClick={() => setShowCore(true)}>显示</button>
        )}
      </Card>
    );
  }

  if (isVariant && !variant) {
    return (
      <Card title="变式题">
        <p className="muted">{vMsg}</p>
        {vMsg.includes('失败') && (
          <button onClick={() => setKind('原题')}>先用原题复习</button>
        )}
      </Card>
    );
  }

  return (
    <Card
      title={
        <>
          {kind === '变式' ? '变式题' : kind === '抽查' ? '长间隔抽查' : '原题重做'} {isVariant && <Badge tone="info">AI 生成 · 答案已独立校验</Badge>}
        </>
      }
    >
      <div className="paper">
        <QuestionView stem={stem} figures={isVariant ? [] : m.images.figures} />
        {options?.length ? (
          <Options
            options={options}
            figures={isVariant ? [] : m.images.figures}
            marks={
              phase === 'judge' && autoJudge
                ? Object.fromEntries(options.map((_, i) => [i, keyLetters!.includes(LETTERS[i]) ? 'ok' : picked.includes(LETTERS[i]) ? 'bad' : undefined]).filter((x) => x[1])) as Record<number, 'ok' | 'bad'>
                : Object.fromEntries(picked.map((l) => [LETTERS.indexOf(l), 'sel'])) as Record<number, 'sel'>
            }
          />
        ) : null}
      </div>
      {phase === 'redo' && (
        <>
          <p className="muted small">在纸上或 Goodnotes 里重做{autoJudge ? '，再点你选的答案' : '，做完再点'}。</p>
          {autoJudge && (
            <div className="seg wrap" style={{ marginBottom: 10 }}>
              {options!.map((_, i) => (
                <button key={i} className={picked.includes(LETTERS[i]) ? 'on' : ''} onClick={() => setPicked((p) => (p.includes(LETTERS[i]) ? p.filter((x) => x !== LETTERS[i]) : [...p, LETTERS[i]].sort()))}>
                  {LETTERS[i]}
                </button>
              ))}
            </div>
          )}
          <div>
            <button className="primary" disabled={autoJudge && !picked.length} onClick={() => setPhase('rate')}>
              {autoJudge ? '选好了，做完了' : '做完了'}
            </button>
          </div>
        </>
      )}
      {phase === 'rate' && (
        <>
          <p>做之前你觉得自己：</p>
          <div className="seg">
            {(['会', '半会', '不会'] as SelfRating[]).map((r) => (
              <button
                key={r}
                onClick={() => {
                  setRating(r);
                  setPhase('judge');
                }}
              >
                {r}
              </button>
            ))}
          </div>
        </>
      )}
      {phase === 'judge' && (
        <>
          <h3>答案</h3>
          {isVariant ? (
            <>
              <p>
                <b>{variant!.answer}</b>
              </p>
              <FigMd text={variant!.solution} />
            </>
          ) : (
            <>
              <AnswerKey m={m} />
              {m.answerKey.status === '稍后补' && m.diagnosis && (
                <details>
                  <summary>AI 解析（未核对）</summary>
                  <FigMd text={m.diagnosis.fullSolution} figures={m.images.figures} />
                </details>
              )}
            </>
          )}
          {autoJudge ? (
            (() => {
              const ok = picked.join('') === keyLetters!.join('');
              return (
                <div className="row wrap">
                  {ok ? <Badge tone="ok">选对了</Badge> : <Badge tone="bad">选错了（你选 {picked.join('')}）</Badge>}
                  <button className="primary" onClick={() => finish(ok)}>
                    下一题
                  </button>
                </div>
              );
            })()
          ) : (
            <div className="row">
              <span>你做对了吗？</span>
              <button className="primary" onClick={() => finish(true)}>
                对
              </button>
              <button onClick={() => finish(false)}>错</button>
            </div>
          )}
          {m.core?.status === '已确认' && phase === 'judge' && (
            <p className="small muted" style={{ marginTop: 12 }}>
              核心一句话：{m.core.text}
            </p>
          )}
        </>
      )}
    </Card>
  );
}

export default function ReviewPage({ go }: { go: (r: string) => void }) {
  const [ids, setIds] = useState<string[] | null>(null);
  const [overflow, setOverflow] = useState(0);
  const [i, setI] = useState(0);
  const [cur, setCur] = useState<Mistake | null>(null);
  useEffect(() => {
    (async () => {
      const s = await loadSettings();
      const all = await db.mistakes.where('status').anyOf('巩固中', '待变式验证', '已掌握').toArray();
      const q = dueQueue(
        all.filter((m) => !isLight(m.subject, s)),
        Date.now(),
        s.dailyReviewCap,
      );
      setIds(q.queue.map((m) => m.id));
      setOverflow(q.overflow);
    })();
  }, []);
  useEffect(() => {
    if (ids && i < ids.length) db.mistakes.get(ids[i]).then((m) => setCur(m || null));
  }, [ids, i]);

  if (!ids) return <p className="muted">加载中…</p>;
  if (!ids.length)
    return (
      <div className="page">
        <h1>今日复习</h1>
        <p>今天没有要复习的题。</p>
        <button onClick={() => go('home')}>回首页</button>
      </div>
    );
  if (i >= ids.length)
    return (
      <div className="page">
        <h1>今日复习完成 🎉</h1>
        <p>共 {ids.length} 题。{overflow > 0 && `还有 ${overflow} 题超出每日上限，顺延到明天。`}</p>
        <button className="primary" onClick={() => go('home')}>
          回首页
        </button>
      </div>
    );
  return (
    <div className="page">
      <div className="row wrap" style={{ justifyContent: 'space-between' }}>
        <h1>
          今日复习 <span className="muted small">
            {i + 1} / {ids.length}
          </span>
        </h1>
        {cur && (
          <span className="muted small">
            {cur.subject} · {cur.status}
          </span>
        )}
      </div>
      {cur && cur.id === ids[i] && <ReviewItem key={cur.id} m={cur} onDone={() => setI(i + 1)} />}
    </div>
  );
}
