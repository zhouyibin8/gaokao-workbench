import { skipReflection } from '../lib/reflection';
import MistakePhotos from '../ui/MistakePhotos';
import QuestionUnderstanding from '../ui/QuestionUnderstanding';
import StudyExcerpt from '../ui/StudyExcerpt';
import { VariantTutor } from '../ui/Tutor';
import {answerOrigin} from '../lib/entryAnswers';
import {sourceLabel} from '../lib/variantDisplay';
import Tutor,{tutorContext} from "../ui/Tutor";
/**
 * 错题详情 + 复盘与诊断（SPEC 4.3）。
 * 顺序：学生先复盘（选错因 + 写一句反思）→ AI 诊断 → 先看「错在哪一步」和「你的判断 vs AI」→
 * 依次点开 提示1 → 提示2 → 完整解析 → 确认「核心一句话」→ 完成复盘，进入巩固中。
 */
import { useState } from 'react';
import { Badge, Card } from '../components';
import { db } from '../lib/db';
import { diagnose } from '../lib/ai';
import { causeName, causesFor, customCause, parseCustomCause, recentCustomCauses, rememberCustomCauses } from '../lib/causes';
import { explainError } from '../lib/llm';
import { patchMistake, softDeleteMistake, useImageURL, useLive } from '../lib/mistakes';
import TbPageSheet from '../ui/TbPageSheet';
import InkOverlay from '../ui/InkOverlay';
import { intervalsFor, isLight, loadSettings, useSettings } from '../lib/settings';
import { afterReflection, bioChapterTrack, defaultTrack, figureDependent, TRACKS, trackOf, VARIANT_PLAN_LABEL, variantPlanOf, type Track } from '../lib/srs';
import type { Mistake } from '../lib/types';
import QuestionView, { FigMd } from '../ui/QuestionView';
import MistakeNoteCard from '../ui/MistakeNote';
import { NOTE_SEED, noteSeedFrom } from '../lib/notes';
import { useClipContext } from '../lib/clip';
import { coreClip, mistakeSource } from '../lib/clipBuilders';
import { ClipBtn, CutButton } from '../ui/Clip';
import ReviewFocusEditor from '../ui/ReviewFocus';
import { StepsEditor } from '../ui/OrderQuiz';
import { ChineseCard } from '../ui/ChineseExtras';
import SpotError, { canSpot } from '../ui/SpotError';
import { GramCardsCard, ReadingCard } from '../ui/EnglishExtras';
import { AltSolutionCard, ExperimentCard, FlowCardsCard, IdeaDrillToggle, McqCard, RefuteView, TripletCard } from '../ui/SolveExtras';
import CoreSentenceCard, { CitationCheck, Sources, useBioNeedsCheck } from '../ui/CoreSentence';
import { nodePath } from '../ui/NodePicker';
import { LookupArea } from '../ui/Lookup';
import { causesAgree, diagnosisImages, toDiagnosis, useEntryDiagnosis } from '../lib/entryJobs';
import { typeLabel } from '../lib/qtypes';

export const STATUS_TONE: Record<Mistake['status'], 'warn' | 'info' | 'ok' | 'neutral'> = { 待复盘: 'warn', 巩固中: 'info', 待变式验证: 'info', 已掌握: 'ok' };

function Img({ id, alt }: { id?: string; alt: string }) {
  const url = useImageURL(id);
  return url ? <a href={url} target="_blank" rel="noreferrer" aria-label={'查看' + alt}>
    <img className="ref-img" src={url} alt={alt} />
  </a> : null;
}

const RATING_LABEL: Record<string, string> = { 会: '有把握', 半会: '不太确定', 不会: '不会' };
function WorkThumb({ id }: { id: string }) {
  const url = useImageURL(id);
  const [big, setBig] = useState(false);
  if (!url) return null;
  return (
    <>
      <img src={url} alt="重做过程" className="work-thumb" onClick={() => setBig(true)} />
      {big && (
        <div className="sheet-backdrop" onClick={() => setBig(false)}>
          <img src={url} alt="重做过程" className="work-big" />
        </div>
      )}
    </>
  );
}

export function AnswerKey({ m }: { m: Mistake }) {
  if (m.answerKey.status === '稍后补') return <p className="muted">还没有录入标准答案（稍后补）。</p>;
  return (
    <div>
      <small>{answerOrigin(m.answerKey)}</small>
      {m.answerKey.choice?.length ? <p>答案：<b>{m.answerKey.choice.join('')}</b></p> : null}
      {m.answerKey.markdown && <FigMd text={m.answerKey.markdown} figures={m.images.figures} />}
    </div>
  );
}

