import { readConclusion } from '../lib/secondaryConclusion';
import { NoteView } from './MistakeNote';

export default function StructuredNoteView({ markdown }: { markdown: string }) {
  const section = readConclusion(markdown);
  if (!section) return <NoteView markdown={markdown} />;
  const { conclusion, conditions, proof } = section.fields;
  const rest = (markdown.slice(0, section.start) + markdown.slice(section.end)).trim();
  return <>
    <div className="no-print secondary-reading">
      <section className="card">
        <h2>结论</h2>
        {conclusion ? <NoteView markdown={conclusion} /> : <p className="muted small">待补充</p>}
      </section>
      <section className="card">
        <h2>适用条件／使用场景</h2>
        {conditions ? <NoteView markdown={conditions} /> : <p className="muted small">待补充</p>}
      </section>
      <details className="card secondary-proof">
        <summary>正式证明／推导</summary>
        {proof ? <NoteView markdown={proof} /> : <p className="muted small">待补充</p>}
      </details>
      {rest && <NoteView markdown={rest} />}
    </div>
    <div className="print-only"><NoteView markdown={markdown} /></div>
  </>;
}
