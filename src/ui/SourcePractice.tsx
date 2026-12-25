import { Badge } from '../components';
import { useLive } from '../lib/mistakes';
import { useRef, useState } from 'react';
import { updateNoteVariant, type NoteVariant } from '../lib/noteVariants';
import { db } from '../lib/db';
import { putImage, useImageURL } from '../lib/mistakes';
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
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const board = useRef<ScratchBoardHandle>(null);
  const busy = useRef(false);
  const choice = history ? exercise.myChoice || [] : submission?.choice || picked;
  const workId = history ? exercise.work?.[0] : submission?.work;
  const savedWork = useImageURL(workId);
  const answer = exercise.answer.replace(/[\s,，、]/g, '').toUpperCase();
  const isChoice = !!exercise.options?.length;
  const choiceKey = isChoice && /^[A-H]+$/.test(answer) && [...answer].every(letter => LETTERS.indexOf(letter) < exercise.options!.length)
    ? [...new Set(answer)].sort().join('') : '';

  function finish(current: NoteVariant, correct: boolean, selected: string[], work?: string): NoteVariant {
    const at = Date.now();
    return {
      ...current, submission: undefined, work: work ? [work] : undefined,
      doneAt: at, doneCorrect: correct, nextReviewAt: dayStart(at, correct ? 7 : 1), myChoice: selected,
      attempts: [...(current.attempts || []), { at, correct, choice: selected.length ? selected : undefined }],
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
      const snapshot = blank ? null : await board.current?.exportImage();
      const correct = blank ? false : choiceKey ? [...selected].sort().join('') === choiceKey : undefined;
      await db.transaction('rw', db.kv, db.images, async () => {
        const work = snapshot ? await putImage('source-practice-' + exercise.pid, snapshot) : undefined;
        await updateNoteVariant(exercise.pid, current => correct === undefined
          ? { ...current, submission: { choice: selected, work } }
          : finish(current, correct, selected, work));
      });
      if (correct !== undefined) onDone();
    });
  }

  function grade(correct: boolean) {
    if (!submission) return;
    return run(async () => {
      await updateNoteVariant(exercise.pid, current => finish(current, correct, submission.choice, submission.work));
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
    {!isChoice && !revealed && <ScratchBoard ref={board} pencilFirst onInk={setInk} height="min(40vh, 390px)" />}
    {!revealed && <div className="row wrap">
      <button className="primary" disabled={saving || (isChoice ? !picked.length : !ink)} onClick={() => submit()}>交卷看答案</button>
      <button disabled={saving} onClick={() => {
        if (confirm('确定交空卷？会记录为待巩固，交卷后可看解析。')) void submit(true);
      }}>不会，交空卷</button>
    </div>}
    {revealed && <div className="vans">
      {savedWork && <div><img src={savedWork} alt="我的作答" className="work-photo" />
        {history && workId && <a className="small" href={'#/images?image=' + encodeURIComponent(workId)}>管理作答照片</a>}</div>}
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
        解析: exercise.solution, 我的选择: choice, 来源: exercise.sources.map(source => source.title)})}
        figures={exercise.figures} scopeOptions={exercise.options || []} turns={exercise.tutoring}
        onTurn={turn => updateNoteVariant(exercise.pid, current => ({ ...current, tutoring: [...(current.tutoring || []), turn] }))}
        getWork={async () => workId ? (await db.images.get(workId))?.blob || null : null} />
    </div>}
    {error && <p role="alert">{error}</p>}
  </li>;
}
