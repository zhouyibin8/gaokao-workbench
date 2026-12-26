import VariantWork from '../ui/VariantWork';
import BrowseDates, { useBrowseDates, inBrowseDates } from '../ui/BrowseDates';
import SourcePractice from '../ui/SourcePractice';
import { getNoteVariants, isNewVariant, isDueVariantReview } from '../lib/noteVariants';
import StudyExcerpt from '../ui/StudyExcerpt';
import { VariantTutor } from '../ui/Tutor';
/**
 * 变式待做（学生）：家长后台发来的变式题，可以自己找时间做，不用等复习排到。
 * - 选择题点选项即可交卷，大题提交照片或草稿板笔迹，交了才看答案；AI 对照答案看过程；自己判对错。
 * - 做错了自己选：和原题放一起（原题今天复习）/ 另记一道新错题（错因不一样）/ 两个都要。
 * - 做过的会同步给家长后台（家长能看到做没做、对没对）。
 */
import { useMemo, useRef, useState } from 'react';
import { Badge } from '../components';
import { mistakeTitle } from '../lib/kb';
import { alive, patchMistake, useImageURL, useLive } from '../lib/mistakes';
import { checkRedo } from '../lib/ai';
import { compressImage } from '../lib/image';
import { stackBlobs } from '../lib/imageproc';
import { explainError } from '../lib/llm';
import ScratchBoard, { type ScratchBoardHandle } from '../ui/ScratchBoard';
import { db } from '../lib/db';
import { markVariantDone, parentVariants, patchVariant, requeueOriginal, submitVariantWork } from '../lib/variantTodo';
import type { Mistake, Variant } from '../lib/types';
import QuestionView, { FigMd, LETTERS, Options } from '../ui/QuestionView';

const SUBS = ['数学', '物理', '化学', '生物', '英语', '语文'];
const day = (t: number) => new Date(t).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' });

export function VariantReviewPage({ go }: { go: (r: string) => void }) {
  const practice = useLive(getNoteVariants, []);
  const [just, setJust] = useState<Set<string>>(new Set());
  const due = (practice || []).filter(v => isDueVariantReview(v) || just.has(v.pid));
  return <div className="page">
    <div className="row wrap">
      <button onClick={() => go('list')}>返回错题库</button>
      <h1>旧变式复习</h1>
    </div>
    {practice && !due.length && <p className="muted">没有到期的旧变式。</p>}
    <ol className="vlist">{due.map((exercise, i) => <SourcePractice key={exercise.pid}
      exercise={exercise} number={i + 1} history={just.has(exercise.pid)}
      onDone={() => setJust(previous => new Set([...previous, exercise.pid]))} />)}</ol>
  </div>;
}