function CustomCause({ group, onAdd }: { group: string; onAdd: (code: string) => void }) {
  const [open, setOpen] = useState(false);
  const [t, setT] = useState('');
  if (!open)
    return (
      <button className="chip ghost" onClick={() => setOpen(true)}>
        ＋自定义
      </button>
    );
  const add = () => {
    if (t.trim()) onAdd(customCause(group, t));
    setT('');
    setOpen(false);
  };
  return (
    <span className="row custom-cause">
      <input
        autoFocus
        value={t}
        placeholder="自己写，比如：没看清单位"
        maxLength={30}
        onChange={(e) => setT(e.target.value)}
        onKeyDown={(e) => e.key === 'Enter' && add()}
      />
      <button className="chip on" onClick={add} disabled={!t.trim()}>
        添加
      </button>
      <button className="chip ghost" onClick={() => setOpen(false)}>
        取消
      </button>
    </span>
  );
}

function Reflection({ m, onSaved }: { m: Mistake; onSaved?: () => void }) {
  // 录题时做过 AI 诊断的，错因先替她预选好，她可以改
  const preset = !m.reflection && !!m.diagnosis?.atEntry && m.diagnosis.causeCodes.length > 0;
  const [codes, setCodes] = useState<string[]>(m.reflection?.causeCodes || (preset ? m.diagnosis!.causeCodes : []));
  const [recent, setRecent] = useState(recentCustomCauses);
  const [summary, setSummary] = useState(m.reflection?.nextTime || '');
  const toggle = (c: string) => setCodes((cur) => (cur.includes(c) ? cur.filter((x) => x !== c) : cur.length >= 2 ? [cur[1], c] : [...cur, c]));
  const good = m.outcome === '好题';
  const ok = good || codes.length > 0;
  return (
    <Card title="① 先自己复盘">
      <p className="muted small">
        {good ? '好题：错因可以不选，' : '选 1–2 个错因（每类最后可以「＋自定义」自己写），'}想写的话再用一句话总结（可以不写）。提交后才能看 AI 的提示和解析。
      </p>
      {preset && <p className="small"><Badge tone="info">AI 预选</Badge> 根据做题痕迹预选了错因，不对就点掉、换成你自己的判断。</p>}
      {causesFor(m.subject).map((g) => {
        const custom = [...new Set([...codes, ...recent])].filter((c) => parseCustomCause(c)?.group === g.code);
        return (
          <div key={g.code} className="cause-g">
            <span className="muted small">{g.name}</span>
            <div className="row wrap">
              {g.items.map((i) => (
                <button key={i.code} className={`chip ${codes.includes(i.code) ? 'on' : ''}`} onClick={() => toggle(i.code)}>
                  {i.name}
                </button>
              ))}
              {custom.map((c) => (
                <button key={c} className={`chip custom ${codes.includes(c) ? 'on' : ''}`} onClick={() => toggle(c)}>
                  ✎ {causeName(c)}
                </button>
              ))}
              <CustomCause
                group={g.code}
                onAdd={(c) => {
                  setRecent((r) => (r.includes(c) ? r : [c, ...r]));
                  if (!codes.includes(c)) toggle(c);
                }}
              />
            </div>
          </div>
        );
      })}
      <div className="row wrap" style={{ marginTop: 12 }}>
        <span className="muted">一句话总结（可选）</span>
        <input
          className="summary-input"
          value={summary}
          maxLength={80}
          placeholder="比如：斜面题先分解重力"
          onChange={(e) => setSummary(e.target.value)}
          style={{ flex: 1, minWidth: 200 }}
        />
      </div>
      <div className="row" style={{ marginTop: 12 }}>
        <button
          className="primary"
          disabled={!ok}
          onClick={async () => {
            rememberCustomCauses(codes);
            await patchMistake(m.id, (x) => ({
              ...x,
              reflectionSkippedAt: undefined,
              reflection: { causeCodes: codes, nextTime: summary.trim(), at: Date.now() },
              // 录题时的诊断：等她自己判断完再算「一致 / 不一致」
              diagnosis: x.diagnosis ? { ...x.diagnosis, agreesWithStudent: causesAgree(x.diagnosis.causeCodes, codes, x.diagnosis.agreesWithStudent) } : x.diagnosis,
            }));
            onSaved?.();
          }}
        >
          提交复盘
        </button>
      </div>
    </Card>
  );
}

