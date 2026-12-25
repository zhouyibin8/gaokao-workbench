import { rememberDetachments, removeUnusedEntryCaptures } from '../lib/originals';
/**
 * 一篇作文（SPEC 7.2–7.6）：拍照 → AI 原样转写 → 必须校对 → 逐句批注 + 估分 → 修改稿 → 两稿对比 → 打印批改版。
 */
import { Fragment, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Badge, Card } from '../components';
import { checkRewrite, gradeEssay, imitationTasks, transcribeEssay } from '../lib/ai';
import { db } from '../lib/db';
import {
  anchorAnnotations,
  annLabel,
  computeGrade,
  diffDrafts,
  essayLength,
  langOf,
  numbered,
  revisionParts,
  rubricFor,
  splitSentences,
  UNCLEAR,
  teacherCalibration,
} from '../lib/essay';
import { compressImage } from '../lib/image';
import { explainError } from '../lib/llm';
import { getImageBlob, putImage, useImageURL, useLive } from '../lib/mistakes';
import { ANN_TYPES, type Annotation, type AnnType, type Essay, type EssayDraft, type EssayPrompt } from '../lib/types';
import { LookupArea } from '../ui/Lookup';
import { ClipBtn } from '../ui/Clip';
import { openClip, useClipContext } from '../lib/clip';
import { annotationsClip, essaySource, essayTextClip, goodSentences, imitationMarkdown } from '../lib/clipBuilders';
import { createNote } from '../lib/clip';
import PhotoCropper from '../ui/PhotoCropper';
import { CONT_DIMS } from '../prompts/essay-grade';

async function patchDraft(id: string, idx: number, patch: Partial<EssayDraft>) {
  await db.essays.update(id, (e) => {
    Object.assign(e.drafts[idx], patch);
    e.updatedAt = Date.now();
  });
}

export default function EssayPage({ id, draftVersion, go }: { id: string; draftVersion?: number; go: (r: string) => void }) {
  const essay = useLive(() => db.essays.get(id), [id]);
  const prompt = useLive(() => (essay ? db.essayPrompts.get(essay.promptId) : undefined), [essay?.promptId]);
  const [idx, setIdx] = useState<number | null>(() => draftVersion ? Math.max(0, draftVersion - 1) : null);
  const ver = essay ? (idx === null || idx >= essay.drafts.length ? essay.drafts.length : idx + 1) : 0;
  // 在作文页划选摘录时带上出处
  useClipContext(essay ? { subject: essay.task === '语文作文' ? '语文' : '英语', hint: essay.task === '语文作文' ? '作文素材' : '写作素材', source: essaySource(essay, ver) } : null, [essay?.id, ver]);
  if (essay === undefined) return <p className="muted">加载中…</p>;
  if (!essay) return <p className="muted">这篇作文不存在。</p>;
  const cur = idx === null || idx >= essay.drafts.length ? essay.drafts.length - 1 : idx;
  const d = essay.drafts[cur];

  const newDraft = async () => {
    const last = essay.drafts[essay.drafts.length - 1];
    await db.essays.update(id, (e) => {
      e.drafts.push({ version: e.drafts.length + 1, images: [], title: last.title, transcript: last.transcript, confirmed: false, createdAt: Date.now() });
      e.updatedAt = Date.now();
    });
    setIdx(essay.drafts.length);
  };

  return (
    <div className="page essay-page">
      <div className="row wrap no-print" style={{ justifyContent: 'space-between' }}>
        <button className="ghost" onClick={() => go('essays')}>
          ← 作文
        </button>
        <div className="row">
          <button className="ghost small" onClick={() => go(`eprompt/${essay.promptId}`)}>
            看题目
          </button>
          <button
            className="ghost small danger"
            onClick={async () => {
              if (!confirm('删除这篇作文（所有稿）？')) return;
              await db.transaction('rw', db.essays, db.images, async () => {
                await db.images.where('mistakeId').equals(id).delete();
                await db.essays.delete(id);
              });
              go('essays');
            }}
          >
            删除
          </button>
        </div>
      </div>
      <h1>
        {prompt?.title || '作文'} <Badge>{essay.task}</Badge>
      </h1>
      {prompt?.text && (
        <details className="prompt-box">
          <summary>题目</summary>
          <p className="pre">{prompt.text}</p>
        </details>
      )}
      <div className="row wrap no-print draft-tabs">
        <div className="seg">
          {essay.drafts.map((x, i) => (
            <button key={x.version} className={i === cur ? 'on' : ''} onClick={() => setIdx(i)}>
              第 {x.version} 稿{x.grade ? ` · ${x.grade.total}` : ''}
            </button>
          ))}
        </div>
        {essay.drafts[essay.drafts.length - 1].grade && (
          <button onClick={newDraft} title="在上一稿基础上修改，或拍新稿">
            ＋ 修改稿
          </button>
        )}
      </div>
      <DraftView key={`${id}-${d.version}`} essay={essay} prompt={prompt || undefined} idx={cur} />
    </div>
  );
}

