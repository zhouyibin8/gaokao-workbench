import { useEffect, useState } from 'react';
import { useLive } from '../lib/mistakes';
import { confirmVocabPrint, loadVocabPrint, selectPrintWords } from '../lib/vocabPrint';

export function PrintWordPicker({ plan, overrides, onChange }: {
  plan: Awaited<ReturnType<typeof loadVocabPrint>>;
  overrides: Record<string, boolean>;
  onChange: (lemma: string, checked: boolean) => void;
}) {
  const selected = new Set(selectPrintWords(plan, overrides).map(row => row.lemma));
  const [search, setSearch] = useState('');
  const [extras, setExtras] = useState(false);
  const rows = extras ? plan.all : plan.recommended;
  return <details className="no-print">
    <summary>选择词汇 · 已选 {selected.size}</summary>
    <div className="row wrap">
      <label><input type="checkbox" checked={extras} onChange={e => setExtras(e.target.checked)} /> 显示全部，可手动补打</label>
      <input aria-label="搜索打印词汇" value={search} onChange={e => setSearch(e.target.value)} placeholder="搜单词" />
    </div>
    {rows.filter(word => word.lemma.toLowerCase().includes(search.trim().toLowerCase())).map(word => <label key={word.lemma} className="row small">
      <input type="checkbox" checked={selected.has(word.lemma)} onChange={e => onChange(word.lemma, e.target.checked)} />
      {word.lemma} · {word.printKind}{plan.printedToday.has(word.lemma) ? ' · 今天已打印' : ''}
    </label>)}
  </details>;
}

export default function VocabPrint({ onBack }: { onBack: () => void }) {
  const [today, setToday] = useState(() => new Date().toDateString());
  useEffect(() => {
    const update = () => setToday(new Date().toDateString());
    const timer = setInterval(update, 15000);
    document.addEventListener('visibilitychange', update);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', update);
    };
  }, []);
  const plan = useLive(loadVocabPrint, [today]);
  const [overrides, setOverrides] = useState<Record<string, boolean>>({});
  const [hideChinese, setHideChinese] = useState(false);
  const [recorded, setRecorded] = useState(false);
  if (!plan) return <p>正在准备词表…</p>;
  const selected = selectPrintWords(plan, overrides);
  const title = '英语词表 · ' + new Date().toLocaleDateString('zh-CN');
  return <div className="page vocab-print">
    <div className="row wrap no-print">
      <button onClick={onBack}>返回单词本</button>
      <label><input type="checkbox" checked={hideChinese} onChange={e => setHideChinese(e.target.checked)} /> 默写版</label>
      <button className="primary" disabled={!selected.length} onClick={() => window.print()}>打印 / 存 PDF</button>
      <button disabled={!selected.length} onClick={async () => {
        await confirmVocabPrint(title, selected);
        setOverrides({});
        setRecorded(true);
      }}>确认已打印</button>
    </div>
    <h2>{title}</h2>
    <p className="no-print small muted">今天未打印 {plan.pendingToday} 个 · 之前未打印 {plan.pendingEarlier} 个</p>
    <PrintWordPicker plan={plan} overrides={overrides} onChange={(lemma, checked) => {
      setOverrides(current => ({ ...current, [lemma]: checked }));
      setRecorded(false);
    }} />
    {recorded && <p role="status" className="no-print">已记录打印，可手动补打。</p>}
    {!selected.length && <p className="muted no-print">暂无推荐词，可以手动选词补打。</p>}
    {!!selected.length && <table className="vtable">
      <thead><tr><th>英文</th><th>{hideChinese ? '默写中文' : '中文'}</th></tr></thead>
      <tbody>{selected.map(word => <tr key={word.lemma}>
        <td>{word.lemma}</td><td>{hideChinese ? '________________' : word.card.senses[word.printSense]?.zh}</td>
      </tr>)}</tbody>
    </table>}
  </div>;
}
