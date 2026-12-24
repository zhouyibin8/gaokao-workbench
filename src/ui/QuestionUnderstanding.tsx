import { useState } from 'react';
import type { Mistake } from '../lib/types';

export function questionScopes(options?: string[]) {
  return options?.length ? options.map((_, i) => '选项 ' + String.fromCharCode(65 + i)) :
    Array.from({length: 8}, (_, i) => '第 ' + (i + 1) + ' 问');
}

export default function QuestionUnderstanding({ options, value, onChange }: {
  options?: string[];
  value?: Mistake['understanding'];
  onChange: (value: NonNullable<Mistake['understanding']>) => void;
}) {
  const [scope, setScope] = useState('');
  return <details>
    <summary>记录哪部分懂了（可选）</summary>
    <div className="row wrap">
      <select aria-label="记录范围" value={scope} onChange={e => setScope(e.target.value)}>
        <option value="">选项或小问</option>
        {questionScopes(options).map(key => <option key={key}>{key}</option>)}
      </select>
      {(['懂', '不懂'] as const).map(label => <button key={label} disabled={!scope}
        aria-pressed={value?.[scope] === label} onClick={() => {
          const next = { ...value };
          if (next[scope] === label) delete next[scope];
          else next[scope] = label;
          onChange(next);
        }}>{label}</button>)}
    </div>
    {Object.entries(value || {}).map(([key, label]) => <small key={key}>{key} · {label}　</small>)}
  </details>;
}
