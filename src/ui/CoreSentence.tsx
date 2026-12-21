/**
 * 「核心一句话」卡片：AI 起草 → 学生确认或修改。生物要先对照课本核对出处。
 */
import { useState } from 'react';
import { Badge } from '../components';
import { parseCitations } from '../lib/citation';
import { redraftCore } from '../lib/ai';
import { explainError } from '../lib/llm';
import { patchMistake } from '../lib/mistakes';
import type { Mistake, WebSource } from '../lib/types';
import { FigMd } from './QuestionView';

export function Sources({ sources }: { sources?: WebSource[] }) {
  if (!sources?.length) return null;
  return (
    <details className="sources">
      <summary>联网来源（{sources.length}）</summary>
      <ol>
        {sources.map((s) => (
          <li key={s.url}>
            <a href={s.url} target="_blank" rel="noreferrer">
              {s.title || s.url}
            </a>
          </li>
        ))}
      </ol>
    </details>
  );
}

/** 列出文本里的课本出处，标出不存在的（可能是模型编的） */
export function CitationCheck({ text }: { text: string }) {
  const cs = parseCitations(text);
  if (!cs.length) return text.includes('【课本未涉及】') ? <p className="small"><Badge tone="warn">课本未涉及</Badge> 这部分课本里没有依据，请以老师讲的为准。</p> : null;
  return (
    <ul className="cites">
      {cs.map((c, i) => (
        <li key={i} className={c.valid ? '' : 'bad'}>
          {c.valid ? <Badge tone="ok">出处存在</Badge> : <Badge tone="warn">出处可疑</Badge>} {c.raw} <span className="muted small">{c.valid ? c.title : c.problem}</span>
        </li>
      ))}
    </ul>
  );
}

export default function CoreSentenceCard({ m, compact }: { m: Mistake; compact?: boolean }) {
  const core = m.core;
  const [editing, setEditing] = useState(!core || core.status === '待确认');
  const [text, setText] = useState(core?.text || '');
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const bio = m.subject === '生物';

  const redraft = async () => {
    setBusy(true);
    setErr('');
    try {
      const r = await redraftCore(m);
      setText(r.text);
      await patchMistake(m.id, (x) => ({ ...x, core: { text: r.text, aiText: r.text, sources: r.sources, status: '待确认' } }));
      setEditing(true);
    } catch (e) {
      setErr(explainError(e));
    } finally {
      setBusy(false);
    }
  };
  const confirm = async () => {
    const t = text.trim();
    if (!t) return;
    await patchMistake(m.id, (x) => ({
      ...x,
      core: { ...(x.core || {}), text: t, citation: parseCitations(t)[0]?.raw, status: '已确认', confirmedAt: Date.now() },
    }));
    setEditing(false);
    setChecked(false);
  };

  if (!editing && core) {
    return (
      <div className="core">
        <div className="core-text">
          <FigMd text={core.text} inline />
        </div>
        <div className="row wrap small">
          <Badge tone={core.status === '已确认' ? 'ok' : 'warn'}>{core.status === '已确认' ? (bio ? '已对照课本确认' : '已确认') : '待确认'}</Badge>
          {core.aiText && core.aiText !== core.text && <Badge>自己改过</Badge>}
          {!compact && (
            <button className="ghost" onClick={() => setEditing(true)}>
              修改
            </button>
          )}
        </div>
        {bio && !compact && <CitationCheck text={core.text} />}
        {!compact && <Sources sources={core.sources} />}
      </div>
    );
  }

  return (
    <div className="core editing">
      <p className="small muted">
        一道题只留一句最核心的话（≤40 字），以后复习和出变式题都只看这句。AI 先起草，<b>你确认或改成自己的话</b>才算数。
        {bio && ' 生物：请翻开课本对照出处，确认是课本原话再点确认。'}
      </p>
      <textarea rows={2} value={text} placeholder={busy ? 'AI 起草中…' : '例：看到「匀变速 + 相邻相等时间」就想到 Δx = aT²'} onChange={(e) => setText(e.target.value)} />
      {bio && text && <CitationCheck text={text} />}
      {core?.sources && <Sources sources={core.sources} />}
      {err && <p className="err">{err}</p>}
      {bio && (
        <label className="check">
          <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
          我已经翻课本核对过这句话和出处
        </label>
      )}
      <div className="row wrap">
        <button className="primary" disabled={!text.trim() || (bio && !checked)} onClick={confirm}>
          确认这句话
        </button>
        <button disabled={busy} onClick={redraft}>
          {busy ? (bio ? '联网搜索课本中…' : '起草中…') : core ? 'AI 重新起草' : 'AI 起草'}
        </button>
        {core?.status === '已确认' && (
          <button className="ghost" onClick={() => (setText(core.text), setEditing(false))}>
            取消
          </button>
        )}
      </div>
    </div>
  );
}
