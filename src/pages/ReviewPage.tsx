/**
 * 今日复习（SPEC 4.4、4.6；第二版见 docs/REVIEW_SCIENCE.md）：
 *  ① 重做：只显示干净题干，不显示核心一句话、错因、解析（防剧透）。解题类必须上传重做过程照片。
 *  ② 看答案之前：选把握度（有把握 / 不太确定 / 不会），回忆核心一句话（选填）。
 *  ③ 揭晓：标准答案（选择题自动判）、核心一句话（和回忆的并排）、当时的错因；解题类可以「AI 判卷」。
 *  ④ 记录：对 + 有把握才升档；对但不确定不升档；错 / 不会回到第一档并当场重学。
 * 队列交错排序（相邻两题尽量不同科、不同知识点）。离线也能复习（变式题第一次生成、AI 判卷需要联网）。
 */
import { useEffect, useRef, useState } from 'react';
import { Badge, Card } from '../components';
import { db } from '../lib/db';
import { checkRedo, makeVariant } from '../lib/ai';
import { causeName } from '../lib/causes';
import { compressImage } from '../lib/image';
import { explainError } from '../lib/llm';
import { patchMistake, putImage, useImageURL } from '../lib/mistakes';
import { inDailyReview, intervalsFor, loadSettings, useSettings } from '../lib/settings';
import { applyReview, dueQueue, reviewKindFor, trackOf, type Track } from '../lib/srs';
import type { Mistake, Review, ReviewKind, SelfRating, Variant } from '../lib/types';
import QuestionView, { FigMd, LETTERS, Options } from '../ui/QuestionView';
import { AnswerKey } from './MistakePage';

/** 变式题在后台预先生成（进入「待变式验证」时），复习时就不用等 */
export function prefetchVariant(m: Mistake) {
  if (m.variants.length || m.variantSkipped || !navigator.onLine) return;
  makeVariant(m)
    .then((v) => patchMistake(m.id, (x) => (v ? { ...x, variants: [...x.variants, v] } : { ...x, variantSkipped: true })))
    .catch(() => {});
}

async function record(m: Mistake, kind: ReviewKind, r: Omit<Review, 'at' | 'kind'>) {
  const s = await loadSettings();
  const at = Date.now();
  const track = trackOf(m);
  const next = await patchMistake(m.id, (x) => {
    const st = applyReview({ status: x.status, srs: x.srs }, kind, { correct: r.correct, rating: r.selfRating }, at, intervalsFor(s, track), track);
    return { ...x, ...st, reviews: [...x.reviews, { at, kind, track, ...r }] };
  });
  if (next?.status === '待变式验证' && track === '解题') prefetchVariant(next);
  return next;
}

const RATINGS: { r: SelfRating; label: string; hint: string }[] = [
  { r: '会', label: '有把握', hint: '确定做对了' },
  { r: '半会', label: '不太确定', hint: '可能对' },
  { r: '不会', label: '不会', hint: '没做出来' },
];

function WorkPhoto({ id }: { id: string }) {
  const url = useImageURL(id);
  return url ? <img src={url} alt="重做过程" className="work-photo" /> : null;
}