function DiagnosisCard({ m }: { m: Mistake }) {
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [err, setErr] = useState('');
  const d = m.diagnosis;
  const bio = m.subject === '生物';

  const entry = useEntryDiagnosis(m.id);
  const needCheck = useBioNeedsCheck(d ? [d.errorStep, ...d.hints, d.fullSolution].join('\n') : '', bio && !!d);
  const run = async () => {
    setBusy(true);
    setErr('');
    setProgress(0);
    try {
      const { out, sources } = await diagnose(m, await diagnosisImages(m), { onProgress: setProgress });
      await patchMistake(m.id, (x) => ({ ...x, diagnosis: toDiagnosis(x, out, sources), hintLevelViewed: 0 }));
    } catch (e) {
      setErr(explainError(e));
    } finally {
      setBusy(false);
    }
  };

  if (!d) {
    if (entry.running)
      return (
        <Card title="② AI 诊断">
          <p className="muted">录题时开始的 AI 诊断还在进行，好了会自动显示在这里…</p>
        </Card>
      );
    return (
      <Card title="② AI 诊断">
        {entry.error && <p className="err">录题时的诊断没成功：{entry.error}</p>}
        <p className="muted small">{bio ? '生物题会先查人教版课本原文（导入了课本包就查本机课本，否则联网搜索），再诊断；结论要你对照课本核对。' : 'AI 会独立判断你错在哪一步、错因是什么。'}</p>
        <button className="primary" disabled={busy} onClick={run}>
          {busy ? (progress ? `诊断中…（已收到 ${progress} 字）` : bio ? '查课本中…' : '诊断中…') : '开始诊断'}
        </button>
        {err && <p className="err">{err}</p>}
      </Card>
    );
  }

  const mine = m.reflection?.causeCodes || [];
  const level = m.hintLevelViewed;
  const view = (n: 1 | 2 | 3) => patchMistake(m.id, (x) => ({ ...x, hintLevelViewed: Math.max(x.hintLevelViewed, n) as Mistake['hintLevelViewed'] }));
  return (
    <Card title="② AI 诊断" actions={<button className="ghost small" disabled={busy} onClick={run}>{busy ? '重新诊断中…' : '重新诊断'}</button>}>
      {err && <p className="err">{err}</p>}
      {d.hadAnswerKey === false && m.answerKey.status === '已录入' && (
        <p className="warnbox small">AI 诊断时还没有标准答案，现在已经录入了，建议点右上角「重新诊断」。</p>
      )}
      {d.suspectAnswerKey && <p className="warnbox">AI 怀疑标准答案可能有误，请核对答案来源（以你录入的答案为准）。</p>}
      <h3>错在哪一步</h3>
      <blockquote className="quote">
        <FigMd text={d.errorStep || '（未定位）'} inline />
      </blockquote>
      <h3>你的判断 vs AI 的判断</h3>
      <div className={`vs ${d.agreesWithStudent ? '' : 'differ'}`}>
        <div>
          <span className="muted small">你</span>
          <div>{mine.map(causeName).join('、') || '—'}</div>
        </div>
        <div>
          <span className="muted small">AI</span>
          <div>{d.causeCodes.map(causeName).join('、') || '—'}</div>
        </div>
      </div>
      <p className="small">{d.reason}</p>
      {!d.agreesWithStudent && <p className="warnbox small">判断不一致：再想一想，可以回到上面改你的错因。</p>}

      <h3>提示与解析</h3>
      <div className="hints">
        {level >= 1 ? (
          <div className="hint">
            <b>提示 1</b> <FigMd text={d.hints[0]} inline />
          </div>
        ) : (
          <button onClick={() => view(1)}>看提示 1（方向）</button>
        )}
        {level >= 2 ? (
          <div className="hint">
            <b>提示 2</b> <FigMd text={d.hints[1]} inline />
          </div>
        ) : (
          level >= 1 && <button onClick={() => view(2)}>看提示 2（关键步骤）</button>
        )}
        {level >= 3 ? (
          <div className="hint full">
            <b>完整解析</b>
            <StudyExcerpt mistake={m}><FigMd text={d.fullSolution} figures={m.images.figures} /></StudyExcerpt>
            {bio && <CitationCheck text={d.fullSolution + d.hints.join('')} />}
          </div>
        ) : (
          level >= 2 && <button onClick={() => view(3)}>看完整解析</button>
        )}
      </div>
      {level >= 3 && d.refute && (
        <>
          <h3>纠正直觉</h3>
          <RefuteView r={d.refute} />
        </>
      )}
      {bio && (
        <>
          <Sources sources={d.sources} />
          {needCheck && (
            <label className="check">
              <input type="checkbox" checked={!!d.checkedByStudent} onChange={(e) => patchMistake(m.id, (x) => ({ ...x, diagnosis: { ...x.diagnosis!, checkedByStudent: e.target.checked } }))} />
              我已对照课本核对过诊断里的知识点
              <span className="muted small">（有出处没对上课本原文，或这次走的是联网搜索）</span>
            </label>
          )}
        </>
      )}
    </Card>
  );
}

