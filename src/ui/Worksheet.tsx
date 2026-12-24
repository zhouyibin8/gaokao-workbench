import { useState } from 'react';
import type { Mistake, Note } from '../lib/types';
import { useLive } from '../lib/mistakes';
import { db } from '../lib/db';
import { mistakeNoteId, placeOf } from '../lib/kb';
export default function Worksheet({ ms, ns, savedAt }: { ms: Mistake[]; ns: Note[]; savedAt?: number }) {
  const [subject, setSubject] = useState('数学');
  const [chapter, setChapter] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [feedback, set] = useState('');
  const marks = useLive(
    async () =>
      new Map(
        (await db.kv.where('key').startsWith('attention:').toArray()).map((r) => [
          r.key.slice(10),
          r.value as { stars: number; hidden: boolean },
        ]),
      ),
    [],
  );
  const [requestId] = useState(() => crypto.randomUUID());
  const relevant = ms
    .filter(
      (m) =>
        m.subject === subject &&
        !m.microOf &&
        !marks?.get(m.id)?.hidden &&
        (!chapter || m.nodeIds.some((n) => JSON.stringify(placeOf(subject, n)).includes(chapter)) || m.core?.text.includes(chapter)),
    )
    .sort((a, b) => (marks?.get(b.id)?.stars || 0) - (marks?.get(a.id)?.stars || 0) || b.updatedAt - a.updatedAt)
    .slice(0, 10);
  const text = JSON.stringify(
    {
      type: 'worksheet_selection',
      requestId,
      subject,
      chapter,
      savedAt,
      task: '根据附上的原卷与下列有限记录挑选最值得做的原卷题，考虑当天时间，直接在聊天里答页码、题号、小问与简短理由。不出新题，缺少数据不代表没掌握，旧快照需核对。',
      profile: relevant.map((m) => ({
        topics: m.nodeIds.map((n) => placeOf(subject, n).title),
        stars: marks?.get(m.id)?.stars,
        status: m.status,
        core: m.core?.text,
        cause: m.reflection?.nextTime,
        note: ns.find((n) => n.id === mistakeNoteId(m.id))?.markdown.slice(0, 350),
        recent: m.reviews.slice(-3).map((r) => [r.kind, r.correct, r.assisted]),
        variants: m.variants.slice(-3).map((v) => [v.doneAt, v.doneCorrect]),
      })),
    },
    null,
    2,
  );
  return (
    <details>
      <summary>外部试卷智能选题</summary>
      <select aria-label="选题学科" value={subject} onChange={(e) => setSubject(e.target.value)}>
        {['数学', '物理', '化学', '生物', '英语', '语文'].map((s) => (
          <option key={s}>{s}</option>
        ))}
      </select>
      <input placeholder="章节（可留空）" value={chapter} onChange={(e) => setChapter(e.target.value)} />
      <input type="file" accept="image/*,application/pdf" multiple onChange={(e) => setFiles(Array.from(e.target.files || []))} />
      {!relevant.length && <p>缺少相关记录，请补充背景。</p>}
      <details>
        <summary>核对将分享的背景 · {relevant.length} 题</summary>
        <textarea readOnly value={text} />
      </details>
      <button
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            set('已复制。打开小周对话粘贴，并手动附上原卷。');
          } catch {
            set('请展开背景，手动复制。');
          }
        }}
      >
        复制选题指令和背景
      </button>
      {!!files.length && navigator.canShare?.({ files, text }) && (
        <button onClick={() => navigator.share({ files, text }).catch(() => set('未完成分享，可改用复制。'))}>
          系统分享原卷和指令
        </button>
      )}
      <p>{feedback}</p>
    </details>
  );
}