function ReviewItem({ m, onDone }: { m: Mistake; onDone: () => void }) {
  const s = useSettings();
  const track: Track = trackOf(m);
  const [kind, setKind] = useState<ReviewKind>(reviewKindFor(m, track));
  const [variant, setVariant] = useState<Variant | null>(kind === '变式' ? m.variants[m.variants.length - 1] || null : null);
  const [vMsg, setVMsg] = useState('');
  const [vRetry, setVRetry] = useState(0);
  const [phase, setPhase] = useState<'redo' | 'before' | 'reveal' | 'relearn'>('redo');
  const [picked, setPicked] = useState<string[]>([]);
  const [work, setWork] = useState<{ id: string; blob: Blob } | null>(null);
  const [rating, setRating] = useState<SelfRating>();
  const [recall, setRecall] = useState('');
  const [ai, setAi] = useState<{ correct: boolean; comment: string } | null>(null);
  const [aiBusy, setAiBusy] = useState('');
  const [result, setResult] = useState<boolean | null>(null);
  const t0 = useRef(Date.now());
  const wantRecall = !!s?.knowledgeCheck && m.core?.status === '已确认';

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
  }, [kind, variant, m, vRetry]);

  const isVariant = kind === '变式';
  const stem = isVariant && variant ? variant.stem : m.stem.markdown;
  const options = isVariant ? variant?.options : m.stem.options;
  const keyLetters = isVariant ? (variant && /^[A-H]+$/.test(variant.answer.replace(/[\s,，、]/g, '')) ? [...variant.answer.replace(/[\s,，、]/g, '')].sort() : undefined) : m.answerKey.choice;
  const autoJudge = !!options?.length && !!keyLetters?.length;
  const needPhoto = track === '解题' && !autoJudge;
  const autoOk = autoJudge ? picked.join('') === keyLetters!.join('') : null;

  /** 变式题：题目疑有误 / 跳过换一题 */
  const dropVariant = async (why: '疑有误' | '换一题') => {
    await patchMistake(m.id, (x) => ({ ...x, variants: x.variants.filter((v) => v.createdAt !== variant?.createdAt), ...(why === '疑有误' ? { variantFlags: [...(x.variantFlags || []), variant?.stem.slice(0, 60) || ''] } : {}) }));
    setVariant(null);
    setPicked([]);
    setWork(null);
    setPhase('redo');
    setVRetry((n) => n + 1);
  };

  const finish = async (correct: boolean) => {
    setResult(correct);
    await record(m, kind, {
      correct,
      selfRating: rating,
      seconds: Math.round((Date.now() - t0.current) / 1000),
      workImage: work?.id,
      recall: recall.trim() || undefined,
      aiCheck: ai || undefined,
    });
    // 做错（或选了不会）：当场重学——看完解析，合上再回忆一遍核心句
    if (!correct || rating === '不会') setPhase('relearn');
    else onDone();
  };

  if (isVariant && !variant) {
    return (
      <Card title="变式题">
        <p className="muted">{vMsg}</p>
        {vMsg.includes('失败') && <button onClick={() => setKind('原题')}>先用原题复习</button>}
      </Card>
    );
  }

  const title = (
    <>
      {kind === '变式' ? '变式题' : kind === '抽查' ? '长间隔抽查' : '原题重做'} <Badge tone="info">{track}</Badge>{' '}
      {isVariant && <Badge tone="info">AI 生成 · 答案已换路径校验</Badge>}
    </>
  );

  return (
    <Card
      title={title}
      actions={
        isVariant && phase !== 'relearn' ? (
          <>
            <button className="ghost small" onClick={() => dropVariant('疑有误')}>
              题目疑有误
            </button>
            <button className="ghost small" onClick={() => dropVariant('换一题')}>
              跳过换一题
            </button>
          </>
        ) : null
      }
    >
      <div className="paper">
        <QuestionView stem={stem} figures={isVariant ? [] : m.images.figures} />
        {options?.length ? (
          <Options
            options={options}
            figures={isVariant ? [] : m.images.figures}
            marks={
              phase !== 'redo' && phase !== 'before' && autoJudge
                ? (Object.fromEntries(options.map((_, i) => [i, keyLetters!.includes(LETTERS[i]) ? 'ok' : picked.includes(LETTERS[i]) ? 'bad' : undefined]).filter((x) => x[1])) as Record<number, 'ok' | 'bad'>)
                : (Object.fromEntries(picked.map((l) => [LETTERS.indexOf(l), 'sel'])) as Record<number, 'sel'>)
            }
          />
        ) : null}
      </div>

      {phase === 'redo' && (
        <>
          <p className="muted small">
            {track === '解题'
              ? autoJudge
                ? '在纸上或 Goodnotes 里重做，再点你选的答案。'
                : '在纸上或 Goodnotes 里完整重做一遍，拍照上传过程（必须全对才算对）。'
              : '先自己答一遍（写下来或说出来），再往下。'}
          </p>
          {autoJudge && (
            <div className="seg wrap" style={{ marginBottom: 10 }}>
              {options!.map((_, i) => (
                <button key={i} className={picked.includes(LETTERS[i]) ? 'on' : ''} onClick={() => setPicked((p) => (p.includes(LETTERS[i]) ? p.filter((x) => x !== LETTERS[i]) : [...p, LETTERS[i]].sort()))}>
                  {LETTERS[i]}
                </button>
              ))}
            </div>
          )}
          {track === '解题' && (
            <div className="row wrap" style={{ marginBottom: 10 }}>
              <label className="btn">
                📷 {work ? '换一张' : needPhoto ? '上传重做过程（必填）' : '上传重做过程（选填）'}
                <input
                  type="file"
                  accept="image/*"
                  hidden
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    e.target.value = '';
                    if (!f) return;
                    const blob = await compressImage(f, 1800, 0.8);
                    setWork({ id: await putImage(m.id, blob), blob });
                  }}
                />
              </label>
              {work && <WorkPhoto id={work.id} />}
            </div>
          )}
          <button className="primary" disabled={(autoJudge && !picked.length) || (needPhoto && !work)} onClick={() => setPhase('before')}>
            做完了
          </button>
        </>
      )}

      {phase === 'before' && (
        <>
          <h3>看答案之前</h3>
          <p className="small">你有多大把握？</p>
          <div className="seg wrap">
            {RATINGS.map((x) => (
              <button key={x.r} className={rating === x.r ? 'on' : ''} onClick={() => setRating(x.r)} title={x.hint}>
                {x.label}
              </button>
            ))}
          </div>
          {wantRecall && (
            <label className="field">
              <span className="small">回忆一下这题的「核心一句话」（选填，心里说也行）</span>
              <textarea rows={2} value={recall} onChange={(e) => setRecall(e.target.value)} placeholder="遇到……，先……" />
            </label>
          )}
          <button
            className="primary"
            disabled={!rating}
            onClick={() => {
              setPhase('reveal');
              if (rating === '不会') setResult(false);
            }}
          >
            看答案
          </button>
        </>
      )}

      {(phase === 'reveal' || phase === 'relearn') && (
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
              {(m.answerKey.status === '稍后补' || phase === 'relearn') && m.diagnosis && (
                <details open={phase === 'relearn'}>
                  <summary>{m.answerKey.status === '稍后补' ? 'AI 解析（未核对）' : '完整解析'}</summary>
                  <FigMd text={m.diagnosis.fullSolution} figures={m.images.figures} />
                </details>
              )}
            </>
          )}
          {m.core && (
            <div className="recall-vs">
              {recall.trim() && (
                <div>
                  <span className="muted small">你回忆的</span>
                  <div>{recall}</div>
                </div>
              )}
              <div>
                <span className="muted small">核心一句话</span>
                <div className="core-text">
                  <FigMd text={m.core.text} inline />
                </div>
                {m.core.keyStep && (
                  <div className="small">
                    <b>关键第一步：</b>
                    {m.core.keyStep}
                  </div>
                )}
              </div>
            </div>
          )}
          {!!m.reflection?.causeCodes.length && <p className="small muted">当时的错因：{m.reflection.causeCodes.map(causeName).join('、')}</p>}
        </>
      )}

      {phase === 'reveal' && (
        <>
          {work && (
            <div className="row wrap">
              <WorkPhoto id={work.id} />
              <div>
                <button
                  className="small"
                  disabled={!!aiBusy}
                  onClick={async () => {
                    setAiBusy('AI 判卷中…');
                    try {
                      setAi(await checkRedo(m, work.blob, isVariant ? variant! : undefined));
                    } catch (e) {
                      setAi({ correct: false, comment: `判卷失败：${explainError(e)}（自己判断就好）` });
                    } finally {
                      setAiBusy('');
                    }
                  }}
                >
                  {aiBusy || '🤖 AI 判卷'}
                </button>
                {ai && (
                  <p className="small">
                    {ai.correct ? <Badge tone="ok">AI：全对</Badge> : <Badge tone="warn">AI：有问题</Badge>} {ai.comment}
                  </p>
                )}
              </div>
            </div>
          )}
          {rating === '不会' ? (
            <div className="row">
              <button className="primary" onClick={() => finish(false)}>
                看完了，重学一遍
              </button>
            </div>
          ) : autoJudge ? (
            <div className="row wrap">
              {autoOk ? <Badge tone="ok">选对了</Badge> : <Badge tone="bad">选错了（你选 {picked.join('')}）</Badge>}
              {autoOk && rating === '半会' && <span className="muted small">对了但不太确定：这次不升档，过段时间再来</span>}
              <button className="primary" onClick={() => finish(!!autoOk)}>
                {autoOk ? '下一题' : '看完了，重学一遍'}
              </button>
            </div>
          ) : (
            <div className="row wrap">
              <span>{track === '解题' ? '全对了吗？（过程和答案都对）' : '答对了吗？'}</span>
              <button className="primary" onClick={() => finish(true)}>
                {track === '解题' ? '全对' : '对'}
              </button>
              <button onClick={() => finish(false)}>{track === '解题' ? '有错' : '错'}</button>
            </div>
          )}
        </>
      )}

      {phase === 'relearn' && (
        <div className="relearn">
          {rating === '会' && result === false && (
            <p className="warnbox small">
              <b>高把握错误</b>：你很有把握却做错了——这种错误看懂以后最容易改掉，值得多看一眼。
            </p>
          )}
          <p className="small">
            <b>当场重学</b>：看懂上面的答案和解析后，<b>合上</b>，在心里或纸上把核心一句话复述一遍。这道题会从第一档重新开始（{intervalsFor(s!, track)[0]} 天后再来）。
          </p>
          <button className="primary" onClick={onDone}>
            复述好了，下一题
          </button>
        </div>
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
        all.filter((m) => inDailyReview(m, s)),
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
  if (i >= ids.length) {
    import('../lib/reports').then((m) => m.syncReports()).catch(() => {});
    return (
      <div className="page">
        <h1>今日复习完成 🎉</h1>
        <p>共 {ids.length} 题。{overflow > 0 && `还有 ${overflow} 题超出每日上限，顺延到明天。`}</p>
        <button className="primary" onClick={() => go('home')}>
          回首页
        </button>
        <button className="ghost" onClick={() => go('reports')}>
          看今天的日报
        </button>
      </div>
    );
  }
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
      <p className="muted small no-print">相邻的题故意排成不同科目、不同知识点（交错练习记得更牢）。</p>
      {cur && cur.id === ids[i] && <ReviewItem key={cur.id} m={cur} onDone={() => setI(i + 1)} />}
    </div>
  );
}