function DraftView({ essay, prompt, idx }: { essay: Essay; prompt?: EssayPrompt; idx: number }) {
  const d = essay.drafts[idx];
  const [editing, setEditing] = useState(!d.confirmed);
  if (editing) return <ProofStage essay={essay} idx={idx} onConfirmed={() => setEditing(false)} />;
  return <GradedStage essay={essay} prompt={prompt} idx={idx} onEdit={() => setEditing(true)} />;
}

// ---------------- ① 上传 + ② 校对 ----------------
function Thumb({ id, i, n, onMove, onRemove }: { id: string; i: number; n: number; onMove: (to: number) => void; onRemove: () => void }) {
  const url = useImageURL(id);
  return (
    <figure className="thumb">
      {url && <img src={url} alt={`第 ${i + 1} 页`} />}
      <figcaption className="row small">
        第 {i + 1} 页
        <button className="ghost small" disabled={i === 0} onClick={() => onMove(i - 1)} aria-label="前移">
          ◀
        </button>
        <button className="ghost small" disabled={i === n - 1} onClick={() => onMove(i + 1)} aria-label="后移">
          ▶
        </button>
      </figcaption>
      <button className="x" onClick={onRemove} aria-label="删除这页">
        ×
      </button>
    </figure>
  );
}

function PageImage({ id, i }: { id: string; i: number }) {
  const url = useImageURL(id);
  return url ? <img src={url} alt={`原稿第 ${i + 1} 页`} /> : null;
}