export default function VariantsPage({ go }: { go: (r: string) => void }) {
  const ms = useLive(async () => (await db.mistakes.toArray()).filter(alive), []);
  const dates = useBrowseDates('student-variants');
  const [tab, setTab] = useState<'待做' | '做过'>(() => localStorage.getItem('variants:wrong-only') === '1' ? '做过' : '待做');
  const [wrongOnly, setWrongOnly] = useState(() => localStorage.getItem('variants:wrong-only') === '1');
  const [sub, setSub] = useState('');
  const [just, setJust] = useState<Set<string>>(new Set());
  const practice = useLive(getNoteVariants, []) || [];
  const all = useMemo(() => (ms ? parentVariants(ms) : []), [ms]);
  if (!ms) return <p className="muted">加载中…</p>;
  const newCount = all.filter(({ v }) => isNewVariant(v)).length + practice.filter(isNewVariant).length;
  const todo = all.filter(({ v }) => isNewVariant(v) || just.has(v.pid!));
  const done = all.filter(({ v }) => v.doneAt);
  const visible = (v: Variant, subject: string) => (!sub || subject === sub) &&
    (tab !== '做过' || (!!v.doneAt && inBrowseDates(v.doneAt, dates) && (!wrongOnly || v.doneCorrect === false)));
  const cards = [
    ...practice.filter(v => (tab === '做过' || isNewVariant(v) || just.has(v.pid)) && visible(v, v.subject)).map(v => ({ v, m: undefined })),
    ...(tab === '待做' ? todo : done).filter(({ m, v }) => visible(v, m.subject)),
  ].sort((a, b) => tab === '做过' ? b.v.doneAt! - a.v.doneAt! : a.v.createdAt - b.v.createdAt);
  const rememberWrong = (value: boolean) => {
    setWrongOnly(value);
    localStorage.setItem('variants:wrong-only', value ? '1' : '0');
    if (value) setTab('做过');
  };
  const seen = (pid: string) => setJust(previous => new Set([...previous, pid]));
  const subs = SUBS.filter((s) => all.some((x) => x.m.subject === s) || practice.some(v => v.subject === s));
  return (
    <div className="page">
      <h1>
        变式待做 <span className="muted small">{newCount} 道</span>
      </h1>
      <div className="row wrap">
        <label className="check"><input type="checkbox" checked={tab === '做过' && wrongOnly} onChange={e => rememberWrong(e.target.checked)} />只看错题</label>
        {tab === '做过' && <BrowseDates range={dates} />}
        <div className="seg">
          <button className={tab === '待做' ? 'on' : ''} onClick={() => setTab('待做')}>
            待做（{newCount}）
          </button>
          <button className={tab === '做过' ? 'on' : ''} onClick={() => setTab('做过')}>
            做过（{done.length + practice.filter(v => v.doneAt).length}）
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
      {!cards.length && <p className="muted">{tab === '待做' ? '没有待做的新变式。' : dates.today ? '今天没有符合条件的变式。可切换到全部。' : '没有符合条件的已做变式。'}</p>}
      <ol className="vlist">
        {cards.map(({ m, v }, i) => m
          ? <VariantItem key={tab + ':' + v.pid} m={m} v={v} n={i + 1} go={go} onDone={() => seen(v.pid!)} />
          : <SourcePractice key={tab + ':' + v.pid} exercise={v as typeof practice[number]} number={i + 1}
              history={tab === '做过' || just.has(v.pid!)} onDone={() => seen(v.pid!)} />)}
      </ol>
    </div>
  );
}

/** 一张作答图（存进 images 表的） */
function WorkImg({ id }: { id: string }) {
  const url = useImageURL(id);
  return url ? <img src={url} alt="我的作答" className="work-photo" /> : null;
}

const FILED_TEXT = {
  原题: '记在原题下了，原题已经放进今天的复习。',
  新题: '另记成了一道新错题，去把错因复盘一下。',
  都要: '原题放进了今天的复习，也另记成了一道新错题。',
} as const;

