import { useRef, useState } from 'react';
import { updateNoteVariant, type NoteVariant } from '../lib/noteVariants';
import { db } from '../lib/db';
import { putImage, useImageURL } from '../lib/mistakes';
import { dayStart } from '../lib/srs';
import ScratchBoard, { type ScratchBoardHandle } from './ScratchBoard';
import QuestionView, { FigMd, LETTERS, Options } from './QuestionView';
import Tutor from './Tutor';

export default function SourcePractice({ exercise, onDone }: { exercise: NoteVariant; onDone: () => void }) {
  const [revealed, setRevealed] = useState(!!exercise.doneAt && (!exercise.nextReviewAt || exercise.nextReviewAt > Date.now()));
  const [picked, setPicked] = useState<string[]>(revealed ? exercise.myChoice || [] : []);
  const [ink, setInk] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [graded, setGraded] = useState(revealed);
  const [showBoard] = useState(!revealed);
  const savedWork = useImageURL(exercise.work?.[0]);
  const board = useRef<ScratchBoardHandle>(null);
  const answer = exercise.answer.replace(/[\s,，、]/g, '').toUpperCase();
  const isChoice = !!exercise.options?.length;
  const choiceKey = isChoice && /^[A-H]+$/.test(answer) && [...answer].every(letter => LETTERS.indexOf(letter) < exercise.options!.length)
    ? [...new Set(answer)].sort().join('') : '';
  async function record(correct: boolean) {
    if (saving || graded) return;
    setSaving(true);
    setError('');
    try {
      const at = Date.now();
      const snapshot = await board.current?.exportImage();
      await db.transaction('rw', db.kv, db.images, async () => {
        const id = snapshot ? await putImage('source-practice-' + exercise.pid, snapshot) : undefined;
        await updateNoteVariant(exercise.pid, current => ({
          ...current, work: id ? [id] : undefined, doneAt: at, doneCorrect: correct,
          nextReviewAt: dayStart(at, correct ? 7 : 1), myChoice: picked,
          attempts: [...(current.attempts || []), { at, correct, choice: picked.length ? picked : undefined }],
        }));
      });
      setGraded(true);
      setRevealed(true);
      onDone();
    } catch { setError('复习结果未保存，请重试'); }
    finally { setSaving(false); }
  }
  return <li className="card">
    <h2>变式练习</h2>
    <div className="row wrap small">
      {exercise.sources.map(source => <a key={source.kind + source.id} href={'#/' + (source.kind === 'note' ? 'note' : 'm') + '/' + source.id}>
        {source.kind === 'note' ? 'Notes' : '错题'} · {source.title}
      </a>)}
    </div>
    <QuestionView stem={exercise.stem} figures={exercise.figures} />
    {isChoice && <>
      <Options options={exercise.options!} figures={exercise.figures}
        marks={Object.fromEntries(picked.map(letter => [LETTERS.indexOf(letter), 'sel']))} />
      <div className="row wrap">
        {exercise.options!.map((_, index) => {
          const letter = LETTERS[index];
          return <button key={letter} disabled={revealed} aria-pressed={picked.includes(letter)}
            className={picked.includes(letter) ? 'on' : ''} onClick={() =>
              setPicked(previous => previous.includes(letter) ? previous.filter(x => x !== letter) : [...previous, letter])}>
            {letter}
          </button>;
        })}
      </div>
    </>}
    {!isChoice && showBoard && <fieldset disabled={revealed} style={{ minWidth: 0, border: 0, padding: 0, pointerEvents: revealed ? 'none' : undefined }}>
      <ScratchBoard ref={board} pencilFirst onInk={setInk} height="min(40vh, 390px)" />
    </fieldset>}
    {!showBoard && savedWork && <img src={savedWork} alt="上次作答" className="work-photo" />}
    {!revealed && <div className="row wrap">
      <button className="primary" disabled={saving || (isChoice ? !picked.length : !ink)} onClick={() => {
        if (choiceKey) void record([...picked].sort().join('') === choiceKey);
        else setRevealed(true);
      }}>交卷看答案</button>
      <button onClick={() => setRevealed(true)}>不会，先看解析</button>
    </div>}
    {revealed && <>
      <p><b>答案</b> <FigMd text={exercise.answer} inline /></p>
      <FigMd text={exercise.solution} figures={exercise.figures} />
      {graded ? <p role="status">{exercise.doneCorrect ? '已记录做对' : '已记录待巩固'}</p> : <div className="row wrap">
        <button disabled={saving || (isChoice ? !picked.length : !ink)} onClick={() => record(choiceKey ? [...picked].sort().join('') === choiceKey : true)}>做对了</button>
        <button disabled={saving} onClick={() => record(false)}>还要练</button>
      </div>}
      <Tutor context={JSON.stringify({题面: exercise.stem, 选项: exercise.options, 答案: exercise.answer,
        解析: exercise.solution, 我的选择: picked, 来源: exercise.sources.map(source => source.title)})}
        figures={exercise.figures} scopeOptions={exercise.options || []} turns={exercise.tutoring}
        onTurn={turn => updateNoteVariant(exercise.pid, current => ({ ...current, tutoring: [...(current.tutoring || []), turn] }))}
        getWork={async () => (await board.current?.exportImage()) || (exercise.work?.[0] ? (await db.images.get(exercise.work[0]))?.blob || null : null)} />
    </>}
    {error && <p role="alert">{error}</p>}
  </li>;
}