function ProofStage({ essay, idx, onConfirmed }: { essay: Essay; idx: number; onConfirmed: () => void }) {
  const d = essay.drafts[idx];
  const lang = langOf(essay.task);
  const [title, setTitle] = useState(d.title);
  const [text, setText] = useState(d.transcript);
  const [queue, setQueue] = useState<Blob[]>([]);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const [checked, setChecked] = useState(false);
  const ta = useRef<HTMLTextAreaElement>(null);
  const abort = useRef<AbortController | null>(null);

  // 自动保存（停笔 0.6 秒）
  useEffect(() => {
    if (title === d.title && text === d.transcript) return;
    const t = setTimeout(() => patchDraft(essay.id, idx, { title, transcript: text }), 600);
    return () => clearTimeout(t);
  }, [title, text]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => abort.current?.abort(), []);

  const unclear = (title + '\n' + text).split(UNCLEAR).length - 1;
  const len = essayLength(text, lang);
  const r = rubricFor(essay.task);
  const need = r.minLength || r.targetLength;

  const setImages = (images: string[]) => patchDraft(essay.id, idx, { images });
  const transcribe = async () => {
    const blobs = (await Promise.all(d.images.map(getImageBlob))).filter((b): b is Blob => !!b);
    if (!blobs.length) return;
    if (text.trim() && !confirm('用 AI 转写的结果替换现在的文字？')) return;
    abort.current = new AbortController();
    setBusy(`AI 转写 ${blobs.length} 页…（原样照抄，不改错）`);
    setErr('');
    try {
      const out = await transcribeEssay(blobs, essay.subject, abort.current.signal);
      setTitle(out.title);
      setText(out.text);
      setChecked(false);
    } catch (e) {
      setErr(explainError(e));
    } finally {
      setBusy('');
    }
  };

  const nextUnclear = () => {
    const el = ta.current;
    if (!el) return;
    let k = el.value.indexOf(UNCLEAR, el.selectionEnd);
    if (k < 0) k = el.value.indexOf(UNCLEAR);
    if (k < 0) return;
    el.focus();
    el.setSelectionRange(k, k + UNCLEAR.length);
    // 让选中处滚到可见：按行估算
    const line = el.value.slice(0, k).split('\n').length;
    el.scrollTop = Math.max(0, line * 28 - el.clientHeight / 2);
  };

  const canConfirm = !!text.trim() && unclear === 0 && (checked || !d.images.length) && !busy;
  const confirmIt = async () => {
    await patchDraft(essay.id, idx, { title: title.trim(), transcript: text.trim(), confirmed: true, sentences: undefined, annotations: undefined, grade: undefined });
    onConfirmed();
  };

  return (
    <>
      <Card title={`① 原稿（第 ${d.version} 稿）`}>
        {!!d.images.length && <label className="check"><input type="checkbox" checked={!!d.keepOriginalCapture} disabled={!!busy}
          onChange={e => void patchDraft(essay.id, idx, { keepOriginalCapture: e.target.checked })} />保留原稿照片</label>}
        <p className="muted small">拍手写稿，几页都行，按顺序排好；也可以不拍，直接在下面输入。</p>
        <div className="row wrap">
          <label className="btn">
            📷 拍 / 选照片
            <input
              type="file"
              accept="image/*"
              multiple
              hidden
              onChange={async (e) => {
                const fs = [...(e.target.files || [])];
                e.target.value = '';
                const bs = await Promise.all(fs.map((f) => compressImage(f)));
                setQueue((q) => [...q, ...bs]);
              }}
            />
          </label>
          <button className="primary" disabled={!d.images.length || !!busy} onClick={transcribe}>
            ✨ AI 转写
          </button>
          {busy && (
            <span className="muted">
              <span className="spinner" /> {busy}
              <button className="ghost small" onClick={() => abort.current?.abort()}>
                取消
              </button>
            </span>
          )}
        </div>
        {err && <p className="err">{err}</p>}
        {d.images.length > 0 && (
          <div className="thumbs">
            {d.images.map((im, i) => (
              <Thumb
                key={im}
                id={im}
                i={i}
                n={d.images.length}
                onMove={(to) => {
                  const a = [...d.images];
                  [a[i], a[to]] = [a[to], a[i]];
                  setImages(a);
                }}
                onRemove={() => setImages(d.images.filter((x) => x !== im))}
              />
            ))}
          </div>
        )}
      </Card>

      <Card title="② 校对（必须）" className="proof">
        <p className="muted small">
          AI 只照抄，不改错。请对照原稿逐句核对：看不清的地方 AI 写了 <b>{UNCLEAR}</b>，要改成你写的字。批改只看这里的文字。
        </p>
        <div className={d.images.length ? 'proof-grid' : ''}>
          {d.images.length > 0 && (
            <div className="proof-imgs">
              {d.images.map((im, i) => (
                <PageImage key={im} id={im} i={i} />
              ))}
            </div>
          )}
          <div className="proof-edit">
            <div className="field">
              <label>标题{lang === 'en' ? '（没有可不填）' : ''}</label>
              <input value={title} onChange={(e) => setTitle(e.target.value)} />
            </div>
            <div className="row wrap small proof-bar">
              <span className={unclear ? 'bad-text' : 'ok-text'}>{unclear ? `还有 ${unclear} 处 ${UNCLEAR}` : `没有 ${UNCLEAR}`}</span>
              {unclear > 0 && (
                <button className="small" onClick={nextUnclear}>
                  下一处 ↓
                </button>
              )}
              <span className="muted">
                {len} {lang === 'zh' ? '字' : '词'}
                {need ? `（${r.minLength ? '至少' : '建议'} ${need}）` : ''}
              </span>
            </div>
            <textarea ref={ta} className="proof-ta" lang={lang === 'en' ? 'en' : 'zh'} spellCheck={false} autoCorrect="off" autoCapitalize="off" rows={16} value={text} onChange={(e) => setText(e.target.value)} placeholder="AI 转写的文字会出现在这里，也可以直接输入。段落之间空一行。" />
            {unclear > 0 && (
              <div className="proof-preview">
                {text.split(UNCLEAR).map((p, i, a) => (
                  <Fragment key={i}>
                    {p}
                    {i < a.length - 1 && <mark className="unclear">{UNCLEAR}</mark>}
                  </Fragment>
                ))}
              </div>
            )}
          </div>
        </div>
        <div className="row wrap sticky-actions">
          {d.images.length > 0 && (
            <label className="check">
              <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} /> 我对照原图核对过
            </label>
          )}
          <button className="primary" disabled={!canConfirm} onClick={confirmIt}>
            确认文字，去批改
          </button>
          {!canConfirm && text.trim() && <span className="muted small">{unclear ? `先改完 ${unclear} 处 ${UNCLEAR}` : d.images.length && !checked ? '勾选「核对过」' : ''}</span>}
        </div>
      </Card>
      {queue.length > 0 && (
        <PhotoCropper
          key={queue.length}
          src={queue[0]}
          title={`裁剪作文第 ${d.images.length + 1} 页`}
          onCancel={() => setQueue((q) => q.slice(1))}
          onDone={async (b) => {
            setQueue((q) => q.slice(1));
            const im = await putImage(essay.id, b);
            const e = await db.essays.get(essay.id);
            if (e) await patchDraft(essay.id, idx, { images: [...e.drafts[idx].images, im] });
          }}
        />
      )}
    </>
  );
}

// ---------------- ③ 批改 ----------------
const TYPE_CLASS: Record<AnnType, string> = {
  错别字: 't-typo',
  病句: 't-grammar',
  标点: 't-punct',
  用词: 't-word',
  表达提升: 't-better',
  逻辑: 't-logic',
  偏题: 't-off',
  亮点: 't-good',
};

