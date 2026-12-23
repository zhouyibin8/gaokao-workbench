/**
 * 今日复习（SPEC 4.4、4.6；第二版见 docs/REVIEW_SCIENCE.md）：
 *  ① 重做：只显示干净题干，不显示核心一句话、错因、解析（防剧透）。解题类必须动笔：内置草稿板直接写（或拍草稿纸）。
 *  ② 看答案之前：选把握度（有把握 / 不太确定 / 不会），回忆核心一句话（选填）。
 *  ③ 揭晓：标准答案（选择题自动判）、核心一句话（和回忆的并排）、当时的错因；解题类可以「AI 判卷」。
 *  ④ 记录：对 + 有把握才升档；对但不确定不升档；错 / 不会回到第一档并当场重学。
 * 队列交错排序（相邻两题尽量不同科、不同知识点）。离线也能复习（变式题第一次生成、AI 判卷需要联网）。
 */
import { SketchImg } from '../ui/Sketch';
import SpotError, { canSpot } from '../ui/SpotError';
import InkOverlay from '../ui/InkOverlay';
import type { BioChainOut } from '../lib/schema';
import { ExperimentView, isOrganic, ORGANIC_FOCUS, RefuteView, TripletQuiz } from '../ui/SolveExtras';
import { PairDrill, ReadingView } from '../ui/EnglishExtras';
import { GRAM_CATS, gramCardOf, gramCategory, type GramCat } from '../lib/english';
import { OrderQuiz } from '../ui/OrderQuiz';
import { nodePath } from '../ui/NodePicker';
import { useEffect, useRef, useState } from 'react';
import { Badge, Card } from '../components';
import { db } from '../lib/db';
import { checkRedo, gradeBioChain, makeVariant } from '../lib/ai';
import { MistakeNoteShow, NoteView } from '../ui/MistakeNote';
import { causeName } from '../lib/causes';
import { compressImage } from '../lib/image';
import ScratchBoard, { type ScratchBoardHandle } from '../ui/ScratchBoard';
import { effectiveFocus, focusParts, markFocus, nextPartsDone } from '../ui/ReviewFocus';
import { explainError } from '../lib/llm';
import { findPeer, patchMistake, putImage, useImageURL } from '../lib/mistakes';
import { inDailyReview, intervalsFor, loadSettings, useSettings } from '../lib/settings';
import { applyReview, dueQueue, nextFade, reviewKindFor, solutionSteps, trackOf, variantPlanOf, type Track } from '../lib/srs';
import type { GramCard, Mistake, Review, ReviewKind, SelfRating, Variant } from '../lib/types';
import QuestionView, { FigMd, LETTERS, Options } from '../ui/QuestionView';
import { AnswerKey } from './MistakePage';
import { CutToNote } from '../ui/Clip';
import { mistakeSource } from '../lib/clipBuilders';
import { markVariantDone } from '../lib/variantTodo';

/** 变式题在后台预先生成（进入「待变式验证」时），复习时就不用等 */
export function prefetchVariant(m: Mistake) {
  if (m.variants.length || m.variantSkipped || variantPlanOf(m) !== 'ai' || !navigator.onLine) return;
  makeVariant(m)
    .then((v) => patchMistake(m.id, (x) => (v ? { ...x, variants: [...x.variants, v] } : { ...x, variantSkipped: true })))
    .catch(() => {});
}

