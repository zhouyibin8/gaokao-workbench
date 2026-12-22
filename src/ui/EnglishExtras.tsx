/**
 * 英语错题的附加卡片：
 * - 语法填空卡：把做错的空拆成「______ (vary)」单句卡片，进每日复习，复习时打字自动判
 * - 阅读轻录入：不用抄整篇文章，只记定位句、长难句拆解、同义替换对
 */
import { useState } from 'react';
import { Card } from '../components';
import { breakdownSentence, draftGramCards } from '../lib/ai';
import { syncGramCards } from '../lib/flowCards';
import { explainError } from '../lib/llm';
import { patchMistake } from '../lib/mistakes';
import type { GramCard, Mistake, ReadingNote } from '../lib/types';

export function GramCardsCard({ m, go }: { m: Mistake; go: (r: string) => void }) {
  const isGram = m.questionTypeId === 'qt.en.yf' || !!m.gramCards?.length;
  const [rows, setRows] = useState<GramCard[]>(m.gramCards || []);
  const [open, setOpen] = useState(isGram);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  if (m.subject !== '英语' || m.microOf) return null;
  if (!open)
    return (
      <p className="small">
        <button className="ghost small" onClick={() => setOpen(true)}>
          ＋ 拆成语法填空卡
        </button>
      </p>
    );
  const set = (i: number, k: keyof Omit<GramCard, 'cardId'>, v: string) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const ask = async () => {
    setBusy('AI 拆卡中…');
    setMsg('');
    try {
      const cards = await draftGramCards(m);
      setRows([...rows.filter((r) => r.sentence.trim()), ...cards]);
    } catch (e) {
      setMsg(explainError(e));
    } finally {
      setBusy('');
    }
  };
  const save = async () => {
    const out = await syncGramCards(m, rows);
    setRows(out);
    setMsg(out.length ? `已加入每日复习：${out.length} 张卡。复习时直接打字填空，自动判对错。` : '没有卡片。');
  };
  const dirty = JSON.stringify(rows) !== JSON.stringify(m.gramCards || []);
  return (
    <Card
      title="🧩 语法填空卡"
      actions={
        <button className="ghost small" disabled={!!busy} onClick={ask}>
          {busy || '✨ AI 拆做错的空'}
        </button>
      }
    >
      <p className="muted small">每个空一张卡：句子里用 ___ 标出空，括号提示词单独填。复习时看到「______ (vary)」，打字填空自动判，下面给出规则。</p>
      {rows.map((r, i) => (
        <div className="gram-row" key={i}>
          <input value={r.sentence} onChange={(e) => set(i, 'sentence', e.target.value)} placeholder="The flowers come in ___ colours." aria-label={`句子 ${i + 1}`} lang="en" autoCorrect="off" autoCapitalize="off" spellCheck={false} />
          <input value={r.hint || ''} onChange={(e) => set(i, 'hint', e.target.value)} placeholder="提示词 vary" aria-label={`提示词 ${i + 1}`} lang="en" autoCorrect="off" autoCapitalize="off" spellCheck={false} />
          <input value={r.answer} onChange={(e) => set(i, 'answer', e.target.value)} placeholder="答案 various" aria-label={`答案 ${i + 1}`} lang="en" autoCorrect="off" autoCapitalize="off" spellCheck={false} />
          <input value={r.rule || ''} onChange={(e) => set(i, 'rule', e.target.value)} placeholder="规则：形容词修饰名词" aria-label={`规则 ${i + 1}`} />
          <button className="ghost small" onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label={`删除第 ${i + 1} 张`}>
            ✕
          </button>
        </div>
      ))}
      <div className="row wrap" style={{ marginTop: 8 }}>
        <button className="small" onClick={() => setRows([...rows, { sentence: '', hint: '', answer: '', rule: '' }])}>
          ＋ 一张
        </button>
        <button className="primary small" disabled={!dirty} onClick={save}>
          {m.gramCards?.length ? '保存修改' : '加入每日复习'}
        </button>
        {m.gramCards?.length ? <span className="muted small">已有 {m.gramCards.length} 张在复习</span> : null}
      </div>
      {msg && <p className="small">{msg}</p>}
      {m.gramCards?.some((c) => c.cardId) && (
        <div className="row wrap small" style={{ marginTop: 6 }}>
          {m.gramCards.map((c, i) =>
            c.cardId ? (
              <button key={c.cardId} className="chip" onClick={() => go(`m/${c.cardId}`)}>
                卡 {i + 1}
              </button>
            ) : null,
          )}
        </div>
      )}
    </Card>
  );
}

const READING_TYPES = ['qt.en.yd', 'qt.en.7x5', 'qt.en.wx'];