function GradedStage({ essay, prompt, idx, onEdit }: { essay: Essay; prompt?: EssayPrompt; idx: number; onEdit: () => void }) {
  const d = essay.drafts[idx];
  const lang = langOf(essay.task);
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  const abort = useRef<AbortController | null>(null);
  useEffect(() => () => abort.current?.abort(), []);

  const grade = async () => {
    abort.current = new AbortController();
    setErr('');
    setBusy('AI 正在逐句批改…');
    try {
      const sentences = splitSentences(d.transcript, lang);
      const teacher = teacherCalibration(await db.essays.toArray(), essay.task, essay.id);
      const out = await gradeEssay(essay.task, prompt?.text || '', d.title, numbered(sentences), {
        teacher,
        passage: prompt?.passage,
        openers: prompt?.openers,
        signal: abort.current.signal,
        onProgress: (n) => setBusy(`AI 正在逐句批改…已写 ${n} 字`),
      });
      const raw = out.annotations.filter((a) => (ANN_TYPES as string[]).includes(a.type)) as Annotation[];
      const annotations = anchorAnnotations(raw, sentences);
      const best = out.best && out.best.i >= 0 && out.best.i < sentences.length ? out.best : undefined;
      const g = computeGrade(essay.task, { ...out, best }, { title: d.title, text: d.transcript, annotations });
      if (abort.current?.signal.aborted) return;
      const removed = await db.transaction('rw', db.essays, db.kv, async () => {
        const saved = await db.essays.get(essay.id);
        const current = saved?.drafts[idx];
        if (!saved || !current?.confirmed || current.transcript !== d.transcript || current.title !== d.title)
          throw Error('作文文字已修改，请重新批改');
        const safe = !current.grade && !current.keepOriginalCapture && current.transcript.trim() &&
          !(current.title + '\n' + current.transcript).includes(UNCLEAR) &&
          current.images.join() === d.images.join();
        const photos = safe ? current.images : [];
        saved.drafts[idx] = { ...current, images: safe ? [] : current.images, sentences, annotations, grade: g };
        await db.essays.put({ ...saved, updatedAt: Date.now() });
        await rememberDetachments(photos.map(id => ({ id, record: essay.id, kind: 'essay', draftVersion: current.version })));
        return photos;
      });
      try { await removeUnusedEntryCaptures(essay.id, removed); } catch { /* The grade is saved; uncertain files remain. */ }
    } catch (e) {
      setErr(explainError(e));
    } finally {
      setBusy('');
    }
  };

  const prev = idx > 0 ? essay.drafts[idx - 1] : undefined;
  return (
    <>
      <div className="row wrap no-print">
        <button className="ghost small" onClick={onEdit} disabled={!!busy}>
          ✎ 改文字（回到校对）
        </button>
        {d.grade && (
          <>
            <button className="ghost small" onClick={grade} disabled={!!busy}>
              ↻ 重新批改
            </button>
            <button className="ghost small" onClick={() => window.print()}>
              🖨 打印批改版
            </button>
          </>
        )}
      </div>
      {d.grade && !!d.images.length && <details>
        <summary>原稿照片</summary>
        <div className="thumbs">{d.images.map((id, i) => <PageImage key={id} id={id} i={i} />)}</div>
      </details>}
      {!d.grade && (
        <Card title="③ 批改">
          {!!d.images.length && <label className="check"><input type="checkbox" checked={!!d.keepOriginalCapture} disabled={!!busy}
            onChange={e => void patchDraft(essay.id, idx, { keepOriginalCapture: e.target.checked })} />保留原稿照片</label>}
          {!!d.images.length && !d.keepOriginalCapture && <p className="small muted">校对完成且批改保存成功后，会清理多余原稿照片。</p>}
          <p className="muted small">AI 会逐句批注（错别字、病句、用词、表达提升、亮点…），按评分标准估分，给 3 条最该改的建议。约 1–2 分钟。</p>
          <div className="row">
            <button className="primary" disabled={!!busy} onClick={grade}>
              开始批改
            </button>
            {busy && (
              <span className="muted">
                <span className="spinner" /> {busy}
                <button className="ghost small" onClick={() => abort.current?.abort()}>
                  取消
                </button>
              </span>
            )}
          </div>
          {err && <p className="err">{err}</p>}
          <div className="paper essay-text">
            {d.title && <h2 className="essay-title">{d.title}</h2>}
            {d.transcript.split(/\n+/).map((p, i) => (
              <p key={i}>{p}</p>
            ))}
          </div>
        </Card>
      )}
      {busy && d.grade && (
        <p className="muted">
          <span className="spinner" /> {busy}
        </p>
      )}
      {err && d.grade && <p className="err">{err}</p>}
      {d.grade && d.sentences && (
        <>
          <div className="print-only print-head">
            {essay.task} · 第 {d.version} 稿 · {new Date(d.grade.at).toLocaleDateString()}
          </div>
          <ScoreCard essay={essay} d={d} />
          <Annotated d={d} lang={lang} essay={essay} />
          {prev?.grade && prev.confirmed && <CompareCard prev={prev} cur={d} lang={lang} />}
          <TeacherCard essay={essay} />
        </>
      )}
    </>
  );
}