function VariantItem({ m, v, n, go, onDone }: { m: Mistake; v: Variant; n: number; go: (r: string) => void; onDone: () => void }) {
  const [picked, setPicked] = useState<string[]>(v.myChoice || []);
  const [photos, setPhotos] = useState<{ blob: Blob; url: string }[]>([]);
  const [boardOn, setBoardOn] = useState(false);
  const [ink, setInk] = useState(false);
  const board = useRef<ScratchBoardHandle>(null);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [autoText, setAutoText] = useState(false);
  const submitted = !!v.work?.length || !!v.workText || !!v.myChoice?.length || !!v.doneAt;
  const isChoice = !!v.options?.length;
  const keyLetters = isChoice && /^[A-H]+$/.test(v.answer.replace(/[\s,，、]/g, '')) ? v.answer.replace(/[\s,，、]/g, '').split('') : null;
  const mine = v.myChoice || picked;
  const choiceRight = keyLetters ? mine.length === keyLetters.length && mine.every((l) => keyLetters.includes(l)) : null;
  const marks =
    submitted && keyLetters && v.options
      ? (Object.fromEntries(v.options.map((_, j) => [j, keyLetters.includes(LETTERS[j]) ? 'ok' : mine.includes(LETTERS[j]) ? 'bad' : undefined]).filter((x) => x[1])) as Record<number, 'ok' | 'bad'>)
      : (Object.fromEntries(picked.map((l) => [LETTERS.indexOf(l), 'sel'])) as Record<number, 'sel'>);

  /** AI 对照答案看过程 */
  const check = async () => {
    setBusy('AI 正在对照答案看你的过程…');
    setErr('');
    try {
      const bs = v.workText?.trim() ? [] : (await db.images.bulkGet(v.work || [])).flatMap(r => r ? [r.blob] : []);
      if (!bs.length && !v.workText?.trim()) throw new Error('作答图片不见了');
      const r = await checkRedo(m, v.workText?.trim() || await stackBlobs(bs), v);
      await patchVariant(m.id, v.pid!, { aiCheck: r });
    } catch (e) {
      setErr(`AI 判卷没成功：${explainError(e)}。自己对照答案判断，或者稍后点「再让 AI 看一次」。`);
    } finally {
      setBusy('');
    }
  };
  const submit = async () => {
    const blobs = photos.map((p) => p.blob);
    if (boardOn && board.current?.hasInk()) {
      const b = await board.current.exportImage();
      if (b) blobs.push(b);
    }
    if (isChoice ? !picked.length : !blobs.length) return;
    setBusy('正在保存作答…');
    setErr('');
    try {
      await db.transaction('rw', db.mistakes, db.images, () =>
        submitVariantWork(m.id, v.pid!, blobs, isChoice ? picked : undefined));
      onDone();
      photos.forEach(p => URL.revokeObjectURL(p.url));
      setPhotos([]);
      setBoardOn(false);
      if (blobs.length && !isChoice) setAutoText(true);
    } catch (error) {
      setErr('作答未保存：' + explainError(error));
    } finally { setBusy(''); }
  };
  const file = async (how: '原题' | '新题' | '都要') => {
    setBusy('记下来…');
    try {
      if (how !== '新题') await requeueOriginal(m.id);
      if (how !== '原题') { go('variant-entry/' + v.pid); return; }
      await patchVariant(m.id, v.pid!, { filed: how });
    } finally {
      setBusy('');
    }
  };
  const recorded = useLive(() => db.mistakes.get('variant-' + v.pid), [v.pid]);
  const canSubmit = isChoice ? picked.length > 0 : photos.length > 0 || (boardOn && ink);

  return (
    <li className="vitem card">
      {/* 做之前不给任何提示（原题是哪道、考什么都不显示），交了才出来 */}
      {submitted ? (
        <div className="row wrap small" style={{ justifyContent: 'space-between' }}>
          <span className="muted">
            {n}. {m.subject} · 原题：<FigMd text={mistakeTitle(m)} inline />
          </span>
          <span className="row">
            {v.doneAt && <Badge tone={v.doneCorrect === false ? 'bad' : 'ok'}>{v.doneCorrect === undefined ? '已交卷' : v.doneCorrect ? '✓ 做对' : '✗ 做错'} · {day(v.doneAt)}</Badge>}
            <a href={`#/m/${m.id}`} className="small">
              看原题
            </a>
          </span>
        </div>
      ) : (
        <div className="small muted">{n}.</div>
      )}
      <QuestionView stem={v.stem} figures={v.figures} />
      {v.options?.length ? <Options options={v.options} figures={v.figures} marks={marks} /> : null}

      {!submitted && (
        <div className="vwork">
          {isChoice && (
            <div className="row wrap">
              <span className="small">我选：</span>
              {v.options!.map((_, j) => (
                <button
                  key={j}
                  className={picked.includes(LETTERS[j]) ? 'primary' : ''}
                  // 单选多选都能点多个（不提示是不是多选）
                  onClick={() => setPicked((p) => (p.includes(LETTERS[j]) ? p.filter((x) => x !== LETTERS[j]) : [...p, LETTERS[j]].sort()))}
                >
                  {LETTERS[j]}
                </button>
              ))}
            </div>
          )}
          <div className="row wrap">
            <label className="btn-like">
              📷 {photos.length ? '再加一张' : '拍照 / 选图片'}
              <input
                type="file"
                accept="image/*"
                multiple
                hidden
                aria-label="上传作答"
                onChange={async (e) => {
                  const fs = [...(e.target.files || [])];
                  e.target.value = '';
                  const add: { blob: Blob; url: string }[] = [];
                  for (const f of fs) {
                    const blob = await compressImage(f, 2000);
                    add.push({ blob, url: URL.createObjectURL(blob) });
                  }
                  setPhotos((p) => [...p, ...add]);
                }}
              />
            </label>
            <button className={boardOn ? 'on' : ''} onClick={() => setBoardOn(!boardOn)}>
              ✍️ {boardOn ? '收起草稿板' : '在草稿板上写'}
            </button>
          </div>
          {photos.length > 0 && (
            <div className="row wrap">
              {photos.map((p, i) => (
                <figure key={p.url} className="pimg">
                  <img src={p.url} alt="" className="work-photo" />
                  <figcaption>
                    <button className="ghost link small" onClick={() => setPhotos(photos.filter((_, j) => j !== i))}>
                      去掉
                    </button>
                  </figcaption>
                </figure>
              ))}
            </div>
          )}
          {boardOn && <ScratchBoard ref={board} onInk={setInk} />}
          <div>
            <button className="primary" disabled={!canSubmit || !!busy} onClick={submit}>
              交卷
            </button>
            {err && <p role="alert">{err}</p>}
          </div>
        </div>
      )}

      {submitted && (
        <div className="vans">
          {!isChoice && <VariantWork ids={v.work || []} text={v.workText} auto={autoText} saveText={async (text, before) => {
            let saved = false;
            await patchMistake(m.id, current => ({ ...current, variants: current.variants.map(row => {
              if (row.pid !== v.pid || (row.work || []).join() !== (v.work || []).join() || row.workText !== before) return row;
              saved = true;
              return { ...row, workText: text };
            }) }));
            if (!saved) throw Error('作答已变化');
          }} />}
          {isChoice && v.work?.length ? (
            <div className="row wrap">
              {v.work.map((id) => (
                <div key={id}><WorkImg id={id} />{v.doneAt && <a className="small" href={'#/images?image=' + encodeURIComponent(id)}>管理作答照片</a>}</div>
              ))}
            </div>
          ) : null}
          {isChoice && !keyLetters && mine.length > 0 && <p>你选了 {mine.join('')}</p>}
          {keyLetters && mine.length > 0 && <p>{choiceRight ? `✓ 选对了（${mine.join('')}）` : `✗ 你选了 ${mine.join('')}，答案是 ${keyLetters.join('')}`}</p>}
          <p>
            <b>答案：</b>
            <FigMd text={v.answer} inline />
          </p>
          {v.solution && <StudyExcerpt mistake={m}><FigMd text={v.solution} /></StudyExcerpt>}
          <VariantTutor mistake={m} variant={v} />
          <div className="vai">
            {busy ? (
              <p className="small muted">{busy}</p>
            ) : v.aiCheck ? (
              <p className="small">
                🤖 {v.aiCheck.correct ? <Badge tone="ok">过程没问题</Badge> : <Badge tone="warn">过程有问题</Badge>} <FigMd text={v.aiCheck.comment} inline />
              </p>
            ) : null}
            {err && <p className="small">{err}</p>}
            {!busy && (v.work?.length || v.workText?.trim()) ? (
              <button className="ghost small" onClick={() => check()}>
                {v.aiCheck ? '再让 AI 看一次' : '让 AI 看过程'}
              </button>
            ) : null}
          </div>
          {m.core?.text && <p className="small">💡 原题的一句话：{m.core.text}</p>}

          {!v.doneAt && (
            <div className="row wrap">
              <span className="small">对照答案和过程，这道：</span>
              <button className="primary" onClick={() => markVariantDone(m.id, v.pid!, true, false)}>
                做对了
              </button>
              <button onClick={() => markVariantDone(m.id, v.pid!, false, false)}>做错了</button>
            </div>
          )}
          {v.doneAt && v.doneCorrect === false && !v.filed && !recorded && (
            <div className="vfile">
              <b>加入错题本？</b>
              <p className="small muted">错的地方和原题一样，就记在原题下；是新的问题（别的知识点、别的坑），就另记一道新错题。</p>
              <div className="row wrap">
                <button disabled={!!busy} onClick={() => file('原题')}>
                  📎 和原题放一起
                </button>
                <button disabled={!!busy} onClick={() => file('新题')}>
                  加入错题本
                </button>
                <button disabled={!!busy} onClick={() => file('都要')}>
                  两个都要
                </button>
              </div>
            </div>
          )}
          {recorded && <a href={'#/m/' + recorded.id}>查看已录入的错题</a>}
          {v.filed && (
            <p className="small">
              {FILED_TEXT[v.filed]}{' '}
              {v.spawned && (
                <a href={`#/m/${v.spawned}`}>
                  去复盘新错题 →
                </a>
              )}
            </p>
          )}
          <div className="row small">
            {v.doneAt && (
              <button
                className="ghost"
                onClick={() => {
                  setPicked([]);
                  markVariantDone(m.id, v.pid!, null);
                }}
              >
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
            {(v.filed === '原题' || v.filed === '都要') && (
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
