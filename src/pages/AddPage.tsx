/**
 * 录题（SPEC 4.1）。拍一张照片 → AI 一次识别出题干、图形位置、手写解答位置 → 自动裁剪、增强图形 →
 * 转写手写解答、自动标注课程目录。学生只需核对、点答案、保存。也用于编辑已有错题（#/edit/<id>）。
 */
import { useEffect, useRef, useState } from 'react';
import { Badge, Card } from '../components';
import { db } from '../lib/db';
import { explainError } from '../lib/llm';
import { compressImage } from '../lib/image';
import { cropBlob, padBox, type Box } from '../lib/imageproc';
import { autoTag, recognizeQuestion, transcribeAnswer, transcribeHandwriting } from '../lib/ai';
import { getImageBlob, newMistake, pruneImages, putImage, saveMistake, useImageURL } from '../lib/mistakes';
import { MISTAKE_SUBJECTS, OUTCOMES, SOURCE_KINDS, type Mistake, type MistakeSubject } from '../lib/types';
import BoxEditor, { type Boxes } from '../ui/BoxEditor';
import QuestionView, { LETTERS } from '../ui/QuestionView';
import NodePicker from '../ui/NodePicker';
import { tagCandidates } from '../lib/ai';

const DRAFT_KEY = 'addDraft';
interface Draft {
  m: Mistake;
  boxes: Boxes | null;
}
type Job = 'recognize' | 'mine' | 'key' | 'tag' | 'figure';

function Thumb({ id, onRemove, label }: { id: string; onRemove?: () => void; label?: string }) {
  const url = useImageURL(id);
  return (
    <figure className="thumb">
      {url && <img src={url} alt={label || ''} />}
      {label && <figcaption>{label}</figcaption>}
      {onRemove && (
        <button className="x" onClick={onRemove} aria-label="删除">
          ×
        </button>
      )}
    </figure>
  );
}

function FilePick({ label, onFiles, multiple, primary }: { label: string; onFiles: (f: File[]) => void; multiple?: boolean; primary?: boolean }) {
  return (
    <label className={`btn ${primary ? 'primary' : ''}`}>
      {label}
      <input
        type="file"
        accept="image/*"
        multiple={multiple}
        hidden
        onChange={(e) => {
          const fs = [...(e.target.files || [])];
          e.target.value = '';
          if (fs.length) onFiles(fs);
        }}
      />
    </label>
  );
}

