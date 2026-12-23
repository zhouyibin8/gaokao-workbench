/**
 * 组卷打印（SPEC 4.7）：错题库里勾选的题排成一张卷子，答案和解析集中放在最后单独一页。
 * 选择的题 id 存在 sessionStorage 'printIds'。
 */
import { useState } from 'react';
import { db } from '../lib/db';
import { useLive } from '../lib/mistakes';
import type { Mistake } from '../lib/types';
import QuestionView, { FigMd } from '../ui/QuestionView';
import { AnswerKey } from './MistakePage';
import { MistakeNoteShow, NoteView } from '../ui/MistakeNote';

export const PRINT_KEY = 'printIds';
export function getPrintIds(): string[] {
  try {
    return JSON.parse(sessionStorage.getItem(PRINT_KEY) || '[]');
  } catch {
    return [];
  }
}
export function setPrintIds(ids: string[]) {
  sessionStorage.setItem(PRINT_KEY, JSON.stringify(ids));
}

export default function PrintPage({ go }: { go: (r: string) => void }) {
  const ids = getPrintIds();
  const ms = useLive(async () => (await db.mistakes.bulkGet(ids)).filter((m): m is Mistake => !!m && !m.deletedAt), [ids.join(',')]);
  const [title, setTitle] = useState(`错题重做卷 · ${new Date().toLocaleDateString()}`);
  const [space, setSpace] = useState(true);
  const [answers, setAnswers] = useState(true);
  const [variants, setVariants] = useState(false);
  if (!ms) return <p className="muted">加载中…</p>;
  return (
    <div className="page print-paper">
      <div className="no-print">
        <div className="row wrap" style={{ justifyContent: 'space-between' }}>
          <h1>组卷打印 <span className="muted small">{ms.length} 题</span></h1>
          <div className="row">
            <button onClick={() => go('list')}>回错题库</button>
            <button className="primary" disabled={!ms.length} onClick={() => window.print()}>
              打印 / 存 PDF
            </button>
          </div>
        </div>
        {!ms.length && <p className="muted">还没选题：到错题库点「组卷」，勾选要打印的题。</p>}
        <div className="row wrap small">
          <input value={title} onChange={(e) => setTitle(e.target.value)} style={{ flex: 1, minWidth: 240 }} aria-label="卷子标题" />
          <label className="check">
            <input type="checkbox" checked={space} onChange={(e) => setSpace(e.target.checked)} /> 每题后留作答空白
          </label>
          <label className="check">
            <input type="checkbox" checked={answers} onChange={(e) => setAnswers(e.target.checked)} /> 最后附答案页
          </label>
          <label className="check">
            <input type="checkbox" checked={variants} onChange={(e) => setVariants(e.target.checked)} /> 有变式题的用变式题
          </label>
        </div>
        <hr />
      </div>
      <h2 className="print-title">{title}</h2>
      <ol className="print-qs">
        {ms.map((m, i) => {
          const v = variants ? m.variants[m.variants.length - 1] : undefined;
          return (
            <li key={m.id} className="print-q">
              <div className="small muted">
                {m.subject} · {m.source.kind} {m.source.date}
                {v ? ' · 变式' : ''}
              </div>
              <QuestionView number={i + 1} stem={v ? v.stem : m.stem.markdown} options={v ? v.options : m.stem.options} figures={v ? v.figures || [] : m.images.figures} />
              {space && <div className="print-space" />}
            </li>
          );
        })}
      </ol>
      {answers && ms.length > 0 && (
        <section className="print-answers">
          <h2>答案与解析</h2>
          {ms.map((m, i) => {
            const v = variants ? m.variants[m.variants.length - 1] : undefined;
            return (
              <div key={m.id} className="print-ans">
                <b>{i + 1}.</b>{' '}
                {v ? (
                  <>
                    <b>{v.answer}</b>
                    <FigMd text={v.solution} />
                  </>
                ) : (
                  <>
                    <AnswerKey m={m} />
                    {m.diagnosis && <FigMd text={m.diagnosis.fullSolution} figures={m.images.figures} />}
                  </>
                )}
                {m.core?.status === '已确认' && <p className="small">💡 {m.core.text}</p>}
                <MistakeNoteShow mistakeId={m.id}>
                  {(md) => (
                    <div className="small">
                      <b>📝 我的笔记</b>
                      <NoteView markdown={md} />
                    </div>
                  )}
                </MistakeNoteShow>
              </div>
            );
          })}
        </section>
      )}
    </div>
  );
}
