import { useState } from 'react';
import type { Mistake } from '../lib/types';

export function questionScopes(options?: string[]) {
  return options?.length ? options.map((_, i) => '选项 ' + String.fromCharCode(65 + i)) :
    Array.from({length: 8}, (_, i) => '第 ' + (i + 1) + ' 问');
}

export default function QuestionUnderstanding({ options, value, onChange, compact = false }: {
  options?: string[];
  value?: Mistake['understanding'];
  compact?: boolean;
  onChange: (value: NonNullable<Mistake['understanding']>) => void;
}) {
  const [scope, setScope] = useState('');
  const [mark, setMark] = useState<'不懂' | '不确定'>('不懂');
  const toggle = (key: string, label: '懂' | '不懂' | '不确定') => {
    const next = { ...value };
    if (next[key] === label) delete next[key];
    else next[key] = label;
    onChange(next);
  };
  if (compact) return <section className="card small" aria-label="我不懂或不确定的地方">
    <p><b>我不懂或不确定的地方</b>（可选）</p>
    <div className="seg" role="group" aria-label="标记类型">
      {(['不懂', '不确定'] as const).map(label => <button type="button" key={label}
        aria-pressed={mark === label} className={mark === label ? 'on' : ''} onClick={() => setMark(label)}>{label}</button>)}
    </div>
    <div className="row wrap" role="group" aria-label="选项或小问">
      {[...new Set([...questionScopes(options), ...Object.keys(value || {})])].map(key => <button type="button" key={key}
        className={value?.[key] && value[key] !== '懂' ? 'on' : ''} aria-pressed={value?.[key] === mark}
        onClick={() => toggle(key, mark)}>{key}{value?.[key] ? ' · ' + value[key] : ''}</button>)}
    </div>
  </section>;

  return <details>
    <summary>记录哪部分懂了（可选）</summary>
    <div className="row wrap">
      <select aria-label="记录范围" value={scope} onChange={e => setScope(e.target.value)}>
        <option value="">选项或小问</option>
        {questionScopes(options).map(key => <option key={key}>{key}</option>)}
      </select>
      {(['懂', '不懂'] as const).map(label => <button key={label} disabled={!scope}
        aria-pressed={value?.[scope] === label} onClick={() => {
          toggle(scope, label);
        }}>{label}</button>)}
    </div>
    {Object.entries(value || {}).map(([key, label]) => <small key={key}>{key} · {label}　</small>)}
  </details>;
}