export default function AddPage({ editId, go }: { editId?: string; go: (r: string) => void }) {
  const [d, setD] = useState<Draft | null>(null);
  const [jobs, setJobs] = useState<Partial<Record<Job, string>>>({});
  const [errs, setErrs] = useState<Partial<Record<Job, string>>>({});
  const [editStem, setEditStem] = useState(false);
  const [saving, setSaving] = useState(false);
  const stemRef = useRef<HTMLTextAreaElement>(null);
  const live = useRef<Draft | null>(null);
  const pending = useRef(new Set<Promise<void>>());
  live.current = d;

  // 载入：编辑已有错题，或恢复未保存的草稿，或新建
  useEffect(() => {
    (async () => {
      if (editId) {
        const m = await db.mistakes.get(editId);
        if (m) setD({ m, boxes: null });
        return;
      }
      const saved = (await db.kv.get(DRAFT_KEY))?.value as Draft | undefined;
      if (saved?.m) return setD(saved);
      const subject = (localStorage.getItem('lastSubject') as MistakeSubject) || '数学';
      const m = newMistake(subject);
      const lastSource = localStorage.getItem('lastSource');
      if (lastSource && (SOURCE_KINDS as string[]).includes(lastSource)) m.source.kind = lastSource as Mistake['source']['kind'];
      setD({ m, boxes: null });
    })();
  }, [editId]);

  // 新建时自动保存草稿
  useEffect(() => {
    if (!d || editId) return;
    const t = setTimeout(() => db.kv.put({ key: DRAFT_KEY, value: d }), 400);
    return () => clearTimeout(t);
  }, [d, editId]);

  const mainPhoto = useImageURL(d?.m.images.photos[0]);
  if (!d) return <p className="muted">加载中…</p>;
  const m = d.m;

  /** 基于最新状态修改（异步任务回来时状态可能已经变了） */
  const update = (fn: (m: Mistake) => Mistake, boxes?: Boxes | null) =>
    setD((cur) => (cur ? { m: fn(cur.m), boxes: boxes === undefined ? cur.boxes : boxes } : cur));
  const run = (job: Job, label: string, fn: () => Promise<void>): Promise<void> => {
    setJobs((j) => ({ ...j, [job]: label }));
    setErrs((e) => ({ ...e, [job]: undefined }));
    const p = (async () => {
      try {
        await fn();
      } catch (e) {
        setErrs((x) => ({ ...x, [job]: explainError(e) }));
      } finally {
        setJobs((j) => ({ ...j, [job]: undefined }));
      }
    })();
    pending.current.add(p);
    p.finally(() => pending.current.delete(p));
    return p;
  };

  const tag = (mm: Mistake) =>
    run('tag', '自动标注课程目录…', async () => {
      const t = await autoTag(mm);
      update((x) => ({
        ...x,
        nodeIds: x.nodeIds.length ? x.nodeIds : t.nodeIds,
        questionTypeId: x.questionTypeId || t.questionTypeId,
        difficulty: x.difficulty || t.difficulty,
      }));
    });

  /** 按框裁剪：题目区域存 JPEG，图形增强存 PNG，解答区域转写 */
  const applyBoxes = async (boxes: Boxes, opts: { transcribeMine: boolean }) => {
    const src = await getImageBlob(live.current!.m.images.photos[0]);
    if (!src) return;
    const id = live.current!.m.id;
    const stem = boxes.question ? await putImage(id, await cropBlob(src, padBox(boxes.question, 8))) : undefined;
    const figures: string[] = [];
    for (const b of boxes.figures) figures.push(await putImage(id, await cropBlob(src, padBox(b, 6), { figure: true, minEdge: 600 })));
    let mineBlob: Blob | undefined;
    let mine: string | undefined;
    if (boxes.answer) {
      mineBlob = await cropBlob(src, padBox(boxes.answer, 8));
      mine = await putImage(id, mineBlob);
    }
    update((x) => ({ ...x, images: { ...x.images, stem, figures, mine } }), boxes);
    if (opts.transcribeMine && mineBlob) {
      const b = mineBlob;
      run('mine', '转写手写解答…', async () => {
        const text = await transcribeHandwriting(b);
        update((x) => ({ ...x, myAnswerText: text }));
      });
    }
  };

  const recognize = (photo: Blob) =>
    run('recognize', 'AI 正在识别题目和图形…', async () => {
      const r = await recognizeQuestion(photo);
      const boxes: Boxes = {
        question: r.questionBox,
        figures: r.figures,
        answer: r.answerBox,
      };
      update(
        (x) => ({
          ...x,
          stem: {
            markdown: r.stem,
            options: r.options.length ? r.options : undefined,
          },
        }),
        boxes,
      );
      await applyBoxes(boxes, { transcribeMine: true });
      if (live.current) tag(live.current.m);
    });

  const addPhotos = async (files: File[]) => {
    const first = !m.images.photos.length;
    const ids: string[] = [];
    let firstBlob: Blob | undefined;
    for (const f of files) {
      const b = await compressImage(f);
      firstBlob ||= b;
      ids.push(await putImage(m.id, b));
    }
    update((x) => ({
      ...x,
      images: { ...x.images, photos: [...x.images.photos, ...ids] },
    }));
    if (first && firstBlob && !m.stem.markdown) recognize(firstBlob);
  };

  const addMinePhoto = async (files: File[]) => {
    const b = await compressImage(files[0]);
    const id = await putImage(m.id, b);
    update((x) => ({ ...x, images: { ...x.images, mine: id } }));
    run('mine', '转写手写解答…', async () => {
      const text = await transcribeHandwriting(b);
      update((x) => ({ ...x, myAnswerText: text }));
    });
  };

  const addKeyPhoto = async (files: File[]) => {
    const b = await compressImage(files[0]);
    const id = await putImage(m.id, b);
    update((x) => ({ ...x, images: { ...x.images, key: id } }));
    run('key', '转写答案…', async () => {
      const r = await transcribeAnswer(b, live.current?.m.stem.markdown || '');
      update((x) => {
        const letters =
          x.stem.options?.length && /^[A-H]{1,8}$/.test(r.answer.replace(/[\s,，、]/g, '')) ? [...r.answer.replace(/[\s,，、]/g, '')].sort() : undefined;
        const md = [letters ? '' : r.answer ? `答案：${r.answer}` : '', r.markdown].filter(Boolean).join('\n\n');
        return {
          ...x,
          answerKey: {
            status: '已录入',
            choice: letters || x.answerKey.choice,
            markdown: md || x.answerKey.markdown,
          },
        };
      });
    });
  };

  /** 在题干光标处插入图片 → [图N] */
  const insertFigure = (files: File[]) =>
    run('figure', '插入图片…', async () => {
      for (const f of files) {
        const b = await compressImage(f);
        const fig = await cropBlob(b, [0, 0, 1000, 1000] as Box, {
          figure: true,
          keepColor: true,
          minEdge: 600,
        });
        const id = await putImage(m.id, fig);
        const ta = stemRef.current;
        update((x) => {
          const n = x.images.figures.length + 1;
          const tagText = `[图${n}]`;
          const s = x.stem.markdown;
          const pos = ta && editStem ? ta.selectionStart : s.length;
          const md = s.slice(0, pos) + (pos > 0 && !/\s$/.test(s.slice(0, pos)) ? '\n\n' : '') + tagText + '\n\n' + s.slice(pos);
          return {
            ...x,
            images: { ...x.images, figures: [...x.images.figures, id] },
            stem: { ...x.stem, markdown: md },
          };
        });
      }
    });

  const removeFigure = (i: number) =>
    update((x) => {
      const figures = x.images.figures.filter((_, j) => j !== i);
      // 后面的图号前移
      const md = x.stem.markdown.replace(/\[图\s*(\d+)\]\n*/g, (all, n) => {
        const k = Number(n);
        return k === i + 1 ? '' : k > i + 1 ? all.replace(String(k), String(k - 1)) : all;
      });
      return {
        ...x,
        images: { ...x.images, figures },
        stem: { ...x.stem, markdown: md },
      };
    });

  const setOptions = (options: string[] | undefined) =>
    update((x) => ({
      ...x,
      stem: { ...x.stem, options: options?.length ? options : undefined },
    }));
  const toggleChoice = (l: string) =>
    update((x) => {
      const cur = new Set(x.answerKey.choice || []);
      cur.has(l) ? cur.delete(l) : cur.add(l);
      const choice = [...cur].sort();
      return {
        ...x,
        answerKey: {
          ...x.answerKey,
          choice,
          status: choice.length || x.answerKey.markdown ? '已录入' : '稍后补',
        },
      };
    });

  const discard = async () => {
    if (!confirm('放弃这道题？已拍的照片也会删掉。')) return;
    await db.images.where('mistakeId').equals(m.id).delete();
    await db.kv.delete(DRAFT_KEY);
    const fresh = newMistake(m.subject);
    fresh.source = { ...m.source };
    setD({ m: fresh, boxes: null });
    setJobs({});
    setErrs({});
  };

  const canSave = m.stem.markdown.trim().length > 0 || !!m.images.stem;
  /** 保存前等 AI 把手上的事做完（裁剪、转写、标注），否则结果会丢 */
  const save = async () => {
    setSaving(true);
    try {
      while (pending.current.size) await Promise.allSettled([...pending.current]);
      await new Promise((r) => setTimeout(r, 0)); // 让最后一次 setState 生效
      const m = live.current!.m;
      const final: Mistake = {
        ...m,
        stem: { ...m.stem, markdown: m.stem.markdown.trim() },
      };
      await saveMistake(final);
      await pruneImages(final);
      if (!editId) {
        await db.kv.delete(DRAFT_KEY);
        localStorage.setItem('lastSubject', m.subject);
        localStorage.setItem('lastSource', m.source.kind);
      }
      go(`m/${m.id}`);
    } finally {
      setSaving(false);
    }
  };

  const busy = Object.values(jobs).filter(Boolean) as string[];
  const types = tagCandidates(m.subject).types;

  return (
    <div className="page">
      <h1>{editId ? '编辑错题' : '＋ 录题'}</h1>

      <Card>
        <div className="row wrap">
          <div className="seg wrap">
            {MISTAKE_SUBJECTS.map((s) => (
              <button
                key={s}
                className={m.subject === s ? 'on' : ''}
                onClick={() =>
                  update((x) => ({
                    ...x,
                    subject: s,
                    nodeIds: x.subject === s ? x.nodeIds : [],
                    questionTypeId: x.subject === s ? x.questionTypeId : undefined,
                  }))
                }
              >
                {s}
              </button>
            ))}
          </div>
          <div className="seg wrap">
            {OUTCOMES.map((o) => (
              <button key={o} className={m.outcome === o ? 'on' : ''} onClick={() => update((x) => ({ ...x, outcome: o }))}>
                {o}
              </button>
            ))}
          </div>
        </div>
        <div className="row wrap" style={{ marginTop: 10 }}>
          <select
            value={m.source.kind}
            onChange={(e) =>
              update((x) => ({
                ...x,
                source: {
                  ...x.source,
                  kind: e.target.value as Mistake['source']['kind'],
                },
              }))
            }
            style={{ width: 'auto' }}
          >
            {SOURCE_KINDS.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
          <input
            type="date"
            value={m.source.date}
            onChange={(e) =>
              update((x) => ({
                ...x,
                source: { ...x.source, date: e.target.value },
              }))
            }
          />
          <input
            placeholder="备注（如：第 12 题）"
            value={m.source.note || ''}
            onChange={(e) =>
              update((x) => ({
                ...x,
                source: { ...x.source, note: e.target.value },
              }))
            }
            style={{ flex: 1, minWidth: 160 }}
          />
        </div>
      </Card>

      <Card
        title="① 拍题"
        actions={
          <>
            <FilePick label={m.images.photos.length ? '再加照片' : '拍照 / 选图'} onFiles={addPhotos} multiple primary={!m.images.photos.length} />
            {m.images.photos.length > 0 && (
              <button
                disabled={!!jobs.recognize}
                onClick={async () => {
                  const b = await getImageBlob(m.images.photos[0]);
                  if (b) recognize(b);
                }}
              >
                重新识别
              </button>
            )}
          </>
        }
      >
        {!m.images.photos.length && (
          <p className="muted">拍整道题（含图和你的解答都可以）。AI 会自动框出题目、图形和你的解答，再转写成文字；手写和批改痕迹会被去掉。</p>
        )}
        {mainPhoto && d.boxes && (
          <BoxEditor
            src={mainPhoto}
            boxes={d.boxes}
            busy={!!jobs.recognize}
            onChange={(b) => {
              const answerChanged = JSON.stringify(b.answer) !== JSON.stringify(d.boxes?.answer);
              applyBoxes(b, { transcribeMine: answerChanged });
            }}
          />
        )}
        {mainPhoto && !d.boxes && (
          <div className="bxe-stage">
            <img src={mainPhoto} alt="照片" />
            {jobs.recognize && <div className="bxe-busy">AI 正在识别题目和图形…</div>}
          </div>
        )}
        {m.images.photos.length > 1 && (
          <div className="thumbs" style={{ marginTop: 10 }}>
            {m.images.photos.map((id, i) => (
              <Thumb
                key={id}
                id={id}
                label={i === 0 ? '题目照片' : `照片${i + 1}`}
                onRemove={
                  i === 0
                    ? undefined
                    : () =>
                        update((x) => ({
                          ...x,
                          images: {
                            ...x.images,
                            photos: x.images.photos.filter((p) => p !== id),
                          },
                        }))
                }
              />
            ))}
          </div>
        )}
        {errs.recognize && <p className="err">识别失败：{errs.recognize}。可以手动输入题干，或点「重新识别」。</p>}
      </Card>

      <Card
        title="② 题目（自动排版）"
        actions={
          <>
            <FilePick label="插入图片" onFiles={insertFigure} multiple />
            <button onClick={() => setEditStem(!editStem)}>{editStem ? '完成' : '改文字'}</button>
          </>
        }
      >
        {editStem && (
          <div className="field">
            <textarea
              ref={stemRef}
              rows={6}
              value={m.stem.markdown}
              placeholder="题干。公式用 $...$，图的位置写 [图1]"
              onChange={(e) =>
                update((x) => ({
                  ...x,
                  stem: { ...x.stem, markdown: e.target.value },
                }))
              }
            />
            <label className="check">
              <input type="checkbox" checked={!!m.stem.options} onChange={(e) => setOptions(e.target.checked ? ['', '', '', ''] : undefined)} />
              选择题
            </label>
            {m.stem.options?.map((o, i) => (
              <div className="row" key={i}>
                <b>{LETTERS[i]}</b>
                <input value={o} onChange={(e) => setOptions(m.stem.options!.map((x, j) => (j === i ? e.target.value : x)))} style={{ flex: 1 }} />
                <button className="ghost" onClick={() => setOptions(m.stem.options!.filter((_, j) => j !== i))}>
                  ×
                </button>
              </div>
            ))}
            {m.stem.options && <button onClick={() => setOptions([...(m.stem.options || []), ''])}>＋选项</button>}
          </div>
        )}
        {m.stem.markdown || m.images.figures.length ? (
          <div className="paper">
            <QuestionView stem={m.stem.markdown} options={m.stem.options} figures={m.images.figures} />
          </div>
        ) : (
          <p className="muted">{jobs.recognize ? '识别中…' : '题干会显示在这里。'}</p>
        )}
        {errs.figure && <p className="err">插入图片失败：{errs.figure}</p>}
        {m.images.figures.length > 0 && (
          <div className="thumbs" style={{ marginTop: 10 }}>
            {m.images.figures.map((id, i) => (
              <Thumb key={id} id={id} label={`图${i + 1}`} onRemove={() => removeFigure(i)} />
            ))}
          </div>
        )}
      </Card>

      <Card title="③ 我的解答" actions={<FilePick label="单独拍解答" onFiles={addMinePhoto} />}>
        {m.images.mine && <Thumb id={m.images.mine} label="解答区域" />}
        {jobs.mine && <p className="muted">{jobs.mine}</p>}
        {errs.mine && <p className="err">{errs.mine}</p>}
        <textarea
          rows={3}
          value={m.myAnswerText || ''}
          placeholder="原样转写，不纠错（没做可以空着）"
          onChange={(e) => update((x) => ({ ...x, myAnswerText: e.target.value }))}
        />
      </Card>

      <Card title="④ 标准答案" actions={<FilePick label="拍答案页" onFiles={addKeyPhoto} />}>
        {m.stem.options && (
          <div className="seg wrap" style={{ marginBottom: 10 }}>
            {m.stem.options.map((_, i) => (
              <button key={i} className={m.answerKey.choice?.includes(LETTERS[i]) ? 'on' : ''} onClick={() => toggleChoice(LETTERS[i])}>
                {LETTERS[i]}
              </button>
            ))}
          </div>
        )}
        {m.images.key && <Thumb id={m.images.key} label="答案页" onRemove={() => update((x) => ({ ...x, images: { ...x.images, key: undefined } }))} />}
        {jobs.key && <p className="muted">{jobs.key}</p>}
        {errs.key && <p className="err">{errs.key}</p>}
        <textarea
          rows={2}
          value={m.answerKey.markdown || ''}
          placeholder={m.stem.options ? '解析（可选）' : '答案 / 解析'}
          onChange={(e) =>
            update((x) => ({
              ...x,
              answerKey: {
                ...x.answerKey,
                markdown: e.target.value,
                status: e.target.value.trim() || x.answerKey.choice?.length ? '已录入' : '稍后补',
              },
            }))
          }
        />
        <p className="small muted">
          {m.answerKey.status === '稍后补' ? '暂时没有答案：保存后标为「稍后补」，AI 诊断会标「未核对」。' : <Badge tone="ok">已录入</Badge>}
        </p>
      </Card>

      <Card title="⑤ 归到哪节课" actions={jobs.tag ? <span className="muted small">{jobs.tag}</span> : <button onClick={() => tag(m)}>AI 推荐</button>}>
        {errs.tag && <p className="err">{errs.tag}</p>}
        <NodePicker subject={m.subject} value={m.nodeIds} onChange={(ids) => update((x) => ({ ...x, nodeIds: ids }))} />
        <div className="row wrap" style={{ marginTop: 10 }}>
          <span className="muted small">题型</span>
          <div className="seg wrap">
            {types.map((t) => (
              <button key={t.id} className={m.questionTypeId === t.id ? 'on' : ''} onClick={() => update((x) => ({ ...x, questionTypeId: t.id }))}>
                {t.name}
              </button>
            ))}
          </div>
          <span className="muted small">难度</span>
          <div className="seg">
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} className={m.difficulty === n ? 'on' : ''} onClick={() => update((x) => ({ ...x, difficulty: n }))}>
                {n}
              </button>
            ))}
          </div>
        </div>
      </Card>

      <div className="sticky-actions row wrap">
        <button className="primary" disabled={!canSave || saving} onClick={save}>
          {saving ? '保存中…' : editId ? '保存修改' : '保存，去复盘'}
        </button>
        {!editId && (
          <button className="ghost danger" onClick={discard}>
            放弃
          </button>
        )}
        {busy.length > 0 && <span className="muted small">{busy.join(' · ')}{saving ? '（等 AI 做完就保存）' : '（现在点保存也可以，会等它做完）'}</span>}
      </div>
    </div>
  );
}