async function record(m: Mistake, kind: ReviewKind, r: Omit<Review, 'at' | 'kind'>) {
  const s = await loadSettings();
  const at = Date.now();
  const track = trackOf(m);
  const next = await patchMistake(m.id, (x) => {
    const st = applyReview({ status: x.status, srs: x.srs }, kind, { correct: r.correct, rating: r.selfRating }, at, intervalsFor(s, track), track, { delayVerify: variantPlanOf(x) !== 'ai' });
    const reviews = [...x.reviews, { at, kind, track, ...r }];
    const fade = track === '解题' ? nextFade({ ...x, reviews }, kind, r.correct && r.selfRating !== '不会') : x.fade;
    return { ...x, ...st, reviews, fade };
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

/** 语法填空：忽略大小写、多余空格和句末标点；答案里用 / 分隔的几种写法都算对 */
export function gramMatch(input: string, key: string): boolean {
  const norm = (x: string) => x.toLowerCase().trim().replace(/[.,!?;。，]+$/g, '').replace(/\s+/g, ' ').trim();
  const a = norm(input);
  return !!a && key.split(/\s*[/|]\s*/).some((k) => norm(k) === a);
}

/** 思路抽测交给 AI 判卷时的要求 */
const IDEA_FOCUS = '只写了破题思路（第一步做什么、关键转化），没有算完；只判思路方向对不对，不要求计算过程和最终答案';

/** 思路抽测计时：30 秒是目标，超过不拦，只提示 */
function IdeaTimer({ t0 }: { t0: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const sec = Math.floor((now - t0) / 1000);
  return (
    <p className={`small ${sec > 30 ? 'warn-text' : 'muted'}`} aria-live="off">
      ⏱ {sec} 秒{sec > 30 ? '（超过 30 秒了：想不到就直接看思路）' : ' / 30 秒'}
    </p>
  );
}

function ReviewItem({ m, onDone }: { m: Mistake; onDone: () => void }) {
  const s = useSettings();
  const track: Track = trackOf(m);
  const [kind, setKind] = useState<ReviewKind>(reviewKindFor(m, track));
  // 变式：家长后台发来、还没做过的优先；都做过了用最新一道
  const [variant, setVariant] = useState<Variant | null>(kind === '变式' ? [...m.variants].reverse().find((v) => v.pid && !v.doneAt) || m.variants[m.variants.length - 1] || null : null);
  const [vMsg, setVMsg] = useState('');
  const [vRetry, setVRetry] = useState(0);
  const [peer, setPeer] = useState<Mistake | null>(null);
  const [peerTried, setPeerTried] = useState<string[]>([]);
  const [planNote, setPlanNote] = useState('');
  const [phase, setPhase] = useState<'redo' | 'before' | 'reveal' | 'relearn'>('redo');
  const [picked, setPicked] = useState<string[]>([]);
  const [work, setWork] = useState<{ id: string; blob: Blob } | null>(null);
  const board = useRef<ScratchBoardHandle>(null);
  const [ink, setInk] = useState(false);
  const [cut, setCut] = useState<Blob | null>(null);
  const [boardSide, setBoardSide] = useState(() => localStorage.getItem('boardSide') === '1');
  const [usePhoto, setUsePhoto] = useState(false);
  const [rating, setRating] = useState<SelfRating>();
  const [recall, setRecall] = useState('');
  const [ai, setAi] = useState<{ correct: boolean; comment: string } | null>(null);
  const [aiBusy, setAiBusy] = useState('');
  const [result, setResult] = useState<boolean | null>(null);
  const [bioText, setBioText] = useState('');
  const [gramIn, setGramIn] = useState('');
  const [chain, setChain] = useState<BioChainOut | null>(null);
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

  // 同类题：从错题库找同知识点的另一道题；找不到就改成独立重做原题（已经隔了 ≥ 14 天）
  useEffect(() => {
    if (kind !== '同类题' || peer) return;
    let alive = true;
    findPeer(m, peerTried).then((p) => {
      if (!alive) return;
      if (p) setPeer(p);
      else {
        setPlanNote(peerTried.length ? '没有更多同知识点的题了，这次独立重做原题。' : '错题库里还没有同知识点的其他题，这次独立重做原题（离上次做对已经隔了 14 天以上）。');
        setKind('原题');
      }
    });
    return () => {
      alive = false;
    };
  }, [kind, peer, m, peerTried]);

  const isVariant = kind === '变式';
  /** 「同类题」验证时做的那道历史题；其他情况就是这道题本身 */
  const base = kind === '同类题' && peer ? peer : m;
  const stem = isVariant && variant ? variant.stem : base.stem.markdown;
  const options = isVariant ? variant?.options : base.stem.options;
  const figures = isVariant ? variant?.figures || [] : base.images.figures;
  const keyLetters = isVariant ? (variant && /^[A-H]+$/.test(variant.answer.replace(/[\s,，、]/g, '')) ? [...variant.answer.replace(/[\s,，、]/g, '')].sort() : undefined) : base.answerKey.choice;
  const autoJudge = !!options?.length && !!keyLetters?.length;
  /** 思路抽测：只写破题思路，不算完 */
  const idea = kind === '思路';
  /** 有机题：键线式 / 结构简式直接画在草稿板上 */
  /** 逆向消退：前面的步骤给出，只写最后 fadeK 步 */
  const fadeK = kind === '补全' ? m.fade || 1 : 0;
  const steps = fadeK ? solutionSteps(m.diagnosis?.fullSolution) : [];
  const given = steps.slice(0, Math.max(0, steps.length - fadeK));
  const fadeFocus = fadeK ? `前面的步骤已经给出，学生只需写最后 ${fadeK} 步（从「${steps[given.length]?.slice(0, 30) || ''}」开始）：只判这几步` : '';
  /** 英语语法填空卡：打字填空，自动判 */
  /** 打字填空、自动判：英语语法填空卡、课本挖空卡 */
  const gram = (!!m.microOf && m.subject === '英语') || !!m.tbCloze;
  const gramKey = gram ? (m.answerKey.markdown || '').split('\n')[0].trim() : '';
  const gramOk = gram && gramMatch(gramIn, gramKey);
  /** 生物非选择题：可以写下答案，看答案时按因果链采分点批改 */
  const bioChain = base.subject === '生物' && !autoJudge && !isVariant;
  const organic = track === '解题' && isOrganic(base, base.nodeIds.map((n) => nodePath(base.subject, n)).join(' '));
  const needPhoto = track === '解题' && !autoJudge && !idea;
  /** 复习聚焦只对原题有效（变式是新题，小问不一定对得上）；分段复习：没掌握的小问自动聚焦 */
  const ef = effectiveFocus(m);
  const onOriginal = kind === '原题' || kind === '抽查';
  const focus = onOriginal ? ef.focus : undefined;
  const paperRef = useRef<HTMLDivElement>(null);
  useEffect(() => markFocus(paperRef.current, focusParts(focus)), [focus, stem, phase]);
  /** 大题分段复习：这次每个小问对没对（只问这次要做的那几问） */
  const partScope = onOriginal && track === '解题' && !idea && !fadeK && ef.parts.length >= 2 ? (focusParts(focus).filter((p) => ef.parts.includes(p)).length ? focusParts(focus).filter((p) => ef.parts.includes(p)) : ef.parts) : [];
  const [partRight, setPartRight] = useState<Record<string, boolean>>({});
  /** 语法填空反向归类：填之前先判断这空考什么 */
  const gramEn = gram && !m.tbCloze && m.subject === '英语';
  const [gramGuess, setGramGuess] = useState<GramCat | ''>('');
  const [gCard, setGCard] = useState<GramCard | undefined>();
  useEffect(() => {
    if (gramEn && m.microOf) db.mistakes.get(m.microOf).then((p) => setGCard(gramCardOf(m, p)));
  }, [gramEn, m]);
  const gramRule = (m.answerKey.markdown || '').match(/规则[：:]\s*(.+)/)?.[1];
  const gramCat = gramEn ? gramCategory(gCard || { rule: gramRule, answer: gramKey }) : undefined;
  /** 阅读证据定位：看答案前先说答案依据在第几段 */
  const evid = m.subject === '英语' && !m.microOf && !!m.reading?.para && !isVariant;
  const [evPara, setEvPara] = useState('');
  /** 解题类重做时显示草稿板（拍照是备选） */
  const [chainBoard, setChainBoard] = useState(false);
  const showBoard = phase === 'redo' && ((track === '解题' && !usePhoto) || chainBoard);
  const doneRedo = async () => {
    // 草稿板上写过：把写的内容存成这次的做题过程（AI 判卷用）
    if (showBoard && ink && board.current) {
      const blob = await board.current.exportImage();
      if (blob) setWork({ id: await putImage(m.id, blob), blob });
    }
    setPhase('before');
  };
  const autoOk = autoJudge ? picked.join('') === keyLetters!.join('') : null;

  /** 变式题：题目疑有误 / 跳过换一题 */
  const dropVariant = async (why: '疑有误' | '换一题') => {
    await patchMistake(m.id, (x) => ({ ...x, variants: x.variants.filter((v) => v.createdAt !== variant?.createdAt), ...(why === '疑有误' ? { variantFlags: [...(x.variantFlags || []), variant?.stem.slice(0, 60) || ''] } : {}) }));
    setVariant(null);
    setPicked([]);
    setWork(null);
    setInk(false);
    setPhase('redo');
    setVRetry((n) => n + 1);
  };

  /** 不出变式 / 不找同类题：以后这道题的最后一关是隔 14 天独立重做原题（现在已经隔够了，直接做原题） */
  const skipToDelay = async () => {
    await patchMistake(m.id, (x) => ({ ...x, variantPlan: 'delay' }));
    setVariant(null);
    setPeer(null);
    setPicked([]);
    setWork(null);
    setInk(false);
    setPhase('redo');
    setPlanNote('以后这道题不出变式：最后一关是隔 14 天独立重做原题。');
    setKind('原题');
  };

  const finish = async (correct: boolean) => {
    setResult(correct);
    if (partScope.length) {
      // 全对 = 这次做的几问都对；有错 = 只记点了「对」的那几问，点了「错」的拿掉
      const right = correct ? partScope : partScope.filter((p) => partRight[p] === true);
      const wrong = correct ? [] : partScope.filter((p) => partRight[p] === false || (partRight[p] === undefined && Object.keys(partRight).length === 0));
      const next = nextPartsDone(ef.parts, ef.done, right, wrong);
      if (JSON.stringify(next) !== JSON.stringify(m.partsDone)) await patchMistake(m.id, (x) => ({ ...x, partsDone: next }));
    }
    await record(m, kind, {
      correct,
      selfRating: rating,
      seconds: Math.round((Date.now() - t0.current) / 1000),
      workImage: work?.id,
      peerId: kind === '同类题' ? peer?.id : undefined,
      faded: fadeK || undefined,
      recall: recall.trim() || undefined,
      aiCheck: ai || undefined,
    });
    if (kind === '变式' && variant?.pid) await markVariantDone(m.id, variant.pid, correct, false);
    // 做错（或选了不会）：当场重学——看完解析，合上再回忆一遍核心句
    if (!correct || rating === '不会') setPhase('relearn');
    else onDone();
  };

  if (kind === '同类题' && !peer) return <Card title="同知识点的另一道题"><p className="muted">正在从错题库里找…</p></Card>;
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
      {kind === '思路' ? '⚡ 思路抽测' : kind === '补全' ? `🧩 补全最后 ${fadeK} 步` : kind === '变式' ? '变式题' : kind === '同类题' ? '同知识点的另一道题' : kind === '抽查' ? '长间隔抽查' : m.status === '待变式验证' ? '隔 14 天独立重做原题' : '原题重做'} <Badge tone="info">{track}</Badge>{' '}
      {isVariant && <Badge tone="info">{variant?.source && variant.source !== 'AI' ? `家长后台出的题（${variant.source === '家长' ? '手写' : variant.source}）` : 'AI 生成 · 答案已换路径校验'}</Badge>}
      {kind === '同类题' && peer && <Badge tone="info">错题库 · {peer.source.kind} {peer.source.date}</Badge>}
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
            <button className="ghost small" onClick={() => skipToDelay()} title="这道题以后都不出 AI 变式">
              不出变式，改成重做原题
            </button>
          </>
        ) : kind === '同类题' && peer && phase === 'redo' ? (
          <>
            <button className="ghost small" onClick={() => (setPeerTried((t) => [...t, peer.id]), setPeer(null))}>
              换一道
            </button>
            <button className="ghost small" onClick={() => skipToDelay()}>
              改成重做原题
            </button>
          </>
        ) : null
      }
    >
      <div className={showBoard && boardSide ? 'redo-side' : ''}>
      {planNote && <p className="small muted">{planNote}</p>}
      {focus && (
        <p className="focus-banner">
          🎯 这次只需要：<b>{focus}</b>
          {!m.reviewFocus && ef.done.length > 0 && <span className="muted small">（第{ef.done.map((p) => `(${p})`).join('')}问已掌握，分段复习）</span>}
        </p>
      )}
      <InkOverlay hint={isVariant ? undefined : m.subject === '英语' ? '长句用「/」断开：主干、从句、插入语各一段' : '圈出关键条件、隐含条件和问的是什么（圈画时点不了选项）'}>
      <div className="paper" ref={paperRef}>
        <QuestionView stem={stem} figures={figures} />
        {options?.length ? (
          <Options
            options={options}
            figures={figures}
            marks={
              phase !== 'redo' && phase !== 'before' && autoJudge
                ? (Object.fromEntries(options.map((_, i) => [i, keyLetters!.includes(LETTERS[i]) ? 'ok' : picked.includes(LETTERS[i]) ? 'bad' : undefined]).filter((x) => x[1])) as Record<number, 'ok' | 'bad'>)
                : (Object.fromEntries(picked.map((l) => [LETTERS.indexOf(l), 'sel'])) as Record<number, 'sel'>)
            }
          />
        ) : null}
      </div>
      </InkOverlay>

      {phase === 'redo' && idea && <IdeaTimer t0={t0.current} />}
      {phase === 'redo' && fadeK > 0 && (
        <div className="fade-given">
          <p className="small">
            <b>逆向补全</b>：这题连着错了两次，先不用从头做。下面是前 {given.length} 步，<b>接着写最后 {fadeK} 步</b>。做对一次就多写一步，直到能独立做完整题。
          </p>
          <FigMd text={given.join('\n')} figures={m.images.figures} />
          <p className="small muted">↓ 接下来 {fadeK} 步你来写</p>
        </div>
      )}
      {phase === 'redo' && (
        <div className="redo-work">
          <p className="muted small">
            {fadeK
              ? `在草稿板上接着写最后 ${fadeK} 步（前面的步骤不用抄）。`
              : organic && !idea
              ? '有机题直接在草稿板上画键线式或结构简式作答（不用打字），写完点「做完了」，看答案时可以让 AI 按图判。'
              : idea
              ? '不用算完：在草稿板上写第一步做什么、关键怎么转化（几何条件怎么翻译、设什么、构造什么），30 秒左右。写不出就点「做完了」直接看。'
              : track === '解题'
              ? autoJudge
                ? '在草稿板上算（或纸上），再点你选的答案。'
                : '在下面的草稿板上用笔完整重做一遍（必须全对才算对），也可以改成拍草稿纸。'
              : gram && m.tbCloze
              ? '在框里填出空里课本原文的词，再往下。'
              : gram
              ? '在框里填出空里该写的词（注意括号里提示词要变的形式），再往下。'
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
            <div className="row wrap" style={{ marginBottom: 8 }}>
              <div className="seg">
                <button className={!usePhoto ? 'on' : ''} onClick={() => setUsePhoto(false)}>
                  ✏️ 草稿板
                </button>
                <button className={usePhoto ? 'on' : ''} onClick={() => setUsePhoto(true)}>
                  📷 拍草稿纸
                </button>
              </div>
              {!usePhoto && (
                <button
                  className="ghost small"
                  onClick={() => {
                    localStorage.setItem('boardSide', boardSide ? '0' : '1');
                    setBoardSide(!boardSide);
                  }}
                >
                  {boardSide ? '草稿板放到题目下面' : '草稿板放到题目右边'}
                </button>
              )}
            </div>
          )}
          {showBoard && <ScratchBoard key={`b${vRetry}`} ref={board} onInk={setInk} onDone={doneRedo} doneDisabled={(autoJudge && !picked.length) || (needPhoto && !(usePhoto ? work : ink))} scaffold={m.subject === '物理' ? 'force' : chainBoard ? 'chain' : undefined} height={boardSide ? 'calc(100dvh - 260px)' : undefined} />}
          {showBoard && ink && (
            <button
              className="ghost small no-print"
              onClick={async () => {
                const b = await board.current?.exportImage();
                if (b) setCut(b);
              }}
            >
              ✂️ 草稿截一块进 Note
            </button>
          )}
          {cut && <CutToNote blob={cut} base={{ subject: m.subject, nodeIds: m.nodeIds, mistakeId: m.id, title: '草稿', source: mistakeSource(m) }} onClose={() => setCut(null)} />}
          {track === '解题' && usePhoto && (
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
                    const blob = await compressImage(f, 1400, 0.72);
                    setWork({ id: await putImage(m.id, blob), blob });
                  }}
                />
              </label>
              {work && <WorkPhoto id={work.id} />}
            </div>
          )}
          {gramEn && (
            <div className="row wrap small gram-guess">
              <span className="muted">先判断：这空考的是？</span>
              {GRAM_CATS.filter((c) => c !== '其他').map((c) => (
                <button key={c} className={`chip ${gramGuess === c ? 'on' : ''}`} onClick={() => setGramGuess(gramGuess === c ? '' : c)}>
                  {c}
                </button>
              ))}
            </div>
          )}
          {evid && (
            <label className="small row wrap">
              🔎 先定位：答案依据在原文第
              <input value={evPara} onChange={(e) => setEvPara(e.target.value)} aria-label="定位第几段" inputMode="numeric" style={{ width: 56 }} />
              段（选填，看答案时对照）
            </label>
          )}
          {gram && (
            <input className="gram-input" value={gramIn} onChange={(e) => setGramIn(e.target.value)} placeholder="填空" aria-label="填空" lang={m.subject === '英语' ? 'en' : 'zh'} autoCorrect="off" autoCapitalize="off" spellCheck={false} autoFocus />
          )}
          {bioChain && track === '背诵' && !chainBoard && (
            <button className="small" onClick={() => setChainBoard(true)}>
              🧬 画因果链框图（框里写原因 → 过程 → 结果）
            </button>
          )}
          {bioChain && (
            <label className="field">
              <span className="small">把答案写下来（选填；写了，看答案时可以按采分点批改。可以用 Apple Pencil 直接在框里写）</span>
              <textarea rows={3} value={bioText} onChange={(e) => setBioText(e.target.value)} placeholder="按「原因 → 机制 → 结果」写" aria-label="我的答案" autoCorrect="off" autoCapitalize="off" spellCheck={false} />
            </label>
          )}
          <div className="row">
            <button className="primary" disabled={(autoJudge && !picked.length) || (needPhoto && !(usePhoto ? work : ink)) || (gram && !gramIn.trim())} onClick={doneRedo}>
              做完了
            </button>
            {needPhoto && !(usePhoto ? work : ink) && <span className="muted small">{usePhoto ? '先拍草稿纸' : '先在草稿板上写'}</span>}
          </div>
        </div>
      )}
      </div>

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
          <h3>{idea ? '破题思路' : '答案'}</h3>
          {idea && !m.core?.keyStep && !m.altSolution?.quick && <p className="muted small">这道题还没有「关键第一步」，对照下面的答案和解析判断。</p>}
          {idea && m.altSolution?.quick && (
            <div className="idea-banner small">
              <b>考场快解：</b>
              <FigMd text={m.altSolution.quick} />
            </div>
          )}
          {isVariant ? (
            <>
              <p>
                <b>{variant!.answer}</b>
              </p>
              <FigMd text={variant!.solution} />
            </>
          ) : (
            <>
              <AnswerKey m={base} />
              {(base.answerKey.status === '稍后补' || phase === 'relearn' || fadeK > 0) && base.diagnosis && (
                <details open={phase === 'relearn' || fadeK > 0}>
                  <summary>{base.answerKey.status === '稍后补' ? 'AI 解析（未核对）' : '完整解析'}</summary>
                  <FigMd text={base.diagnosis.fullSolution} figures={base.images.figures} />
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
                    <FigMd text={m.core.keyStep} inline />
                  </div>
                )}
                {m.core.sketch && <SketchImg id={m.core.sketch} />}
              </div>
            </div>
          )}
          {!isVariant && kind !== '同类题' && m.diagnosis?.refute && <RefuteView r={m.diagnosis.refute} />}
          {!isVariant && m.triplet && <TripletQuiz t={m.triplet} seed={m.reviews.length} />}
          {m.experiment && <ExperimentView e={m.experiment} />}
          {m.reading && <ReadingView r={m.reading} tried={evid ? evPara : undefined} />}
          {!!m.reading?.pairs?.length && phase === 'reveal' && (
            <details className="pair-wrap" open>
              <summary className="small">🔁 同义替换双向练一练</summary>
              <PairDrill pairs={m.reading.pairs} seed={m.reviews.length} />
            </details>
          )}
          {base.subject === '生物' && !isVariant && (base.steps?.length ?? 0) >= 3 && phase === 'reveal' && <OrderQuiz steps={base.steps!} seed={base.reviews.length} title="🔀 过程排序：把步骤排回正确顺序" />}
          {gramEn && gramCat && (
            <p className="small">
              考点：<b>{gramCat}</b>
              {gramGuess && <span className={gramGuess === gramCat ? 'ok-text' : 'bad-text'}>（你判断的是「{gramGuess}」{gramGuess === gramCat ? ' ✓' : ' ✗'}）</span>}
            </p>
          )}
          {!!m.dimMissed?.length && <p className="small warn-text">上次漏掉的踩点维度：{m.dimMissed.join('、')}</p>}
          {!!m.traps?.length && <p className="small warn-text">上次掉进的陷阱：{m.traps.join('、')}</p>}
          {!!m.reflection?.causeCodes.length && <p className="small muted">当时的错因：{m.reflection.causeCodes.map(causeName).join('、')}</p>}
          <MistakeNoteShow mistakeId={m.id}>
            {(md) => (
              <details className="review-note" open>
                <summary>我的笔记 / 关键步骤</summary>
                <NoteView markdown={md} />
              </details>
            )}
          </MistakeNoteShow>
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
                      setAi(await checkRedo(m, work.blob, isVariant ? variant! : undefined, undefined, idea ? IDEA_FOCUS : fadeK ? fadeFocus : organic ? [focus, ORGANIC_FOCUS].filter(Boolean).join('；') : focus));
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
          {bioChain && (bioText.trim() || work) && (
            <div className="bio-chain">
              {bioText.trim() && (
                <p className="small">
                  <span className="muted">你写的：</span>
                  {bioText}
                </p>
              )}
              {!chain ? (
                <button
                  className="small"
                  disabled={!!aiBusy}
                  onClick={async () => {
                    setAiBusy('按采分点批改中…');
                    try {
                      const r = await gradeBioChain(base, { text: bioText, image: work?.blob });
                      setChain(r);
                      // 采分点就是拆好的过程步骤：存下来，以后复习可以打乱了排序
                      if (!base.steps?.length && r.points.length >= 3) await patchMistake(base.id, (x) => ({ ...x, steps: r.points.slice(0, 10).map((p) => p.text) }));
                      const hit = r.points.filter((p) => p.hit).length;
                      const miss = r.points.filter((p) => !p.hit).map((p) => p.text);
                      setAi({ correct: hit === r.points.length, comment: `采分点 ${hit}/${r.points.length}${miss.length ? `，缺：${miss.join('；')}` : ''}` });
                    } catch (e) {
                      setAi({ correct: false, comment: `批改失败：${explainError(e)}（自己判断就好）` });
                    } finally {
                      setAiBusy('');
                    }
                  }}
                >
                  {aiBusy || '🧬 按采分点批改'}
                </button>
              ) : (
                <>
                  <p className="small">
                    <b>
                      采分点 {chain.points.filter((p) => p.hit).length}/{chain.points.length}
                    </b>
                    <span className="muted">（按因果顺序）</span>
                  </p>
                  <ol className="chain-list">
                    {chain.points.map((p, i) => (
                      <li key={i} className={p.hit ? 'hit' : 'miss'}>
                        <span className="chain-mark">{p.hit ? '✓' : '✗'}</span> {p.text}
                        {!p.hit && p.note && <div className="small muted">{p.note}</div>}
                      </li>
                    ))}
                  </ol>
                  {chain.rewrite && (
                    <p className="small">
                      <b>规范答法：</b>
                      {chain.rewrite}
                    </p>
                  )}
                </>
              )}
            </div>
          )}
          {rating === '不会' ? (
            <div className="row">
              <button className="primary" onClick={() => finish(false)}>
                看完了，重学一遍
              </button>
            </div>
          ) : gram ? (
            <div className="row wrap">
              {gramOk ? <Badge tone="ok">填对了</Badge> : <Badge tone="bad">你填的是「{gramIn.trim()}」</Badge>}
              <button className="primary" onClick={() => finish(gramOk)}>
                {gramOk ? '下一题' : '看完了，重学一遍'}
              </button>
              {!gramOk && (
                <button className="ghost small" onClick={() => finish(true)} title="比如大小写、同义的写法">
                  其实也对
                </button>
              )}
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
            <>
            {partScope.length > 0 && (
              <div className="parts-result small">
                <span>分段记一下：这次每一问</span>
                {partScope.map((p) => (
                  <span key={p} className="seg">
                    <span className="muted"> ({p})</span>
                    <button className={partRight[p] === true ? 'on' : ''} onClick={() => setPartRight({ ...partRight, [p]: true })} aria-label={`第(${p})问对`}>
                      ✓
                    </button>
                    <button className={partRight[p] === false ? 'on' : ''} onClick={() => setPartRight({ ...partRight, [p]: false })} aria-label={`第(${p})问错`}>
                      ✗
                    </button>
                  </span>
                ))}
                <span className="muted">（做对的小问记成「已掌握」，以后只复习没掌握的）</span>
              </div>
            )}
            <div className="row wrap">
              <span>{idea ? '思路对上了吗？（第一步和关键转化）' : track === '解题' ? '全对了吗？（过程和答案都对）' : '答对了吗？'}</span>
              <button className="primary" onClick={() => finish(true)}>
                {idea ? '对上了' : track === '解题' ? '全对' : '对'}
              </button>
              <button onClick={() => finish(false)}>{idea ? '没想到' : track === '解题' ? '有错' : '错'}</button>
            </div>
            </>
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
          {!isVariant && kind !== '同类题' && canSpot(m) && (
            <details className="spot-wrap">
              <summary>🔍 先找茬：在我当时的错解上圈出错的那一步</summary>
              <SpotError m={m} />
            </details>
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
      <p className="muted small no-print">同一科连着做几道再换科；科内把容易混的题型交错排，先判断用哪种方法再动笔（交错练习记得更牢）。</p>
      {cur && cur.id === ids[i] && <ReviewItem key={cur.id} m={cur} onDone={() => setI(i + 1)} />}
    </div>
  );
}