export function ReadingCard({ m }: { m: Mistake }) {
  const [r, setR] = useState<ReadingNote>(m.reading || {});
  const [open, setOpen] = useState(!!m.reading || READING_TYPES.includes(m.questionTypeId || ''));
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  if (m.subject !== '英语' || m.microOf) return null;
  if (!open)
    return (
      <p className="small">
        <button className="ghost small" onClick={() => setOpen(true)}>
          ＋ 记阅读要点（定位句、长难句、同义替换）
        </button>
      </p>
    );
  const save = (v: ReadingNote) => {
    setR(v);
    const pairs = (v.pairs || []).filter((p) => p.text.trim() || p.option.trim());
    const empty = !v.locator?.trim() && !v.breakdown?.trim() && !pairs.length;
    return patchMistake(m.id, (x) => ({ ...x, reading: empty ? undefined : { ...v, pairs: pairs.length ? pairs : undefined } }));
  };
  const pairs = r.pairs?.length ? r.pairs : [{ text: '', option: '' }];
  const setPair = (i: number, k: 'text' | 'option', v: string) => setR({ ...r, pairs: pairs.map((p, j) => (j === i ? { ...p, [k]: v } : p)) });
  const ai = async () => {
    if (!r.locator?.trim()) return;
    setBusy('拆解中…');
    setErr('');
    try {
      const b = await breakdownSentence(r.locator);
      const text = [`主干：${b.trunk}`, ...b.parts.map((p) => `- ${p.text} → ${p.role}`), b.translation ? `译：${b.translation}` : ''].filter(Boolean).join('\n');
      await save({ ...r, breakdown: text });
    } catch (e) {
      setErr(explainError(e));
    } finally {
      setBusy('');
    }
  };
  return (
    <Card title="📖 阅读要点（轻录入）">
      <p className="muted small">不用抄整篇文章。阅读错题多半错在「没找到定位句」「长句读不懂」「没认出同义替换」，这三样记下来就够了。</p>
      <label className="field">
        <span className="small">定位句：原文里答案所在的句子</span>
        <textarea rows={2} value={r.locator || ''} onChange={(e) => setR({ ...r, locator: e.target.value })} onBlur={() => save(r)} placeholder="粘贴或手写原文那一句" aria-label="定位句" lang="en" autoCorrect="off" autoCapitalize="off" spellCheck={false} />
      </label>
      <div className="field">
        <div className="row wrap small" style={{ justifyContent: 'space-between' }}>
          <span>长难句拆解（主干 + 修饰成分 + 翻译）</span>
          <button className="ghost small" type="button" disabled={!r.locator?.trim() || !!busy} onClick={ai}>
            {busy || '✨ AI 拆定位句'}
          </button>
        </div>
        <textarea rows={4} value={r.breakdown || ''} onChange={(e) => setR({ ...r, breakdown: e.target.value })} onBlur={() => save(r)} placeholder={'主干：…\n- which … → 定语从句修饰 …\n译：…'} aria-label="长难句拆解" />
      </div>
      {err && <p className="bad-text small">{err}</p>}
      <div className="field">
        <span className="small">同义替换对：原文怎么说 ↔ 正确选项怎么说</span>
        {pairs.map((p, i) => (
          <div className="row" key={i} style={{ gap: 6, marginBottom: 6 }}>
            <input value={p.text} onChange={(e) => setPair(i, 'text', e.target.value)} onBlur={() => save({ ...r, pairs })} placeholder="原文：is on the decline" aria-label={`原文表述 ${i + 1}`} lang="en" style={{ flex: 1 }} />
            <span className="muted">↔</span>
            <input value={p.option} onChange={(e) => setPair(i, 'option', e.target.value)} onBlur={() => save({ ...r, pairs })} placeholder="选项：is decreasing" aria-label={`选项表述 ${i + 1}`} lang="en" style={{ flex: 1 }} />
          </div>
        ))}
        <button className="small" onClick={() => setR({ ...r, pairs: [...pairs, { text: '', option: '' }] })}>
          ＋ 一对
        </button>
      </div>
    </Card>
  );
}

/** 复习看答案时显示的阅读要点 */
export function ReadingView({ r }: { r: ReadingNote }) {
  return (
    <div className="exp-view small">
      <b>📖 阅读要点</b>
      {r.locator && (
        <div>
          <span className="muted">定位句：</span>
          <i lang="en">{r.locator}</i>
        </div>
      )}
      {r.breakdown && <div className="exp-chain">{r.breakdown}</div>}
      {!!r.pairs?.length && (
        <div>
          <span className="muted">同义替换：</span>
          {r.pairs.map((p, i) => (
            <span key={i} className="chip" lang="en">
              {p.text} ↔ {p.option}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}
