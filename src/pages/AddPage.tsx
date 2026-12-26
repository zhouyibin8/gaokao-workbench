import { loadSettings } from '../lib/settings';
import { withoutReflection } from '../lib/reflection';
import { detachMistakeImage, mistakeImageRoles } from '../lib/imageLinks';
import { rememberDetachments } from '../lib/originals';
import { queuePhotoSync } from '../lib/photoSyncState';
import MistakePhotos from '../ui/MistakePhotos';
import FindNoteNodes from '../ui/FindNoteNodes';
import { prepareVariantEntry } from '../lib/variantTodo';
import EntryNoteDraft from '../ui/EntryNoteDraft';
import { clipBlock, saveClip } from '../lib/clip';
import { ensureMistakeNote } from '../lib/kb';
import QuestionUnderstanding from '../ui/QuestionUnderstanding';
import { prepareSheetEntry, promoteSheetNote, retainSheetOriginal } from '../lib/sheet';
import {answerOrigin,readKey,overlaps} from '../lib/entryAnswers';
import { completeEntryImages, removeUnusedEntryCaptures } from "../lib/originals";
/**
 * 录题（SPEC 4.1）。流程（第二轮按妹妹的使用习惯改过）：
 *  1. 拍照 / 选图 → 先裁剪（可旋转）。题目分页的话可以加好几页，每页单独裁剪；
 *  2. 在图上框出图形（和自己的解答，可选），不用 AI 识别位置；
 *  3. 点「生成题目」：AI 把框好的题目转写排版，图形自动裁剪增强；
 *     勾了「AI 诊断」的话，同时看做题痕迹，预选结果、题型、课次、难度和错因（后台进行，不挡保存）；
 *  4. 答案用打字、公式键盘或拍照输入。
 * 也用于编辑已有错题（#/edit/<id>）。
 */
import { useEffect, useRef, useState } from 'react';
import { Badge, Card } from '../components';
import { db } from '../lib/db';
import { explainError } from '../lib/llm';
import { compressImage } from '../lib/image';
import { cropBlob, drawLabeledBoxes, padBox, relativeBox, stackBlobs, type Box } from '../lib/imageproc';
import { transcribeAnswer, transcribeHandwriting, transcribeStem } from '../lib/ai';
import { attachDraft, afterSaved, detachDraft, startEntryDiagnosis, useEntryDiagnosis } from '../lib/entryJobs';
import { getImageBlob, newMistake, putImage, saveMistake, useImageURL } from '../lib/mistakes';
import { typeLabel } from '../lib/qtypes';
import { MISTAKE_SUBJECTS, OUTCOMES, SOURCE_KINDS, type Mistake, type MistakeSubject } from '../lib/types';
import BoxEditor, { type Boxes } from '../ui/BoxEditor';
import QuestionView, { FigMd, LETTERS } from '../ui/QuestionView';
import NodePicker from '../ui/NodePicker';
import TypePicker from '../ui/TypePicker';
import PhotoCropper from '../ui/PhotoCropper';
import ImageEditor from '../ui/ImageEditor';
import MathText from '../ui/MathText';
import AnswerInput, { type KeyResult } from '../ui/AnswerInput';

const DRAFT_KEY = 'addDraft';
const DIAG_KEY = 'entryDiagnose';
const FULL: Box = [0, 0, 1000, 1000];
const freshBoxes = (): Boxes => ({ question: FULL, figures: [], answer: null });

interface Draft {
  noteAppend?: string[];
  keepOriginal?: boolean;
  m: Mistake;
  /** 与 m.images.photos 一一对应：每页上框的题目 / 图形 / 解答 */
  boxes: Boxes[];
}
type Job = 'generate' | 'figure' | 'photo';
type Touch = NonNullable<Mistake['touched']>[number];

/** 旧草稿里 boxes 是单个对象或 null */
function normalize(d: { m: Mistake; boxes: unknown; noteAppend?: string[]; keepOriginal?: boolean }): Draft {
  const n = d.m.images.photos.length;
  const raw = Array.isArray(d.boxes) ? (d.boxes as Boxes[]) : d.boxes ? [d.boxes as Boxes] : [];
  return { m: d.m, noteAppend: d.noteAppend, keepOriginal: d.keepOriginal, boxes: Array.from({ length: n }, (_, i) => raw[i] || freshBoxes()) };
}

function Thumb({ id, onRemove, onEdit, label }: { id: string; onRemove?: () => void; onEdit?: () => void; label?: string }) {
  const url = useImageURL(id);
  return (
    <figure className="thumb">
      {url && (onEdit ? <img src={url} alt={label || ''} onClick={onEdit} style={{ cursor: 'pointer' }} /> : <img src={url} alt={label || ''} />)}
      {label && <figcaption>{label}</figcaption>}
      {onEdit && (
        <button className="edit" onClick={onEdit}>
          ✎ 擦除 / 裁剪
        </button>
      )}
      {onRemove && (
        <button className="x" onClick={onRemove} aria-label="删除">
          ×
        </button>
      )}
    </figure>
  );
}

