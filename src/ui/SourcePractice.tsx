import VariantWork from './VariantWork';
import { compressImage } from '../lib/image';
import { Badge } from '../components';
import { useLive } from '../lib/mistakes';
import { useRef, useState } from 'react';
import { submissionImages, updateNoteVariant, type NoteVariant } from '../lib/noteVariants';
import { db } from '../lib/db';
import { putImage } from '../lib/mistakes';
import { dayStart } from '../lib/srs';
import ScratchBoard, { type ScratchBoardHandle } from './ScratchBoard';
import QuestionView, { FigMd, LETTERS, Options } from './QuestionView';
import Tutor from './Tutor';

export default function SourcePractice({ exercise, number, history, onDone }: {
  exercise: NoteVariant;
  number: number;
  history: boolean;
  onDone: () => void;
}) {
  const recorded = useLive(() => db.mistakes.get('variant-' + exercise.pid), [exercise.pid]);
  const submission = history ? undefined : exercise.submission;
  const revealed = history || !!submission;
  const [picked, setPicked] = useState<string[]>([]);
  const [ink, setInk] = useState(false);
  const [photos, setPhotos] = useState<Blob[]>([]);
  const [autoText, setAutoText] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const board = useRef<ScratchBoardHandle>(null);
  const busy = useRef(false);
  const choice = history ? exercise.myChoice || [] : submission?.choice || picked;
  const work = history ? exercise.work || [] : submissionImages(submission);
  const workText = history ? exercise.workText : submission?.workText;
  const answer = exercise.answer.replace(/[\s,，、]/g, '').toUpperCase();
  const isChoice = !!exercise.options?.length;
  const choiceKey = isChoice && /^[A-H]+$/.test(answer) && [...answer].every(letter => LETTERS.indexOf(letter) < exercise.options!.length)
    ? [...new Set(answer)].sort().join('') : '';

  function finish(current: NoteVariant, correct: boolean, selected: string[], work?: string[], workText?: string): NoteVariant {
    const at = Date.now();
    return {
      ...current, submission: undefined, work, workText,
      doneAt: at, doneCorrect: correct, nextReviewAt: dayStart(at, correct ? 14 : 3), myChoice: selected,
      attempts: [...(current.attempts || []), { at, correct, choice: selected.length ? selected : undefined, workText }],
    };
  }

  async function run(action: () => Promise<void>) {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setError('');
    try { await action(); }
    catch { setError('作答未保存，请重试'); }
    finally { busy.current = false; setSaving(false); }
  }

  function submit(blank = false) {
    return run(async () => {
      const selected = blank ? [] : picked;
      const snapshot = blank || !ink ? null : await board.current?.exportImage();
      const pages = blank ? [] : [...photos, ...(snapshot ? [snapshot] : [])];
      const correct = blank ? false : choiceKey ? [...selected].sort().join('') === choiceKey : undefined;
      await db.transaction('rw', db.kv, db.images, async () => {
        const ids: string[] = [];
        for (const page of pages) ids.push(await putImage('source-practice-' + exercise.pid, page));
        await updateNoteVariant(exercise.pid, current => correct === undefined
          ? { ...current, submission: { choice: selected, work: ids[0], moreWork: ids.slice(1) } }
          : finish(current, correct, selected, ids.length ? ids : undefined));
      });
      if (pages.length && !isChoice) setAutoText(true);
      setPhotos([]);
      if (correct !== undefined) onDone();
    });
  }

  function grade(correct: boolean) {
    if (!submission) return;
    return run(async () => {
      await updateNoteVariant(exercise.pid, current => finish(current, correct, submission.choice, submissionImages(current.submission), current.submission?.workText));
      onDone();
    });
  }

  return <li className="vitem card">
    {revealed ? <div className="row wrap small" style={{ justifyContent: 'space-between' }}>
      <span className="muted">{number}. {exercise.subject}</span>
      {history && exercise.doneAt && <Badge tone={exercise.doneCorrect === false ? 'bad' : 'ok'}>
        {exercise.doneCorrect === undefined ? '已交卷' : exercise.doneCorrect ? '✓ 做对' : '✗ 做错'} · {new Date(exercise.doneAt).toLocaleDateString('zh-CN', { month: 'numeric', day: 'numeric' })}
      </Badge>}
    </div> : <div className="small muted">{number}.</div>}
    {revealed && <div className="row wrap small">
      {exercise.sources.map(source => <a key={source.kind + source.id} href={'#/' + (source.kind === 'note' ? 'note' : 'm') + '/' + source.id}>
        {source.kind === 'note' ? 'Notes' : '错题'} · {source.title}
      </a>)}
    </div>}
    <QuestionView stem={exercise.stem} figures={exercise.figures} />
    {isChoice && <>
      <Options options={exercise.options!} figures={exercise.figures}
        marks={Object.fromEntries(choice.map(letter => [LETTERS.indexOf(letter), 'sel']))} />
      {!revealed && <div className="row wrap">
        <span className="small">我选：</span>
        {exercise.options!.map((_, index) => {
          const letter = LETTERS[index];
          return <button key={letter} disabled={saving} aria-pressed={picked.includes(letter)}
            className={picked.includes(letter) ? 'on' : ''} onClick={() =>
              setPicked(previous => previous.includes(letter) ? previous.filter(x => x !== letter) : [...previous, letter])}>
            {letter}
          </button>;
        })}
      </div>}
    </>}
    {!isChoice && !revealed && <>
      <label className="btn-like">拍照 / 选图片
        <input type="file" accept="image/*" multiple hidden aria-label="上传作答" disabled={uploading || saving}
          onChange={async e => {
            const files = [...(e.target.files || [])];
            e.target.value = '';
            if (!files.length) return;
            setUploading(true);
            try {
              const next = await Promise.all(files.map(file => compressImage(file, 2000)));
              setPhotos(previous => [...previous, ...next]);
            } catch { setError('图片未读入，请重新选择'); }
            finally { setUploading(false); }
          }} />
      </label>
      {photos.map((_, index) => <button key={index} type="button" disabled={saving} onClick={() =>
        setPhotos(current => current.filter((_, i) => i !== index))}>移除未交卷图片 {index + 1}</button>)}
      <ScratchBoard ref={board} pencilFirst onInk={setInk} height="min(40vh, 390px)" />
    </>}
    {!revealed && <div className="row wrap">
      <button className="primary" disabled={saving || uploading || (isChoice ? !picked.length : !ink && !photos.length)} onClick={() => submit()}>交卷看答案</button>
      <button disabled={saving} onClick={() => {
        if (confirm('确定交空卷？会记录为待巩固，交卷后可看解析。')) void submit(true);
      }}>不会，交空卷</button>
    </div>}
    {revealed && <div className="vans">
      {!isChoice && <VariantWork ids={work} text={workText} auto={autoText} saveText={async (text, before) => {
        let saved = false;
        await updateNoteVariant(exercise.pid, current => {
          if (submission && current.submission && submissionImages(current.submission).join() === work.join() && current.submission.workText === before) {
            saved = true;
            return { ...current, submission: { ...current.submission, workText: text } };
          }
          if (current.doneAt && (current.work || []).join() === work.join() && current.workText === before) {
            saved = true;
            return { ...current, workText: text, attempts: current.attempts?.map((row, i, rows) => i === rows.length - 1 ? { ...row, workText: text } : row) };
          }
          return current;
        });
        if (!saved) throw Error('作答已变化');
      }} />}
      {choice.length > 0 && <p>我的选择：{choice.join('、')}</p>}
      <p><b>答案</b> <FigMd text={exercise.answer} inline /></p>
      <p><b>解析</b></p>
      <FigMd text={exercise.solution} figures={exercise.figures} />
      {history ? <p role="status">{exercise.doneCorrect ? '已记录做对' : '已记录待巩固'}</p> : <div className="row wrap">
        <button disabled={saving} onClick={() => grade(true)}>做对了</button>
        <button disabled={saving} onClick={() => grade(false)}>还要练</button>
      </div>}
      {history && exercise.doneCorrect === false && (recorded
        ? <a href={'#/m/' + recorded.id}>查看已录入的错题</a>
        : <p>加入错题本？ <a className="btn-like" href={'#/variant-entry/' + exercise.pid}>加入错题本</a></p>)}
      <Tutor context={JSON.stringify({题面: exercise.stem, 选项: exercise.options, 答案: exercise.answer,
        解析: exercise.solution, 我的选择: choice, 我的作答: workText, 来源: exercise.sources.map(source => source.title)})}
        figures={exercise.figures} scopeOptions={exercise.options || []} turns={exercise.tutoring}
        onTurn={turn => updateNoteVariant(exercise.pid, current => ({ ...current, tutoring: [...(current.tutoring || []), turn] }))}
        getWork={async () => !workText && work[0] ? (await db.images.get(work[0]))?.blob || null : null} />
    </div>}
    {error && <p role="alert">{error}</p>}
  </li>;
}
