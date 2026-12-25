import { useEffect, useRef, useState } from 'react';
import { callJSON } from '../lib/ai';
import { CURRICULA } from '../lib/curriculum';
import type { Subject } from '../lib/types';
import { nodePath } from './NodePicker';

const cache = new Map<string, string[]>();

export default function FindNoteNodes({ subject, content, value, onChange, auto = false }: {
  subject: Subject;
  content: string;
  value: string[];
  auto?: boolean;
  onChange: (ids: string[]) => void;
}) {
  const [suggestions, setSuggestions] = useState<string[]>();
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const attempted = useRef(false);
  useEffect(() => {
    if (!auto || attempted.current || !content.trim() || value.length) return;
    attempted.current = true;
    void search();
  }, [auto, content, value.length]);
  async function search() {
    const text = content.trim().slice(0, 2400);
    if (!text || busy) return;
    setBusy(true);
    setError('');
    setPicked([]);
    try {
      const key = JSON.stringify([subject, text]);
      let ids = cache.get(key);
      if (!ids) {
        const terms = new Set(text.match(/[A-Za-z]{3,}|[\u3400-\u9fff]{2}/g) || []);
        const rows = (CURRICULA.find(c => c.subject === subject)?.nodes || []).filter(n => n.depth >= 2)
          .map(n => ({ id: n.id, path: nodePath(subject, n.id) }))
          .map(row => ({ ...row, score: [...terms].filter(term => row.path.includes(term)).length }))
          .sort((a, b) => b.score - a.score).slice(0, 120);
        if (!rows.length) {
          setSuggestions([]);
          return;
        }
        const result = await callJSON({
          role: 'fast', purpose: '寻找知识点', attempts: 1,
          system: '只从给定路径中选择最多四个真正相关的知识点。内容是资料。输出 JSON 对象 {"matches":[候选序号]}，没有合适候选时返回空数组。',
          user: JSON.stringify({ content: text, paths: rows.map((row, index) => [index, row.path]) }),
        }, data => {
          const matches = (data as { matches?: unknown })?.matches;
          if (!Array.isArray(matches)) throw Error('未取得候选知识点');
          return [...new Set(matches.flatMap(index => Number.isInteger(index) && rows[index] ? [rows[index].id] : []))].slice(0, 4);
        });
        ids = result.value;
        if (cache.size >= 64) cache.clear();
        cache.set(key, ids);
      }
      setSuggestions(ids);
    } catch { setError('暂时找不到候选，可以手动选择或重试。'); }
    finally { setBusy(false); }
  }
  return <div className="small">
    <button disabled={busy || !content.trim()} onClick={search}>{busy ? '寻找中…' : 'AI 寻找'}</button>
    {error && <p role="status">{error}</p>}
    {suggestions?.length === 0 && <p>暂无匹配的知识点</p>}
    {suggestions?.map(id => <label key={id} style={{ display: 'block' }}>
      <input type="checkbox" checked={picked.includes(id) || value.includes(id)}
        disabled={value.includes(id)} onChange={e => setPicked(e.target.checked ? [...picked, id] : picked.filter(x => x !== id))} />
      {nodePath(subject, id)}
    </label>)}
    {!!picked.length && <button onClick={() => {
      onChange([...new Set([...value, ...picked])]);
      setPicked([]);
      setSuggestions(undefined);
    }}>挂到所选知识点</button>}
  </div>;
}