/** 复盘前只告诉她 AI 诊断好了没有，不露结论（先思考，后提示） */
function EntryStatus({ m }: { m: Mistake }) {
  const e = useEntryDiagnosis(m.id);
  if (e.running) return <p className="muted small">AI 诊断进行中…复盘提交后就能看提示和解析。</p>;
  if (m.diagnosis) return <p className="muted small">AI 诊断已完成，复盘提交后可以看。</p>;
  return null;
}

/** 流程题拆出来的微卡片：只看卡片内容和复习记录，改内容回原题改 */
/** 用到这道题的 Notes，以及「用这道题生成 Note」（预填主题、分类，同一专题的错题一起勾上） */
function NotesFromMistake({ m, go }: { m: Mistake; go: (r: string) => void }) {
  // 用它起草的，或者摘录 / 导入过它的笔记（正文里有回到这道题的链接）
  const notes = useLive(() => db.notes.filter((n) => n.mistakeId !== m.id && (!!n.fromMistakes?.includes(m.id) || n.markdown.includes(`(#/m/${m.id})`))).toArray(), [m.id]);
  const seed = noteSeedFrom(m);
  return (
    <Card title="📚 专题归纳 Notes">
      {notes?.length ? (
        <ul className="plain">
          {notes.map((n) => (
            <li key={n.id}>
              <button className="ghost krow" onClick={() => go(`note/${n.id}`)}>
                <b>{n.title}</b> <span className="muted small">{n.category} · {n.status}</span>
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted small">这道题的核心一句话和上面的笔记，在 Notes 知识库里就是一篇（挂在这道题的知识点下）。想把同一专题的好几道题归纳成一篇，用下面的按钮让 AI 起草，再自己改。</p>
      )}
      <button
        onClick={() => {
          sessionStorage.setItem(NOTE_SEED, JSON.stringify(seed));
          go('notes');
        }}
      >
        ✨ 用这道题生成 Note{seed.topic ? `（${seed.topic}）` : ''}
      </button>
    </Card>
  );
}

function MicroCardView({ m, go }: { m: Mistake; go: (r: string) => void }) {
  const [tb, setTb] = useState(false);
  return (
    <div className="page">
      <div className="row wrap" style={{ justifyContent: 'space-between' }}>
        <h2>{m.tbCloze ? '课本挖空卡' : m.subject === '英语' ? '语法填空卡' : '流程微卡片'}</h2>
        {m.tbCloze ? (
          <div className="row">
            <button onClick={() => setTb(true)}>📖 看课本原页</button>
            <button className="ghost danger" onClick={async () => confirm('删除这张挖空卡？') && (await softDeleteMistake(m.id), go('list'))}>
              删除
            </button>
          </div>
        ) : (
          <button onClick={() => go(`m/${m.microOf}`)}>← 回原题（在那里改卡片）</button>
        )}
      </div>
      {tb && m.tbCloze && <TbPageSheet bookId={m.tbCloze.bookId} pdf={m.tbCloze.pdf} onClose={() => setTb(false)} />}
      <p className="micro-banner small">{m.tbCloze ? `这张卡是在课本（${m.tbCloze.label}）里划线做的，每日复习时打字填空、自动判对错。` : m.subject === '英语' ? '这张卡是从一道语法填空题拆出来的，每日复习时打字填空、自动判对错，不用复盘、不出变式。' : '这张卡是从一道化学流程题拆出来的，按背诵方式复习（看条件 → 说目的 → 写方程式），不用复盘、不出变式。'}</p>
      <Card>
        <div className="paper">
          <QuestionView stem={m.stem.markdown} />
        </div>
      </Card>
      <Card title="答案">
        <AnswerKey m={m} />
      </Card>
      <Card title="复习记录" actions={<span className="muted small">下次复习：{new Date(m.srs.nextReviewAt).toLocaleDateString()}</span>}>
        {m.reviews.length ? (
          m.reviews.map((r) => (
            <p key={r.at} className="small">
              {new Date(r.at).toLocaleDateString()} · {r.correct ? <Badge tone="ok">对</Badge> : <Badge tone="bad">错</Badge>}
            </p>
          ))
        ) : (
          <p className="muted small">还没复习过。</p>
        )}
      </Card>
    </div>
  );
}

export default function MistakePage({ id, go }: { id: string; go: (r: string) => void }) {
  const m = useLive(() => db.mistakes.get(id), [id]);
  const settings = useSettings();
  const [editReflection, setEditReflection] = useState(false);

  // 在这一页划选、截图、📌 摘进 Note 时，带上这道题的出处和知识点
  useClipContext(m && !m.deletedAt ? { subject: m.subject, nodeIds: m.nodeIds, mistakeId: m.id, hint: noteSeedFrom(m).category, source: mistakeSource(m) } : null, [m?.id, m?.nodeIds?.join(), m?.deletedAt]);
  if (m === undefined) return <p className="muted">加载中…</p>;
  if (!m) return <p>这道题不存在或已删除。</p>;
  if (m.deletedAt)
    return (
      <div className="page">
        <p>这道题在回收站里（{new Date(m.deletedAt).toLocaleDateString()} 删除）。</p>
        <button onClick={() => go('trash')}>去回收站</button>
      </div>
    );

  if (m.microOf || m.tbCloze) return <MicroCardView m={m} go={go} />;

  const lightSubject = !!settings && isLight(m.subject, settings);
  /** 轻量科目里单独选了「仍加入每日复习」的题，按背诵方式复习，不出变式 */
  const light = lightSubject && !m.inReview;
  const track: Track = lightSubject ? '背诵' : trackOf(m);
  const finish = async (keepInReview = false) => {
    const s = await loadSettings();
    // 语文 / 英语轻量模式（SPEC 4.8）：复盘完就归档，不进复习队列；单题可以选「仍加入每日复习（不出变式）」
    if (isLight(m.subject, s) && !keepInReview) await patchMistake(m.id, (x) => ({ ...x, inReview: false, status: '已掌握', srs: { ...x.srs, nextReviewAt: Number.MAX_SAFE_INTEGER } }));
    else {
      const t: Track = isLight(m.subject, s) ? '背诵' : trackOf(m);
      await patchMistake(m.id, (x) => ({ ...x, ...(keepInReview ? { inReview: true, track: '背诵' as const } : {}), ...afterReflection(Date.now(), intervalsFor(s, t)) }));
    }
  };
  const setTrack = (t: Track) => patchMistake(m.id, (x) => ({ ...x, track: t === defaultTrack(x) ? undefined : t }));


  const reflected = !!m.reflection;
  const skipped = !!m.reflectionSkippedAt;
  return (
    <div className="page">
      <div className="row wrap" style={{ justifyContent: 'space-between' }}>
        <h1>
          {m.subject}错题 <Badge tone={STATUS_TONE[m.status]}>{light && m.srs.nextReviewAt === Number.MAX_SAFE_INTEGER && m.status !== '待复盘' ? '已归档' : m.status}</Badge>
        </h1>
        <div className="row">
          {m.status === '待复盘' && <button className="ghost" disabled={!settings}
            onClick={() => void skipReflection(m.id)}>跳过复盘</button>}
          <button onClick={() => go(`edit/${m.id}`)}>编辑</button>
          <button
            className="ghost danger"
            onClick={async () => {
              if (confirm('删除这道错题？（放进回收站，30 天内可以恢复）')) {
                await softDeleteMistake(m.id);
                go('list');
              }
            }}
          >
            删除
          </button>
        </div>
      </div>
      <p className="muted small">
        {m.source.kind} · {m.source.date} {m.source.note && `· ${m.source.note}`} · {m.outcome}
        {m.questionTypeId ? ` · ${typeLabel(m.questionTypeId)}` : ''}
        {m.difficulty ? ` · 难度 ${m.difficulty}` : ''}
        {m.fromVariant?.mistakeId && (
          <>
            {' · '}
            <a href={`#/m/${m.fromVariant.mistakeId}`}>看原来那道错题 →</a>
          </>
        )}
        {m.fromVariant?.sources?.map(source => <a key={source.kind + source.id} href={'#/' + (source.kind === 'note' ? 'note' : 'm') + '/' + source.id}> · {source.title}</a>)}
      </p>
      {m.nodeIds.length > 0 && (
        <div className="row wrap small">
          {m.nodeIds.map((n) => (
            <span key={n} className="chip">
              {nodePath(m.subject, n)}
            </span>
          ))}
        </div>
      )}

      <Card>
        {m.subject === '英语' ? (
          <LookupArea source="错题">
            <InkOverlay hint="长句用「/」断开：主干、从句、插入语各一段">
              <div className="paper">
                <QuestionView stem={m.stem.markdown} options={m.stem.options} figures={m.images.figures} />
              </div>
            </InkOverlay>
            <p className="muted small no-print">点单词查词，可以加入单词本；拖选几个词可以查短语。</p>
          </LookupArea>
        ) : (
          <InkOverlay hint="圈出关键条件、隐含条件和问的是什么">
            <div className="paper">
              <QuestionView stem={m.stem.markdown} options={m.stem.options} figures={m.images.figures} />
            </div>
          </InkOverlay>
        )}
        <MistakePhotos mistake={m} extraOnly />
        {!!m.images.photos.length && <details>
          <summary>从照片摘录到 Notes</summary>
          <div className="row wrap">
            {m.images.photos.map((p, i) => (
              <CutButton key={p} imageId={p} base={{}} label={m.images.photos.length > 1 ? `✂️ 从第 ${i + 1} 张截一块进 Note` : '✂️ 截一块进 Note'} />
            ))}
          </div>
        </details>}
      </Card>

      <div className="split">
        <Card title="我的解答">
          {m.myChoice?.length ? (
            <p>
              我选了：<b className={m.answerKey.choice?.length ? (m.answerKey.choice.join('') === m.myChoice.join('') ? 'ok-text' : 'bad-text') : ''}>{m.myChoice.join('')}</b>
            </p>
          ) : null}
          {m.myAnswerText ? <FigMd text={m.myAnswerText} /> : !m.myChoice?.length && <p className="muted">未作答</p>}
          {m.images.mine && (
            <details open>
              <summary>解答原图</summary>
              <Img id={m.images.mine} alt="我的解答" />
              <CutButton imageId={m.images.mine} base={{ title: '我的解答' }} />
            </details>
          )}
        </Card>
        <Card title="标准答案">
          <AnswerKey m={m} />
          {m.images.key && (
            <details open>
              <summary>答案原图</summary>
              <Img id={m.images.key} alt="答案" />
            </details>
          )}
        </Card>
      </div>

      <QuestionUnderstanding options={m.stem.options} value={m.understanding}
        onChange={understanding => patchMistake(m.id, x => ({ ...x, understanding }))} />
      <Tutor key={m.id} m={m} context={tutorContext(m)} figures={[...new Set([...m.images.figures,m.images.stem,m.images.mine,m.images.key].filter((x):x is string=>!!x))]} />
      <McqCard m={m} />
      <ChineseCard m={m} go={go} />
      <ReadingCard m={m} />
      <GramCardsCard m={m} go={go} />

      {skipped && !editReflection && <div className="row small">
        <span className="muted">结构化复盘可选</span>
        <button className="ghost" onClick={() => setEditReflection(true)}>{reflected ? '编辑复盘' : '补做复盘'}</button>
      </div>}
      {(editReflection || (!reflected && !skipped)) ? (
        <>
          <Reflection m={m} onSaved={() => setEditReflection(false)} />
          <EntryStatus m={m} />
        </>
      ) : reflected ? (
        <Card title="① 我的复盘">
          <p>
            {m.reflection!.causeCodes.map((c) => (
              <span key={c} className="chip on">
                {causeName(c)}
              </span>
            ))}
          </p>
          {m.reflection!.nextTime && <p>{m.reflection!.nextTime}</p>}
          {m.status === '待复盘' && (
            <button className="ghost small" onClick={() => patchMistake(m.id, (x) => ({ ...x, reflection: undefined }))}>
              改错因
            </button>
          )}
        </Card>
      ) : null}

      {m.sheetExplain && (
        <details className="card sheet-explain-saved">
          <summary>📄 整页批改时看过的讲解</summary>
          <StudyExcerpt mistake={m}><FigMd text={m.sheetExplain} figures={m.images.figures} /></StudyExcerpt>
        </details>
      )}
      {(reflected || (skipped && m.diagnosis)) && <DiagnosisCard m={m} />}
      {reflected && track === '解题' && canSpot(m) && m.reviews.length > 0 && (
        <details className="card spot-wrap">
          <summary>🔍 错解找茬：在我当时的错解上圈出错的那一步</summary>
          <SpotError m={m} />
        </details>
      )}

      <details className="card" open={m.core?.text ? true : undefined}>
        <summary>核心一句话（选填）</summary>
        <CoreSentenceCard key={`${m.core?.aiText ?? ''}|${m.core?.status ?? ''}`} m={m} />
        {m.core?.text && <ClipBtn make={() => coreClip(m)} label="核心一句话存进 Note" />}
      </details>

      {track === '解题' && (
        <Card title="🎯 复习聚焦（可选）">
          <ReviewFocusEditor m={m} />
          <IdeaDrillToggle m={m} />
        </Card>
      )}

      {reflected && track === '解题' && <AltSolutionCard m={m} />}
      {reflected && <ExperimentCard m={m} />}
      {reflected && <FlowCardsCard m={m} go={go} />}
      {reflected && <TripletCard m={m} />}
      {reflected && m.subject === '生物' && !m.microOf && (
        <details className="card" open={!!m.steps?.length}>
          <summary>
            <b>🔀 过程步骤（打乱排序复习）</b> {m.steps?.length ? <span className="muted small">{m.steps.length} 步</span> : <span className="muted small">生理过程题可以填</span>}
          </summary>
          <StepsEditor m={m} />
        </details>
      )}

      <Card title="📝 笔记 / 关键步骤">
        <MistakeNoteCard key={m.id} m={m} />
      </Card>

      <NotesFromMistake m={m} go={go} />

      {m.status === '待复盘' && (
        <div className="sticky-actions row wrap">
          <button className="primary" disabled={!reflected} onClick={() => finish(false)}>
            {lightSubject ? '完成复盘（归档）' : '完成复盘，开始巩固'}
          </button>
          {lightSubject && (
            <button disabled={!reflected} onClick={() => finish(true)} title="适合古诗文默写、文言实词、语法填空、读后续写好句">
              仍加入每日复习（不出变式）
            </button>
          )}
          <span className="muted small">
            {!reflected
              ? '先完成复盘'
              : lightSubject
                ? `${m.subject}是轻量模式：默认归档。默写、实词、语法填空、好句这类要背的，点「仍加入每日复习」`
                : `${track}：第一次复习在 ${settings ? intervalsFor(settings, track)[0] : ''} 天后`}
          </span>
        </div>
      )}

      {!lightSubject && (
        <div className="row wrap small track-pick">
          <span className="muted">复习方式</span>
          <div className="seg">
            {TRACKS.map((t) => (
              <button key={t} className={track === t ? 'on' : ''} onClick={() => setTrack(t)}>
                {t}
              </button>
            ))}
          </div>
          <span className="muted">
            {settings && `间隔 ${intervalsFor(settings, track).join(' → ')} 天 · `}{track === '解题' ? '重做并核对过程' : '回忆并核对要点'}
          </span>
          {m.subject === '生物' && !m.track && bioChapterTrack(m.nodeIds) && (
            <span className="muted">（按章节默认：遗传 → 解题；代谢、调节、免疫、生态 → 背诵）</span>
          )}
        </div>
      )}
      {lightSubject && m.status !== '待复盘' && (
        <div className="row wrap small track-pick">
          {m.inReview ? (
            <>
              <Badge tone="info">在每日复习里（背诵，不出变式）</Badge>
              <button className="ghost small" onClick={() => patchMistake(m.id, (x) => ({ ...x, inReview: false, status: '已掌握', srs: { ...x.srs, nextReviewAt: Number.MAX_SAFE_INTEGER } }))}>
                移出每日复习
              </button>
            </>
          ) : (
            <>
              <Badge>已归档</Badge>
              <button className="ghost small" onClick={() => finish(true)}>
                仍加入每日复习（不出变式）
              </button>
            </>
          )}
        </div>
      )}

      {m.status !== '待复盘' && !light && (
        <Card title="复习记录" actions={<span className="muted small">下次复习：{new Date(m.srs.nextReviewAt).toLocaleDateString()}</span>}>
          {m.reviews.length === 0 ? (
            <p className="muted">还没有复习过。</p>
          ) : (
            <ul className="plain">
              {m.reviews.map((r, i) => (
                <li key={i}>
                  {new Date(r.at).toLocaleDateString()} · {r.kind}
                  {r.track ? ` · ${r.track}` : ''} · {r.selfRating ? `${RATING_LABEL[r.selfRating]} · ` : ''}
                  {r.correct ? <Badge tone="ok">对</Badge> : <Badge tone="bad">错</Badge>}
                  {r.seconds ? <span className="muted small"> {r.seconds} 秒</span> : null}
                  {r.aiCheck && <span className="muted small"> · AI 判卷：{r.aiCheck.comment}</span>}
                  {r.workImage && <WorkThumb id={r.workImage} />}
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {m.status !== '待复盘' && !light && track === '解题' && (
        <Card title="掌握前的最后一关">
          <p className="muted small">原题连续做对后，用什么确认「真的会了」：</p>
          <div className="seg wrap" style={{ marginBottom: 8 }}>
            {(['ai', 'peer', 'delay'] as const).map((p) => (
              <button key={p} className={variantPlanOf(m) === p ? 'on' : ''} onClick={() => patchMistake(m.id, (x) => ({ ...x, variantPlan: p }))}>
                {VARIANT_PLAN_LABEL[p]}
              </button>
            ))}
          </div>
          <p className="muted small">
            {variantPlanOf(m) === 'ai'
              ? 'AI 改条件出一道新题，再换一种方法独立验算，两个答案一致才保留。'
              : variantPlanOf(m) === 'peer'
                ? '从错题库里找同一知识点的另一道题来做；找不到就改成隔 14 天独立重做原题。'
                : '不出新题：最后一次原题重做至少隔 14 天，独立做对就算掌握。'}
            {figureDependent(m) && ' 这道题依赖配图，默认用同知识点的题验证。'}
          </p>
          {variantPlanOf(m)==='ai' && !m.variantSkipped && !m.variants.length && <p>等待家长下发</p>}
          {m.variantSkipped && !m.variants.length && <p className="small muted">本题暂不生成变式，复习时用原题验证。</p>}
          {m.variants.map((v, i) => (
            <details key={i} className="variant">
              <summary>
                变式 {i + 1} <Badge tone="info">{v.source && v.source !== 'AI' ? `家长后台 · ${v.source === '家长' ? '手写' : sourceLabel(v.source)}` : 'AI 生成'}</Badge> {v.verified && !v.source && <Badge tone="ok">答案已独立校验</Badge>}{' '}
                {v.doneAt && <Badge tone={v.doneCorrect ? 'ok' : 'bad'}>{v.doneCorrect ? '做对' : '做错'} · {new Date(v.doneAt).toLocaleDateString('zh-CN')}</Badge>} <span className="small muted">{v.changed}</span>
              </summary>
              <div className="paper">
                <QuestionView stem={v.stem} options={v.options} figures={v.figures} />
              </div>
              <p>
                答案：<b>{v.answer}</b>
              </p>
              <StudyExcerpt mistake={m}><FigMd text={v.solution} /></StudyExcerpt>
              <VariantTutor mistake={m} variant={v} />
              {(v.work?.length || v.aiCheck) && (
                <div className="vans">
                  <b className="small">我的作答{v.myChoice?.length ? `（选 ${v.myChoice.join('')}）` : ''}</b>
                  <div className="row wrap">
                    {(v.work || []).map((id) => (
                      <Img key={id} id={id} alt="我的作答" />
                    ))}
                  </div>
                  {v.aiCheck && (
                    <p className="small">
                      🤖 {v.aiCheck.correct ? '过程没问题' : '过程有问题'}：<FigMd text={v.aiCheck.comment} inline />
                    </p>
                  )}
                </div>
              )}
              {v.spawned && (
                <p className="small">
                  这道变式另记成了新错题：<a href={`#/m/${v.spawned}`}>去看 →</a>
                </p>
              )}
            </details>
          ))}
        </Card>
      )}
      <p className="small muted">
        录入于 {new Date(m.createdAt).toLocaleString()} · 提示查看到第 {m.hintLevelViewed} 级
      </p>
    </div>
  );
}