function FilePick({ label, onFiles, multiple, primary, className = '' }: { label: string; onFiles: (f: File[]) => void; multiple?: boolean; primary?: boolean; className?: string }) {
  return (
    <label className={`btn ${primary ? 'primary' : ''} ${className}`}>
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

function AiMark({ show }: { show: boolean }) {
  return show ? <Badge tone="info">AI 预选</Badge> : null;
}

/** 裁剪队列：一次选了几张，就依次裁剪 */
interface CropJob {
  queue: Blob[];
  /** 替换第几页；undefined = 加到最后 */
  replace?: number;
}

export default function AddPage({ editId, sheetItemId, variantId, go }: { editId?: string; sheetItemId?: string; variantId?: string; go: (r: string) => void }) {
  const [d, setD] = useState<Draft | null>(null);
  const [page, setPage] = useState(0);
  const [crop, setCrop] = useState<CropJob | null>(null);
  const [imgEdit, setImgEdit] = useState<CropJob | null>(null);
  const [jobs, setJobs] = useState<Partial<Record<Job, string>>>({});
  const [errs, setErrs] = useState<Partial<Record<Job, string>>>({});
  const [editStem, setEditStem] = useState(false);
  const [reading,setReading]=useState(0);
  const onReading=(busy:boolean)=>setReading(n=>n+(busy?1:-1));
  const [saving, setSaving] = useState(false);
  const [fullReflection, setFullReflection] = useState(false);
  const [removed, setRemoved] = useState<Set<string>>(new Set());
  const recognized = useRef<string>('');

  const [withDiag, setWithDiag] = useState(() => localStorage.getItem(DIAG_KEY) === '1');
  const live = useRef<Draft | null>(null);
  const pending = useRef(new Set<Promise<void>>());
  live.current = d;
  const entry = useEntryDiagnosis(d?.m.id);

  // 载入：编辑已有错题，或恢复未保存的草稿，或新建
  useEffect(() => {
    (async () => {
      if (variantId) {
        const item = await prepareVariantEntry(variantId).catch(() => null);
        if (item) setD(normalize({ m: item, boxes: null }));
        else go('variants');
        return;
      }
      if (sheetItemId) {
        try {
          const entry = await prepareSheetEntry(sheetItemId);
          if (entry) setD(normalize({ m: entry, boxes: null }));
          else go('sheet/' + sheetItemId);
        } catch (error) {
          alert(explainError(error));
          go('sheet/' + sheetItemId);
        }
        return;
      }
      if (editId) {
        const m = await db.mistakes.get(editId);
        if (m) setD(normalize({ m, boxes: null }));
        return;
      }
      const saved = (await db.kv.get(DRAFT_KEY))?.value as Draft | undefined;
      if (saved?.m) return setD(normalize(saved));
      const subject = (localStorage.getItem('lastSubject') as MistakeSubject) || '数学';
      const m = newMistake(subject);
      const lastSource = localStorage.getItem('lastSource');
      if (lastSource && (SOURCE_KINDS as string[]).includes(lastSource)) m.source.kind = lastSource as Mistake['source']['kind'];
      setD({ m, boxes: [] });
    })();
  }, [editId, sheetItemId, variantId]);

  // 后台诊断回来时直接填进草稿
  const mid = d?.m.id;
  useEffect(() => {
    if (!mid) return;
    attachDraft(mid, (fn) => setD((cur) => (cur && cur.m.id === mid ? { ...cur, m: fn(cur.m) } : cur)));
    return () => detachDraft(mid);
  }, [mid]);

  // 新建时自动保存草稿
  useEffect(() => {
    if (!d || editId || sheetItemId || variantId || saving) return;
    const t = setTimeout(() => db.kv.put({ key: DRAFT_KEY, value: d }), 400);
    return () => clearTimeout(t);
  }, [d, editId, sheetItemId, variantId, saving]);

  const photoURL = useImageURL(d?.m.images.photos[page]);
  if (!d) return <p className="muted">加载中…</p>;
  const m = d.m;
  const keepOriginal = !!d.keepOriginal;
  const pages = m.images.photos.length;
  const pi = Math.min(page, Math.max(0, pages - 1));

  /** 基于最新状态修改（异步任务回来时状态可能已经变了） */
  const update = (fn: (m: Mistake) => Mistake, boxes?: (b: Boxes[]) => Boxes[]) =>
    setD((cur) => (cur ? { ...cur, m: fn(cur.m), boxes: boxes ? boxes(cur.boxes) : cur.boxes } : cur));
  /** 等这次修改生效后拿到最新草稿 */
  const latest = () => new Promise<Draft>((r) => setD((cur) => (r(cur!), cur)));
  const touch = (k: Touch) => (x: Mistake): Mistake => ({ ...x, touched: [...new Set([...(x.touched || []), k])] });

  const run = (job: Job, label: string, fn: (setLabel: (s: string) => void) => Promise<void>): Promise<void> => {
    const setLabel = (s: string) => setJobs((j) => ({ ...j, [job]: s }));
    setLabel(label);
    setErrs((e) => ({ ...e, [job]: undefined }));
    const p = (async () => {
      try {
        await fn(setLabel);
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

  // ---------- 照片：裁剪、分页 ----------
  const pickPhotos = async (files: File[], replace?: number) => {
    const queue: Blob[] = [];
    for (const f of files) queue.push(await compressImage(f));
    setCrop({ queue, replace });
  };
  const recrop = async (i: number) => {
    const b = await getImageBlob(m.images.originals?.[i] || m.images.photos[i]);
    if (b) setCrop({ queue: [b], replace: i });
  };
  const cropDone = (out: Blob) => {
    const job = crop!;
    const original = job.queue[0];
    const rest = job.queue.slice(1);
    setCrop(rest.length ? { queue: rest } : null);
    run('photo', '保存照片…', async () => {
      const id = m.id;
      const photo = await putImage(id, out);
      const orig = out === original ? photo : await putImage(id, original);
      update(
        (x) => {
          const photos = [...x.images.photos];
          const originals = x.images.originals?.length === photos.length ? [...x.images.originals] : [...photos];
          if (job.replace !== undefined) {
            photos[job.replace] = photo;
            originals[job.replace] = orig;
          } else {
            photos.push(photo);
            originals.push(orig);
          }
          return { ...x, images: { ...x.images, photos, originals } };
        },
        (bs) => {
          const next = [...bs];
          if (job.replace !== undefined) next[job.replace] = freshBoxes();
          else next.push(freshBoxes());
          return next;
        },
      );
      if (job.replace !== undefined) setPage(job.replace);
      else setPage(live.current?.m.images.photos.length || 0);
    });
  };
  const removePage = (i: number) => {
    if (!confirm(`删掉第 ${i + 1} 页？`)) return;
    update(
      (x) => ({
        ...x,
        images: {
          ...x.images,
          photos: x.images.photos.filter((_, j) => j !== i),
          originals: x.images.originals?.filter((_, j) => j !== i),
        },
      }),
      (bs) => bs.filter((_, j) => j !== i),
    );
    setPage(Math.max(0, i - 1));
  };
  const movePage = (i: number, dir: -1 | 1) => {
    const j = i + dir;
    if (j < 0 || j >= pages) return;
    const swap = <T,>(a: T[] | undefined) => {
      if (!a) return a;
      const c = [...a];
      [c[i], c[j]] = [c[j], c[i]];
      return c;
    };
    update((x) => ({ ...x, images: { ...x.images, photos: swap(x.images.photos)!, originals: swap(x.images.originals) } }), (bs) => swap(bs)!);
    setPage(j);
  };
  const figOffset = d.boxes.slice(0, pi).reduce((n, b) => n + b.figures.length, 0);
  const totalFigBoxes = d.boxes.reduce((n, b) => n + b.figures.length, 0);

  // ---------- 生成题目 ----------
  const generate = () => {
    if (m.stem.markdown.trim() && !confirm('重新生成会覆盖现在的题干和图形，继续？')) return;
    if(d.boxes.some(b=>b.key&&(overlaps(b.key,b.question||FULL)||overlaps(b.key,b.answer)||b.figures.some(f=>overlaps(b.key,f)))) )
      return alert('请分别框出题目、我的解答和标准答案，标准答案不能与其他区域重叠');
    localStorage.setItem(DIAG_KEY, withDiag ? '1' : '0');
    return run('generate', '裁剪中…', async (setLabel) => {
      const cur = live.current!;
      const id = cur.m.id;
      const stems: Blob[] = [];
      const labeled: Blob[] = [];
      const mines: Blob[] = [];
      recognized.current='';
      const keys:Blob[]=[];
      const keepMine=!!(cur.m.myAnswerText?.trim()||cur.m.images.mine);
      const keepKey=!!(cur.m.images.key||cur.m.answerKey.status==='已录入');
      const figures: string[] = [];
      for (let i = 0; i < cur.m.images.photos.length; i++) {
        const src = await getImageBlob(cur.m.images.photos[i]);
        if (!src) throw Error('缺少录题照片，请检查后再试');
        const bx = cur.boxes[i] || freshBoxes();
        const q = bx.key ? bx.question! : padBox(bx.question || FULL, 8);
        const stemCrop = await cropBlob(src, q);
        stems.push(stemCrop);
        labeled.push(await drawLabeledBoxes(stemCrop, bx.figures.map((f) => relativeBox(f, q)), figures.length + 1));
        for (const f of bx.figures) figures.push(await putImage(id, await cropBlob(src, padBox(f, 6), { figure: true, minEdge: 600 })));
        if (bx.answer&&!keepMine) mines.push(await cropBlob(src,bx.answer));
        if (bx.key&&!keepKey) keys.push(await cropBlob(src,bx.key));
      }
      if (!stems.length) throw new Error('没有照片');
      const stemId = await putImage(id, await stackBlobs(stems));
      const mineBlob = mines.length ? await stackBlobs(mines) : undefined;
      const mineId = mineBlob ? await putImage(id, mineBlob) : undefined;
      const keyBlob=keys.length?await stackBlobs(keys):undefined;
      const keyId=keyBlob?await putImage(id,keyBlob):undefined;
      setLabel('按框转写题目与所选答案…');
      const [stem, mine] = await Promise.all([
        transcribeStem(labeled, undefined, !figures.length),
        mineBlob ? transcribeHandwriting(mineBlob) : undefined,
      ]);
      for (const item of stem.boxes) figures.push(await putImage(id, await cropBlob(stems[item.page], padBox(item.box, 6), { figure: true, minEdge: 600 })));
      if(mineBlob&&!mine?.trim())throw Error('未识别出你的解答，请核对框选');
      const keyResult = keyBlob ? await transcribeAnswer(keyBlob, stem.stem) : stem.printedKey ? { answer: stem.printedKey, markdown: '' } : undefined;
      update((x) => ({
        ...x,
        stem: { markdown: stem.stem, options: stem.options.length ? stem.options : undefined },
        images:{...x.images,stem:stemId,figures:figures.length ? figures : x.images.figures,mine:x.images.mine||mineId,key:x.images.key||keyId},
        myAnswerText:x.myAnswerText?.trim()?x.myAnswerText:mine || stem.studentWork || x.myAnswerText,
        answerKey:keyResult&&x.answerKey.status==='稍后补' && (keyBlob || !x.images.key)?readKey(x.answerKey,keyResult,stem.options.length):x.answerKey,
      }));
      if(!cur.boxes.some(b=>(b.key&&keepKey)||(b.answer&&keepMine)))
        recognized.current = JSON.stringify([stemId, cur.m.images.photos, figures.length ? figures : cur.m.images.figures, mineId || cur.m.images.mine, keyId || cur.m.images.key, cur.boxes, stem.stem, stem.options]);
      setEditStem(false);
      const now = (await latest()).m;
      if (withDiag) startEntryDiagnosis(now);

    });
  };

  // ---------- 题干编辑 ----------
  /** 选图 → 先自动变清楚 → 打开编辑（白笔擦除、裁剪）→ 插入 */
  const insertFigure = (files: File[]) =>
    run('figure', '处理图片…', async () => {
      const queue: Blob[] = [];
      for (const f of files) queue.push(await cropBlob(await compressImage(f), FULL, { figure: true, keepColor: true, minEdge: 600 }));
      setImgEdit({ queue, replace: undefined });
    });
  const editFigure = async (i: number) => {
    const b = await getImageBlob(m.images.figures[i]);
    if (b) setImgEdit({ queue: [b], replace: i });
  };
  const imgEditDone = (blob: Blob) => {
    const job = imgEdit!;
    const rest = job.queue.slice(1);
    setImgEdit(rest.length ? { queue: rest } : null);
    run('figure', '保存图片…', async () => {
      const id = await putImage(m.id, blob);
      update((x) => {
        if (job.replace !== undefined) return { ...x, images: { ...x.images, figures: x.images.figures.map((f, j) => (j === job.replace ? id : f)) } };
        const n = x.images.figures.length + 1;
        const s = x.stem.markdown.trimEnd();
        return { ...x, images: { ...x.images, figures: [...x.images.figures, id] }, stem: { ...x.stem, markdown: `${s}${s ? '\n\n' : ''}[图${n}]` } };
      });
    });
  };
  const removeFigure = (i: number) =>
    update((x) => {
      const figures = x.images.figures.filter((_, j) => j !== i);
      // 后面的图号前移
      const md = x.stem.markdown.replace(/\[图\s*(\d+)\]\n*/g, (all, n) => {
        const k = Number(n);
        return k === i + 1 ? '' : k > i + 1 ? all.replace(String(k), String(k - 1)) : all;
      });
      return { ...x, images: { ...x.images, figures }, stem: { ...x.stem, markdown: md } };
    });
  const setOptions = (options: string[] | undefined) => update((x) => ({ ...x, stem: { ...x.stem, options: options?.length ? options : undefined } }));

  // ---------- 答案 ----------
  const setChoice = (choice: string[]) =>
    update((x) => ({ ...x, answerKey: { ...x.answerKey, origin:x.answerKey.origin||'手动录入',confirmed:false, choice, status: choice.length || x.answerKey.markdown?.trim() ? '已录入' : '稍后补' } }));
  const toggleChoice = (l: string) => {
    const cur = new Set(m.answerKey.choice || []);
    cur.has(l) ? cur.delete(l) : cur.add(l);
    setChoice([...cur].sort());
  };
  const toggleMine = (l: string) =>
    update((x) => {
      const cur = new Set(x.myChoice || []);
      cur.has(l) ? cur.delete(l) : cur.add(l);
      return touch('mine')({ ...x, myChoice: [...cur].sort() });
    });
  const setKeyMd = (v: string) =>
    update((x) => ({ ...x, answerKey: { ...x.answerKey, origin:x.answerKey.origin||'手动录入',confirmed:false, markdown: v, status: v.trim() || x.answerKey.choice?.length ? '已录入' : '稍后补' } }));
  const letters = (ans: string) => {
    const t = ans.replace(/[\s,，、]/g, '').toUpperCase();
    return m.stem.options?.length && /^[A-H]{1,8}$/.test(t) ? [...t].sort() : null;
  };
  const onKeyResult = (r: KeyResult) => {
    update(x=>({...x,answerKey:readKey(x.answerKey,r,x.stem.options?.length||0)}));
  };
  const useAiAnswer = () => {
    const a = m.diagnosis?.aiAnswer;
    if (!a) return;
    const l = letters(a);
    update(x=>({...x,answerKey:{origin:'AI 推算',confirmed:false,status:'已录入',choice:l||undefined,markdown:l?undefined:'答案：'+a+'（AI 算的，未核对）'}}));
  };

  const discard = async () => {
    if (variantId) return go('variants');
    if (sheetItemId) {
      if (await db.mistakes.get(m.id)) return go('sheet/' + sheetItemId);
      await db.images.where('mistakeId').equals(m.id).delete();
      return go('sheet/' + sheetItemId);
    }
    if (!confirm('放弃这道题？已拍的照片也会删掉。')) return;
    detachDraft(m.id);
    await db.images.where('mistakeId').equals(m.id).delete();
    await db.kv.delete(DRAFT_KEY);
    const fresh = newMistake(m.subject);
    fresh.source = { ...m.source };
    setD({ m: fresh, boxes: [] });
    setFullReflection(false);
    setPage(0);
    setJobs({});
    setErrs({});
  };

  const canSave = m.stem.markdown.trim().length > 0 || !!m.images.stem || pages > 0;
  /** 保存前等裁剪、生成、标注做完（否则结果会丢）；AI 诊断不等，回来后自动补进这道题 */
  const save = async () => {
    setSaving(true);
    try {
      while (pending.current.size) await Promise.allSettled([...pending.current]);
      await new Promise((r) => setTimeout(r, 0)); // 让最后一次 setState 生效
      const cur = live.current!.m;
      let final: Mistake = { ...cur, keepOriginalCapture: editId ? cur.keepOriginalCapture : keepOriginal || undefined, stem: { ...cur.stem, markdown: cur.stem.markdown.trim() } };
      const selected = editId ? [...removed].filter(id => mistakeImageRoles(final).some(row => row.id === id)) : [];
      if (selected.length) {
        if (!confirm('保存时仅移除本题选中的 ' + selected.length + ' 张图片。题面或答案可能缺图，其他记录仍在使用的图片会保留。继续？')) return;
        for (const id of selected) final = detachMistakeImage(final, id);
      }
      if (!editId && !fullReflection) final = withoutReflection(final, await loadSettings());
      detachDraft(cur.id);
      const append = live.current!.noteAppend || [];
      const captures = [...final.images.photos, ...(final.images.originals || []), ...(final.images.stem ? [final.images.stem] : [])];
      const proof = JSON.stringify([final.images.stem, final.images.photos, final.images.figures,
        final.images.mine, final.images.key, live.current!.boxes, final.stem.markdown, final.stem.options || []]);
      if (!editId && !sheetItemId && !variantId && !keepOriginal && recognized.current === proof && completeEntryImages(final) &&
          (await db.images.bulkGet([...final.images.figures, final.images.mine, final.images.key].filter((id): id is string => !!id))).every(Boolean)) {
        final.images = { ...final.images, photos: [], originals: undefined, stem: undefined };
      }
      await db.transaction('rw', db.mistakes, db.notes, db.images, db.kv, async () => {
        if (sheetItemId) {
          if (await db.mistakes.get(final.id)) return;
          const saved = await retainSheetOriginal(sheetItemId, final, keepOriginal);
          await db.mistakes.add(saved);
          if (final.images.photos.length && !saved.images.photos.length) await queuePhotoSync();
          await promoteSheetNote(final);
        } else if (variantId) {
          if (await db.mistakes.get(final.id)) return;
          await db.mistakes.add(final);
        } else {
          await saveMistake(final);
          await rememberDetachments(selected.map(id => ({ kind: 'mistake', record: final.id, id })));
          if (!editId && captures.length && !final.images.photos.length) await queuePhotoSync();
        }
        if (append.length) {
          let note = await ensureMistakeNote(final);
          for (const body of append) {
            if (!note.markdown.includes(clipBlock(body, {}))) note = await saveClip(note.id, body, {});
          }
        }
      });
      if (sheetItemId) {
        try { await removeUnusedEntryCaptures(final.id, captures); } catch { /* Saved; preserve any uncertain blobs. */ }
        return go('sheet/' + sheetItemId);
      }
      if (variantId) return go('variants');
      await afterSaved(final.id);
      if (selected.length) {
        try { await removeUnusedEntryCaptures(final.id, selected); } catch { /* Other references keep the file. */ }
      }

      if (!editId) {
        await db.kv.delete(DRAFT_KEY);
        try { await removeUnusedEntryCaptures(final.id, captures); } catch { /* Saved; preserve any uncertain blobs. */ }
        localStorage.setItem('lastSubject', cur.subject);
        localStorage.setItem('lastSource', cur.source.kind);
      }
      go(`m/${cur.id}`);
    } catch (error) {
      alert('保存失败，原图已保留。' + explainError(error));
    } finally {
      setSaving(false);
    }
  };

  const busy = Object.values(jobs).filter(Boolean) as string[];
  const touched = new Set(m.touched || []);
  const aiPicked = !!m.diagnosis?.atEntry;
  const ai = (k: Touch) => aiPicked && !touched.has(k);

  return (
    <div className="page">
      <h1>{editId ? '编辑错题' : '＋ 录题'}</h1>
      {sheetItemId && m.sheetExplain && (
        <details>
          <summary>整页批改的解析与追问</summary>
          <FigMd text={m.sheetExplain} figures={m.images.figures} />
        </details>
      )}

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
        </div>
        <div className="row wrap" style={{ marginTop: 10 }}>
          <select
            value={m.source.kind}
            onChange={(e) => update((x) => ({ ...x, source: { ...x.source, kind: e.target.value as Mistake['source']['kind'] } }))}
            style={{ width: 'auto' }}
          >
            {SOURCE_KINDS.map((k) => (
              <option key={k}>{k}</option>
            ))}
          </select>
          <input type="date" value={m.source.date} onChange={(e) => update((x) => ({ ...x, source: { ...x.source, date: e.target.value } }))} />
          <input
            placeholder="备注（如：第 12 题）"
            value={m.source.note || ''}
            onChange={(e) => update((x) => ({ ...x, source: { ...x.source, note: e.target.value } }))}
            style={{ flex: 1, minWidth: 160 }}
          />
        </div>
      </Card>

      <Card
        title="① 拍题"
        actions={pages > 0 && <FilePick label="＋加一页" onFiles={(f) => pickPhotos(f)} multiple />}
      >
        {!editId && pages > 0 && <label className="check">
          <input type="checkbox" checked={keepOriginal} disabled={saving}
            onChange={e => { const checked = e.target.checked; setD(cur => cur && ({ ...cur, keepOriginal: checked })); }} />
          保留原截图
        </label>}
        {!editId && pages > 0 && !keepOriginal && <p className="muted small">资料完整时，保存后清理多余原截图。必要图、作答证据及识别不全的照片会保留。</p>}
        {editId && <MistakePhotos mistake={m} removed={removed} onToggle={saving ? undefined : id =>
          setRemoved(current => new Set(current.has(id) ? [...current].filter(x => x !== id) : [...current, id]))} />}
        {editId && removed.size > 0 && <p className="small muted">已标记 {removed.size} 张。保存前可撤销，取消编辑不会移除。</p>}
        {pages === 0 && (
          <div className="empty-photo">
            <FilePick label="📷 拍照 / 选图" onFiles={(f) => pickPhotos(f)} multiple primary />
            <p className="muted small">拍完先裁剪，保留这道题、自己的解答和标准答案（如有）。题目分在两页的，选两张，或者之后点「＋加一页」。</p>
          </div>
        )}
        {pages > 1 && (
          <div className="row wrap pages">
            {m.images.photos.map((id, i) => (
              <button key={id} className={`chip ${i === pi ? 'on' : ''}`} onClick={() => setPage(i)}>
                第 {i + 1} 页{d.boxes[i]?.figures.length ? ` · ${d.boxes[i].figures.length} 图` : ''}
              </button>
            ))}
          </div>
        )}
        {pages > 0 && photoURL && (
          <>
            <details>
            <summary>手动调整识别区域</summary>
            <BoxEditor
              key={`${pi}:${m.images.photos[pi]}`}
              src={photoURL}
              boxes={d.boxes[pi] || freshBoxes()}
              initial="question"
              figOffset={figOffset}
              busy={jobs.generate}
              onChange={(b) => update((x) => x, (bs) => bs.map((old, j) => (j === pi ? b : old)))}
            />
            <div className="row wrap" style={{ marginTop: 8 }}>
              <button className="ghost small" onClick={() => recrop(pi)}>
                ✂️ 重新裁剪
              </button>
              <FilePick label="换这张照片" className="ghost small" onFiles={(f) => pickPhotos(f.slice(0, 1), pi)} />
              {pages > 1 && (
                <>
                  <button className="ghost small" disabled={pi === 0} onClick={() => movePage(pi, -1)}>
                    ← 前移
                  </button>
                  <button className="ghost small" disabled={pi === pages - 1} onClick={() => movePage(pi, 1)}>
                    后移 →
                  </button>
                </>
              )}
              <button className="ghost small danger" onClick={() => removePage(pi)}>
                删除这页
              </button>
            </div>
            <p className="muted small">
              合拍时分别框「题目」「我的解答」「标准答案/解析」，再点生成。后两项可留空，也可在下方单独拍照或填写。已有解答或标准答案的对应框会跳过，保留原内容。
            </p>
            </details>
            <div className="gen-bar">
              <label className="check">
                <input type="checkbox" checked={withDiag} onChange={(e) => setWithDiag(e.target.checked)} />
                同时 AI 诊断（看你的做题痕迹，预选结果、错因、题型、课次、难度）
              </label>
              <button className="primary" disabled={!!jobs.generate || !!jobs.photo || reading>0} onClick={generate}>
                {jobs.generate ? jobs.generate : m.stem.markdown.trim() ? '↻ 重新生成题目' : `✨ 自动识别题目和选项${pages > 1 ? `（${pages} 页）` : ''}${totalFigBoxes ? ` · ${totalFigBoxes} 个图` : ''}`}
              </button>
            </div>
          </>
        )}
        {errs.photo && <p className="err">{errs.photo}</p>}
        {errs.generate && <p className="err">生成失败：{errs.generate}。可以再点一次，或者在下面手动输入题干。</p>}
      </Card>

      {(entry.running || entry.error || aiPicked) && (
        <Card className="diag-status">
          {entry.running ? (
            <p>
              <span className="spinner" /> AI 正在看你的做题痕迹诊断…会自动预选下面的结果、题型、课次和难度。<b>不用等，现在保存也可以</b>，诊断完会自动补进这道题。
            </p>
          ) : entry.error ? (
            <p className="err">
              AI 诊断失败：{entry.error}{' '}
              <button className="small" onClick={() => startEntryDiagnosis(m)}>
                重试
              </button>
            </p>
          ) : (
            <>
              <p>
                <Badge tone="ok">AI 已诊断</Badge> 已预选：{m.outcome}
                {m.questionTypeId ? ` · ${typeLabel(m.questionTypeId)}` : ''}
                {m.difficulty ? ` · 难度 ${m.difficulty}` : ''}
                {m.diagnosis?.causeCodes.length ? ` · 错因 ${m.diagnosis.causeCodes.length} 个（复盘时看）` : ''}。不对的直接改。
              </p>
              {m.diagnosis?.aiAnswer && m.answerKey.status === '稍后补' && (
                <p className="small">
                  手边没有答案？
                  <button className="small" onClick={useAiAnswer}>
                    先用 AI 算的答案（未核对）
                  </button>
                </p>
              )}
            </>
          )}
        </Card>
      )}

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
            <MathText
              value={m.stem.markdown}
              rows={6}
              label="题干"
              placeholder="题干（公式点「∑ 公式」用键盘输入）"
              onChange={(v) => update((x) => ({ ...x, stem: { ...x.stem, markdown: v } }))}
            />
            <label className="check">
              <input type="checkbox" checked={!!m.stem.options} onChange={(e) => setOptions(e.target.checked ? ['', '', '', ''] : undefined)} />
              选择题
            </label>
            {m.stem.options?.map((o, i) => (
              <div className="row opt-edit" key={i}>
                <b>{LETTERS[i]}</b>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <MathText value={o} rows={1} onChange={(v) => setOptions(m.stem.options!.map((x, j) => (j === i ? v : x)))} />
                </div>
                <button className="ghost" onClick={() => setOptions(m.stem.options!.filter((_, j) => j !== i))} aria-label="删除选项">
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
          <p className="muted">{jobs.generate ? '生成中…' : '点上面的「自动识别题目和选项」，或者点「改文字」自己输入。'}</p>
        )}
        {errs.figure && <p className="err">插入图片失败：{errs.figure}</p>}
        {m.images.figures.length > 0 && (
          <div className="thumbs" style={{ marginTop: 10 }}>
            {m.images.figures.map((id, i) => (
              <Thumb key={id} id={id} label={`图${i + 1}`} onRemove={() => removeFigure(i)} onEdit={() => editFigure(i)} />
            ))}
          </div>
        )}
      </Card>

      <QuestionUnderstanding compact options={m.stem.options} value={m.understanding}
        onChange={understanding => update(x => ({ ...x, understanding }))} />
      <Card title="③ 我的解答（可选）">
        {m.stem.options && (
          <div className="row wrap" style={{ marginBottom: 10 }}>
            <span className="muted small">我选的</span>
            <div className="seg wrap">
              {m.stem.options.map((_, i) => (
                <button key={i} className={m.myChoice?.includes(LETTERS[i]) ? 'on' : ''} onClick={() => toggleMine(LETTERS[i])}>
                  {LETTERS[i]}
                </button>
              ))}
            </div>
            <AiMark show={ai('mine') && !!m.myChoice?.length} />
          </div>
        )}
        {m.images.mine && <Thumb id={m.images.mine} label="解答原图" onRemove={() => update((x) => ({ ...x, images: { ...x.images, mine: undefined } }))} />}
        <AnswerInput
          onBusy={onReading}
          kind="mine"
          value={m.myAnswerText || ''}
          onChange={(v) => update((x) => ({ ...x, myAnswerText: v }))}
          onPhoto={async (b) => {
            const id = await putImage(m.id, b);
            update((x) => ({ ...x, images: { ...x.images, mine: id } }));
          }}
          placeholder="原样写下你的解答，不用改对（没做可以空着）"
          rows={3}
        />
      </Card>

      <Card title="④ 标准答案 / 解析（可选）">
        {m.stem.options && (
          <div className="row wrap" style={{ marginBottom: 10 }}>
            <span className="muted small">选项</span>
            <div className="seg wrap">
              {m.stem.options.map((_, i) => (
                <button key={i} className={m.answerKey.choice?.includes(LETTERS[i]) ? 'on' : ''} onClick={() => toggleChoice(LETTERS[i])}>
                  {LETTERS[i]}
                </button>
              ))}
            </div>
          </div>
        )}
        {m.images.key && <Thumb id={m.images.key} label="答案原图" onRemove={() => update((x) => ({ ...x, images: { ...x.images, key: undefined } }))} />}
        <AnswerInput
          onBusy={onReading}
          kind="key"
          value={m.answerKey.markdown || ''}
          onChange={setKeyMd}
          stemHint={m.stem.markdown}
          onKeyResult={onKeyResult}
          onPhoto={async (b) => {
            const id = await putImage(m.id, b);
            update((x) => ({ ...x, images: { ...x.images, key: id } }));
          }}
          placeholder={m.stem.options ? '解析（可选）' : '答案 / 解析'}
        />
        <p className="small muted">
          {m.answerKey.status === '稍后补' ? '暂时没有答案也可以保存，标为「稍后补」。' : <label><input type="checkbox" checked={!!m.answerKey.confirmed} onChange={e=>{const confirmed=e.target.checked;update(x=>({...x,answerKey:{...x.answerKey,confirmed}}))}}/>我已核对 · {answerOrigin(m.answerKey)}</label>}
        </p>
      </Card>

      <Card
        title="⑤ 结果、题型、课次、难度"
      >
        <div className="field-row">
          <span className="field-l">
            结果 <AiMark show={ai('outcome')} />
          </span>
          <div className="seg wrap">
            {OUTCOMES.map((o) => (
              <button key={o} className={m.outcome === o ? 'on' : ''} onClick={() => update((x) => touch('outcome')({ ...x, outcome: o }))}>
                {o === '好题' ? '⭐ 好题' : o}
              </button>
            ))}
          </div>
        </div>
        <div className="field-row">
          <span className="field-l">
            题型 <AiMark show={ai('type') && !!m.questionTypeId} />
          </span>
          <TypePicker subject={m.subject} value={m.questionTypeId} onChange={(id) => update((x) => touch('type')({ ...x, questionTypeId: id }))} />
        </div>
        <div className="field-row">
          <span className="field-l">
            课次 <AiMark show={ai('nodes') && m.nodeIds.length > 0} />
          </span>
          <FindNoteNodes key={m.subject} subject={m.subject} content={[m.stem.markdown, ...(m.stem.options || [])].join('\n')}
            auto={!editId && !!(sheetItemId || variantId || recognized.current)}
            value={m.nodeIds} onChange={ids => update(x => touch('nodes')({ ...x, nodeIds: ids }))} />
          <NodePicker subject={m.subject} value={m.nodeIds} onChange={(ids) => update((x) => touch('nodes')({ ...x, nodeIds: ids }))} />
        </div>
        <div className="field-row">
          <span className="field-l">
            难度 <AiMark show={ai('difficulty') && !!m.difficulty} />
          </span>
          <div className="seg">
            {[1, 2, 3, 4, 5].map((n) => (
              <button key={n} className={m.difficulty === n ? 'on' : ''} onClick={() => update((x) => touch('difficulty')({ ...x, difficulty: n }))}>
                {n}
              </button>
            ))}
          </div>
        </div>
      </Card>

      <EntryNoteDraft key={m.id} mistake={m} pending={d.noteAppend || []} disabled={saving}
        onAppend={body => setD(current => current && ({ ...current, noteAppend: [...new Set([...(current.noteAppend || []), body])] }))}
        onRemove={index => setD(current => current && ({ ...current, noteAppend: current.noteAppend?.filter((_, i) => i !== index) }))} />
      <div className="sticky-actions row wrap">
        {!editId && <label className="small check"><input type="checkbox" checked={fullReflection} disabled={saving}
          onChange={e => setFullReflection(e.target.checked)} />先做完整复盘</label>}
        <button className="primary" disabled={!canSave || saving || reading>0} onClick={save}>
          {saving ? '保存中…' : editId ? '保存修改' : sheetItemId ? '保存并返回批改' : variantId ? '保存并返回变式' : '保存，去订正'}
        </button>
        {editId && <button disabled={saving} onClick={() => go('m/' + m.id)}>取消编辑</button>}
        {!editId && (
          <button className="ghost danger" disabled={saving} onClick={discard}>
            {sheetItemId ? "取消并返回批改" : variantId ? "取消并返回变式" : "放弃"}
          </button>
        )}
        {busy.length > 0 && (
          <span className="muted small">
            {busy.join(' · ')}
            {saving ? '（等它做完就保存）' : '（现在点保存也可以，会等它做完）'}
          </span>
        )}
        {!busy.length && entry.running && <span className="muted small">AI 诊断在后台进行，保存后会自动补上</span>}
      </div>

      {imgEdit && (
        <ImageEditor
          key={`${imgEdit.queue.length}:${imgEdit.replace ?? 'new'}`}
          src={imgEdit.queue[0]}
          title={imgEdit.replace !== undefined ? `编辑图${imgEdit.replace + 1}` : imgEdit.queue.length > 1 ? `插入的图（还有 ${imgEdit.queue.length - 1} 张）` : '插入的图'}
          onCancel={() => setImgEdit(imgEdit.queue.length > 1 ? { queue: imgEdit.queue.slice(1) } : null)}
          onDone={imgEditDone}
        />
      )}
      {crop && (
        <PhotoCropper
          key={crop.queue.length}
          src={crop.queue[0]}
          title={crop.queue.length > 1 ? `裁剪（还有 ${crop.queue.length - 1} 张）：只留这道题` : '裁剪：保留本题和要转写的解答、标准答案'}
          onCancel={() => (crop.queue.length > 1 ? setCrop({ ...crop, queue: crop.queue.slice(1) }) : setCrop(null))}
          onDone={(b) => cropDone(b)}
        />
      )}
    </div>
  );
}