function ScoreCard({ essay, d }: { essay: Essay; d: EssayDraft }) {
  const g = d.grade!;
  const r = rubricFor(essay.task);
  const lang = langOf(essay.task);
  const best = g.best && d.sentences?.[g.best.i];
  return (
    <Card title="AI 估分" className="score-card">
      <div className="row wrap score-top">
        <div className="score-big">
          {g.total}
          <small>/{g.max}</small>
        </div>
        {g.band && <Badge tone="info">{g.band}</Badge>}
        <span className="muted small">
          {g.length} {lang === 'zh' ? '字' : '词'}
          {r.minLength ? `（要求 ≥${r.minLength}）` : r.targetLength ? `（建议 ${r.targetLength} 左右）` : ''}
        </span>
      </div>
      {r.dims && (
        <table className="tbl score-tbl">
          <tbody>
            {r.dims.map((x) => (
              <tr key={x.key}>
                <th>{x.key}</th>
                <td>
                  {g.scores[x.key] ?? 0}/{x.max}
                </td>
                <td className="muted small">{x.desc}</td>
              </tr>
            ))}
            {g.deductions.map((x) => (
              <tr key={x.rule} className="bad-text">
                <th>扣分</th>
                <td>−{x.points}</td>
                <td className="small">{x.rule}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {essay.task === '读后续写' && CONT_DIMS.some((x) => g.scores[x.key] != null) && (
        <table className="tbl score-tbl">
          <tbody>
            {CONT_DIMS.map((x) => (
              <tr key={x.key}>
                <th>{x.key}</th>
                <td>{g.scores[x.key] ?? '—'}/5</td>
                <td className="small">{g.dimNotes?.[x.key] || <span className="muted">{x.desc}</span>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p>{g.overall}</p>
      {g.upgrades.length > 0 && (
        <>
          <h3>
            最该改的 {g.upgrades.length} 条 <ClipBtn make={() => essayTextClip(essay, d.version, '建议', g.upgrades.map((u) => `- ${u}`).join('\n'), false)} label="建议存进 Note" />
          </h3>
          <ol className="upgrades">
            {g.upgrades.map((u, i) => (
              <li key={i}>{u}</li>
            ))}
          </ol>
        </>
      )}
      {best && (
        <div className="best">
          <b>⭐ 最佳句子</b> <ClipBtn make={() => essayTextClip(essay, d.version, '最佳句子', `> ${best.text}\n\n${g.best!.why}`)} label="最佳句子存进 Note" />
          <blockquote>{best.text}</blockquote>
          <span className="muted small">{g.best!.why}</span>
        </div>
      )}
      <p className="muted small no-print">AI 估分只作参考，以老师打分为准。下面录入老师的分数，可以看 AI 估得准不准。</p>
    </Card>
  );
}

interface Marked {
  a: Annotation;
  no: number;
}

/** 一句话里批注的位置：按原文片段找，重叠的只取先出现的；original 为空的算整句 */
function layoutSentence(text: string, list: Marked[]) {
  const spans: { s: number; e: number; m: Marked }[] = [];
  const whole: Marked[] = [];
  for (const m of list) {
    if (!m.a.original) {
      whole.push(m);
      continue;
    }
    const s = text.indexOf(m.a.original);
    if (s < 0) {
      whole.push(m);
      continue;
    }
    const e = s + m.a.original.length;
    if (spans.some((x) => s < x.e && e > x.s)) {
      whole.push(m);
      continue;
    }
    spans.push({ s, e, m });
  }
  spans.sort((x, y) => x.s - y.s);
  return { spans, whole };
}

function Annotated({ d, lang, essay }: { d: EssayDraft; lang: 'zh' | 'en'; essay: Essay }) {
  const anns = d.annotations || [];
  const [off, setOff] = useState<Set<AnnType>>(new Set());
  const [open, setOpen] = useState<number | null>(null);
  // 批量摘录：勾几条，一次存进同一篇 Note
  const [batch, setBatch] = useState(false);
  const [picked, setPicked] = useState<Set<number>>(new Set());
  const clipAnns = (nos: number[]) => annotationsClip(essay, d.version, nos.map((no) => ({ a: anns[no - 1], no })));
  const present = ANN_TYPES.filter((t) => anns.some((a) => a.type === t));
  const marked: Marked[] = useMemo(() => anns.map((a, k) => ({ a, no: k + 1 })), [anns]);
  // 英语聚焦反馈（focused WCF）：默认只标最常错的 2 类，其余收起；一次改一两类错误比满篇红更有效
  const errKey = (a: Annotation) => a.grammar || a.type;
  const errCount = new Map<string, number>();
  for (const a of anns) if (a.type !== '亮点' && a.type !== '表达提升') errCount.set(errKey(a), (errCount.get(errKey(a)) || 0) + 1);
  const top2 = [...errCount.entries()].sort((x, y) => y[1] - x[1]).slice(0, 2).map(([k]) => k);
  const canFocus = lang === 'en' && errCount.size > 2;
  const [focus, setFocus] = useState(true);
  const focusing = canFocus && focus;
  const shown = marked.filter((m) => !off.has(m.a.type) && (!focusing || m.a.type === '亮点' || top2.includes(errKey(m.a))));
  const sentences = d.sentences || [];
  const paras = [...new Set(sentences.map((s) => s.para))];
  const bestI = d.grade?.best?.i;

  const marker = (m: Marked) => (
    <button key={`n${m.no}`} className={`ann-no ${TYPE_CLASS[m.a.type]} ${open === m.no ? 'on' : ''}`} onClick={() => setOpen(open === m.no ? null : m.no)} aria-label={`批注 ${m.no}`}>
      {m.no}
    </button>
  );
  const note = (m: Marked) => (
    <div key={m.no} className={`ann-note ${TYPE_CLASS[m.a.type]}`}>
      <span className="ann-tag">
        {batch && (
          <input
            type="checkbox"
            className="ann-pick no-print"
            aria-label={`摘录批注 ${m.no}`}
            checked={picked.has(m.no)}
            onChange={(e) => {
              const x = new Set(picked);
              if (e.target.checked) x.add(m.no);
              else x.delete(m.no);
              setPicked(x);
            }}
          />
        )}
        {m.no} {annLabel(m.a.type, lang)}
        {m.a.grammar ? ` · ${m.a.grammar}` : ''}
        {!batch && <ClipBtn make={() => clipAnns([m.no])} label={`批注 ${m.no} 存进 Note`} />}
      </span>
      {m.a.suggestion && m.a.type !== '亮点' && (
        <span className="ann-fix">
          <del>{m.a.original}</del> → <ins>{m.a.suggestion}</ins>
        </span>
      )}
      <span className="ann-c">{m.a.comment}</span>
      {m.a.type !== '亮点' && (open === m.no || m.a.rewrite) && <RewriteBox essay={essay} d={d} k={m.no - 1} lang={lang} />}
    </div>
  );

  const renderSentence = (i: number): ReactNode => {
    const text = sentences[i].text;
    const list = shown.filter((m) => m.a.i === i);
    const { spans, whole } = layoutSentence(text, list);
    const out: ReactNode[] = [];
    let at = 0;
    for (const { s, e, m } of spans) {
      if (s > at) out.push(text.slice(at, s));
      const rp = m.a.type !== '亮点' && m.a.suggestion ? revisionParts(text.slice(s, e), m.a) : null;
      out.push(
        <span key={`s${m.no}`} className={`ann ${TYPE_CLASS[m.a.type]}`}>
          {rp ? (
            <>
              <del>{rp.del}</del>
              <ins>{rp.ins}</ins>
            </>
          ) : (
            text.slice(s, e)
          )}
        </span>,
        marker(m),
      );
      at = e;
    }
    if (at < text.length) out.push(text.slice(at));
    const wholeCls = whole.map((m) => `whole ${TYPE_CLASS[m.a.type]}`).join(' ');
    return (
      <span key={i} className={`sent ${wholeCls} ${i === bestI ? 'best-s' : ''}`}>
        {out}
        {whole.map(marker)}
        {lang === 'en' ? ' ' : ''}
      </span>
    );
  };

  return (
    <Card title="逐句批注" className="ann-card">
      <div className="row wrap filters no-print">
        {present.map((t) => (
          <button
            key={t}
            className={`chip ${TYPE_CLASS[t]} ${off.has(t) ? '' : 'on'}`}
            onClick={() => {
              const n = new Set(off);
              if (n.has(t)) n.delete(t);
              else n.add(t);
              setOff(n);
            }}
          >
            {annLabel(t, lang)} {anns.filter((a) => a.type === t).length}
          </button>
        ))}
        {!anns.length && <span className="muted small">AI 没有给出批注。</span>}
        {canFocus && (
          <button className={`chip ${focusing ? 'on' : ''}`} onClick={() => setFocus(!focus)} title="一次只改最主要的两类错误">
            {focusing ? `🎯 聚焦：只看 ${top2.join('、')}（共 ${anns.length - shown.length} 条已收起，点开看全部）` : '🎯 只看最主要的 2 类错误'}
          </button>
        )}
        {anns.length > 0 && (
          <button className={`chip ${batch ? 'on' : ''}`} onClick={() => (setBatch(!batch), setPicked(new Set()))} title="勾几条批注，一次存进同一篇 Note">
            📌 批量摘录
          </button>
        )}
        {batch && (
          <button className="primary small" disabled={!picked.size} onClick={() => { const c = clipAnns([...picked].sort((a, b) => a - b)); if (c) openClip(c); setBatch(false); setPicked(new Set()); }}>
            存进 Note（{picked.size} 条）
          </button>
        )}
        <ImitateBtn essay={essay} d={d} lang={lang} />
        <span className="muted small hint-portrait">点数字看批注</span>
        {lang === 'en' && <span className="muted small">· 点单词可以查词</span>}
      </div>
      <LookupArea className={`essay-ann ${lang === 'en' ? 'en' : 'zh'}`} source={lang === 'en' ? '作文' : undefined}>
        {d.title && <h2 className="essay-title">{d.title}</h2>}
        {paras.map((p) => {
          const idxs = sentences.map((s, i) => (s.para === p ? i : -1)).filter((i) => i >= 0);
          const notes = shown.filter((m) => idxs.includes(m.a.i));
          const bubble = notes.find((m) => m.no === open);
          return (
            <div key={p} className="ep-row">
              <div className="ep-text">
                <p>{idxs.map(renderSentence)}</p>
                {bubble && <div className="ep-bubble">{note(bubble)}</div>}
              </div>
              <aside className="ep-notes">{notes.map(note)}</aside>
            </div>
          );
        })}
      </LookupArea>
    </Card>
  );
}

/** 针对一条批注改写那一句，AI 只重批这一句 */
function RewriteBox({ essay, d, k, lang }: { essay: Essay; d: EssayDraft; k: number; lang: 'zh' | 'en' }) {
  const a = d.annotations![k];
  const sents = d.sentences || [];
  const [open, setOpen] = useState(false);
  const [text, setText] = useState(a.rewrite?.text || sents[a.i]?.text || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const r = a.rewrite;
  const submit = async () => {
    setBusy(true);
    setErr('');
    try {
      const context = sents.slice(Math.max(0, a.i - 1), a.i + 2).map((x) => x.text).join(lang === 'en' ? ' ' : '');
      const out = await checkRewrite(essay.task, { context, original: sents[a.i]?.text || a.original, type: a.grammar || a.type, comment: a.comment, suggestion: a.suggestion, rewrite: text.trim() });
      await db.essays.update(essay.id, (e) => {
        const dr = e.drafts.find((x) => x.version === d.version);
        const an = dr?.annotations?.[k];
        if (an) an.rewrite = { text: text.trim(), fixed: out.fixed, newIssue: out.newIssue || undefined, comment: out.comment, better: out.better || undefined, at: Date.now() };
        e.updatedAt = Date.now();
      });
      setOpen(false);
    } catch (e) {
      setErr(explainError(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="rw no-print">
      {r && !open && (
        <div className={`rw-result ${r.fixed && !r.newIssue ? 'ok' : 'bad'}`}>
          <span>
            {r.fixed && !r.newIssue ? '✅ 改好了' : r.fixed ? '⚠️ 问题改掉了，但有新问题' : '❌ 还没改好'}：<i>{r.text}</i>
          </span>
          <span className="small">
            {r.comment}
            {r.newIssue ? `（${r.newIssue}）` : ''}
          </span>
          {r.better && <span className="small muted">还可以：{r.better}</span>}
        </div>
      )}
      {open ? (
        <div className="rw-edit">
          <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} aria-label="改写这句" lang={lang} autoCorrect="off" spellCheck={false} />
          <div className="row">
            <button className="primary small" disabled={busy || !text.trim() || text.trim() === sents[a.i]?.text} onClick={submit}>
              {busy ? '批改中…' : '只重批这一句'}
            </button>
            <button className="ghost small" onClick={() => setOpen(false)}>
              取消
            </button>
            {err && <span className="small err">{err}</span>}
          </div>
        </div>
      ) : (
        <button className="small ghost" onClick={() => setOpen(true)}>
          ✍️ {r ? '再改一次' : '改写这句'}
        </button>
      )}
    </div>
  );
}

function CompareCard({ prev, cur, lang }: { prev: EssayDraft; cur: EssayDraft; lang: 'zh' | 'en' }) {
  const [show, setShow] = useState(false);
  const ops = useMemo(() => (show ? diffDrafts(prev.transcript, cur.transcript, lang) : []), [show, prev.transcript, cur.transcript, lang]);
  const a = prev.grade!;
  const b = cur.grade!;
  const delta = b.total - a.total;
  return (
    <Card title={`对比第 ${prev.version} 稿`} className="no-print">
      <p>
        总分 {a.total} → <b>{b.total}</b>{' '}
        <span className={delta > 0 ? 'ok-text' : delta < 0 ? 'bad-text' : 'muted'}>
          （{delta > 0 ? '+' : ''}
          {delta}）
        </span>
        {Object.keys(b.scores).map((k) => (
          <span key={k} className="muted small">
            {' '}
            · {k} {a.scores[k] ?? 0}→{b.scores[k]}
          </span>
        ))}
      </p>
      <p className="muted small">
        批注数 {prev.annotations?.filter((x) => x.type !== '亮点').length ?? 0} → {cur.annotations?.filter((x) => x.type !== '亮点').length ?? 0}（不含亮点）
      </p>
      <button className="small" onClick={() => setShow(!show)}>
        {show ? '收起改动' : '看改了哪些地方'}
      </button>
      {show && (
        <div className="diff essay-diff">
          {ops.map((o, i) =>
            o.op === 'eq' ? (
              <span key={i}>{o.ref}</span>
            ) : o.op === 'del' ? (
              <del key={i} title="删掉">
                {o.ref}
              </del>
            ) : o.op === 'ins' ? (
              <ins key={i} title="新加">
                {o.hyp}
              </ins>
            ) : (
              <span key={i}>
                <del>{o.ref}</del>
                <ins>{o.hyp}</ins>
              </span>
            ),
          )}
        </div>
      )}
    </Card>
  );
}

function TeacherCard({ essay }: { essay: Essay }) {
  const [v, setV] = useState(essay.teacherScore?.toString() ?? '');
  const [note, setNote] = useState(essay.teacherNote ?? '');
  const g = [...essay.drafts].reverse().find((x) => x.grade)?.grade;
  const max = rubricFor(essay.task).max;
  const n = Number(v);
  const valid = v.trim() !== '' && Number.isFinite(n) && n >= 0 && n <= max;
  return (
    <Card title="老师打分" className="no-print" actions={essay.teacherNote ? <ClipBtn make={() => essayTextClip(essay, essay.drafts.length, '老师评语', essay.teacherNote!, false)} label="老师评语存进 Note" /> : undefined}>
      <div className="row wrap">
        <input type="number" inputMode="decimal" min={0} max={max} value={v} onChange={(e) => setV(e.target.value)} style={{ width: 100 }} aria-label="老师分数" />
        <span className="muted">/ {max}</span>
        <button
          disabled={!valid || (n === essay.teacherScore && note.trim() === (essay.teacherNote ?? '').trim())}
          onClick={() => db.essays.update(essay.id, { teacherScore: n, teacherNote: note.trim() || undefined, updatedAt: Date.now() })}
        >
          保存
        </button>
        {essay.teacherScore !== undefined && g && (
          <span className="small">
            AI 估 {g.total}，老师 {essay.teacherScore}，差 <b>{Math.abs(g.total - essay.teacherScore)}</b> 分
          </span>
        )}
      </div>
      <label className="field">
        <span className="small muted">老师扣分 / 加分、但 AI 没看准的地方（一两句，选填）。以后批改会参考近 5 篇的这些偏好。</span>
        <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="例：老师很看重结尾点题，AI 没扣；老师不在意个别标点" />
      </label>
    </Card>
  );
}

/**
 * 好句迁移：这篇里改好的句子（升格句、最佳句）→ AI 提炼句型、出 2 个换话题的仿写任务 → 存成一篇 Note，在 Note 里写仿写。
 */
function ImitateBtn({ essay, d, lang }: { essay: Essay; d: EssayDraft; lang: 'zh' | 'en' }) {
  const list = goodSentences(d);
  const [busy, setBusy] = useState('');
  const [done, setDone] = useState<string | null>(null);
  const [err, setErr] = useState('');
  if (!list.length) return null;
  const run = async () => {
    setBusy('生成仿写任务…');
    setErr('');
    try {
      const items = await imitationTasks(lang, list);
      const subject = essay.subject;
      const n = await createNote(subject, `好句仿写 · ${new Date().getMonth() + 1}-${new Date().getDate()}${d.title ? `《${d.title}》` : ''}`, subject === '英语' ? '写作素材' : '作文素材');
      await db.notes.update(n.id, { markdown: `${n.markdown}${imitationMarkdown(essay, d.version, list, items)}\n`, updatedAt: Date.now() });
      setDone(n.id);
    } catch (e) {
      setErr(explainError(e));
    } finally {
      setBusy('');
    }
  };
  return (
    <>
      {done ? (
        <button className="chip on" onClick={() => (location.hash = `/note/${done}`)}>
          ✓ 仿写任务已存进 Note · 去写
        </button>
      ) : (
        <button className="chip" disabled={!!busy} onClick={run} title={`把这篇里改好的 ${list.length} 个句子提炼成句型，出换话题的仿写任务，存进 Notes`}>
          {busy || `✍️ 好句仿写（${list.length} 句）`}
        </button>
      )}
      {err && <span className="bad-text small">{err}</span>}
    </>
  );
}
