/**
 * 英语错题的附加卡片：
 * - 语法填空卡：把做错的空拆成「______ (vary)」单句卡片，进每日复习，复习时打字自动判
 * - 阅读轻录入：不用抄整篇文章，只记定位句、长难句拆解、同义替换对
 */
import { useState } from 'react';
import { Card } from '../components';
import { breakdownSentence, draftGramCards } from '../lib/ai';
import { GRAM_CATS, gramCategory, pairClose, parseBreakdown, sentenceLayers } from '../lib/english';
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
          <select value={gramCategory(r)} onChange={(e) => set(i, 'cat', e.target.value)} aria-label={`考点 ${i + 1}`} title="这空考什么（不选按规则自动判断）">
            {GRAM_CATS.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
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
        <button className="ghost small" onClick={() => go('gram-bank')}>
          📊 所有错空按考点归类
        </button>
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
  const [drill, setDrill] = useState(false);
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
    const empty = !v.locator?.trim() && !v.breakdown?.trim() && !pairs.length && !v.para?.trim();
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
      <div className="row wrap small" style={{ gap: 8 }}>
        <label>
          证据定位：第{' '}
          <input value={r.q || ''} onChange={(e) => setR({ ...r, q: e.target.value })} onBlur={() => save(r)} placeholder="32" aria-label="题号" style={{ width: 56 }} inputMode="numeric" /> 题，答案依据在原文第{' '}
          <input value={r.para || ''} onChange={(e) => setR({ ...r, para: e.target.value })} onBlur={() => save(r)} placeholder="2" aria-label="第几段" style={{ width: 56 }} inputMode="numeric" /> 段
        </label>
      </div>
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
      {r.locator && r.breakdown && parseBreakdown(r.breakdown) && <LayeredSentence sentence={r.locator} text={r.breakdown} />}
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
        <div className="row wrap">
          <button className="small" onClick={() => setR({ ...r, pairs: [...pairs, { text: '', option: '' }] })}>
            ＋ 一对
          </button>
          {pairs.some((p) => p.text.trim() && p.option.trim()) && (
            <button className="small" onClick={() => setDrill(!drill)}>
              🔁 {drill ? '收起练习' : '双向练一练'}
            </button>
          )}
        </div>
        {drill && <PairDrill pairs={pairs.filter((p) => p.text.trim() && p.option.trim())} seed={0} />}
      </div>
    </Card>
  );
}

/** 复习看答案时显示的阅读要点；tried = 复习时自己先定位的段落，拿来对照 */
export function ReadingView({ r, tried }: { r: ReadingNote; tried?: string }) {
  const paraNo = (x?: string) => (x || '').match(/\d+/)?.[0];
  return (
    <div className="exp-view small">
      <b>📖 阅读要点</b>
      {(r.para || r.q) && (
        <div>
          <span className="muted">证据：</span>
          {r.q ? `第 ${r.q} 题 · ` : ''}
          {r.para ? `原文第 ${paraNo(r.para) || r.para} 段` : ''}
          {tried?.trim() && r.para && (
            <span className={paraNo(tried) === paraNo(r.para) ? 'ok-text' : 'bad-text'}>
              {' '}
              （你定位的是第 {paraNo(tried) || tried} 段{paraNo(tried) === paraNo(r.para) ? ' ✓' : ' ✗'}）
            </span>
          )}
        </div>
      )}
      {r.locator && (
        <div>
          <span className="muted">定位句：</span>
          <i lang="en">{r.locator}</i>
        </div>
      )}
      {r.locator && r.breakdown && parseBreakdown(r.breakdown) ? <LayeredSentence sentence={r.locator} text={r.breakdown} /> : r.breakdown && <div className="exp-chain">{r.breakdown}</div>}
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

/**
 * 长难句分层展示：先只看主干（从句、修饰成分折成「⟨…⟩」），再一层层展开从句、修饰成分。
 */
export function LayeredSentence({ sentence, text }: { sentence: string; text: string }) {
  const b = parseBreakdown(text);
  const [level, setLevel] = useState<0 | 1 | 2>(0);
  if (!b) return null;
  const segs = sentenceLayers(sentence, b);
  const has1 = segs.some((x) => x.layer === 1);
  const has2 = segs.some((x) => x.layer === 2);
  const names = ['① 主干', '② 展开从句', '③ 展开修饰成分'];
  const out: React.ReactNode[] = [];
  let k = 0;
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i];
    if (s.layer > level) {
      // 连续折叠的几段合成一个「⟨…⟩」
      const roles = new Set<string>();
      while (i < segs.length && segs[i].layer > level) {
        if (segs[i].role && segs[i].text.trim()) roles.add(segs[i].role!);
        i++;
      }
      i--;
      out.push(
        <span key={k++} className="ls-fold" title={[...roles].join('；')}>
          ⟨{[...roles].map((r) => (layerOfRole(r) === 1 ? '从句' : '修饰')).filter((x, j, a) => a.indexOf(x) === j).join('+') || '…'}⟩
        </span>,
        ' ',
      );
    } else if (s.layer === 0) out.push(<b key={k++} className="ls-trunk">{s.text}</b>);
    else
      out.push(
        <span key={k++} className={`ls-l${s.layer}`} title={s.role}>
          {s.text}
        </span>,
      );
  }
  const shownRoles = b.parts.filter((p) => (layerOfRole(p.role) as number) <= level);
  return (
    <div className="ls">
      <div className="seg small">
        {names.map((n, i) =>
          i === 0 || (i === 1 && has1) || (i === 2 && has2) ? (
            <button key={n} className={level === i ? 'on' : ''} onClick={() => setLevel(i as 0 | 1 | 2)}>
              {n}
            </button>
          ) : null,
        )}
      </div>
      <p className="ls-sent" lang="en">
        {out}
      </p>
      {level === 0 && b.trunk && <p className="small">主干：<b lang="en">{b.trunk}</b></p>}
      {level > 0 && shownRoles.length > 0 && (
        <ul className="plain small ls-roles">
          {shownRoles.map((p, i) => (
            <li key={i}>
              <span className={`ls-l${layerOfRole(p.role)}`} lang="en">
                {p.text}
              </span>{' '}
              → {p.role}
            </li>
          ))}
        </ul>
      )}
      {level === (has2 ? 2 : has1 ? 1 : 0) && b.translation && <p className="small muted">译：{b.translation}</p>}
    </div>
  );
}
const layerOfRole = (role: string) => (/从句/.test(role) ? 1 : 2);

/**
 * 同义替换双向练习：一会儿看原文说法想选项的说法，一会儿反过来。写出来自动对一下，也可以只在心里想。
 */
export function PairDrill({ pairs, seed }: { pairs: { text: string; option: string }[]; seed: number }) {
  const [i, setI] = useState(0);
  const [input, setInput] = useState('');
  const [shown, setShown] = useState(false);
  const [score, setScore] = useState<boolean[]>([]);
  if (!pairs.length) return null;
  if (i >= pairs.length * 2)
    return (
      <div className="pair-drill small">
        🔁 练完了：{score.filter(Boolean).length}/{score.length} 个想到了。
        <button
          className="ghost small"
          onClick={() => {
            setI(0);
            setScore([]);
          }}
        >
          再来一遍
        </button>
      </div>
    );
  // 先按顺序把每对正着练一遍，再倒过来练一遍；起始方向按 seed 轮换
  const p = pairs[i % pairs.length];
  const back = (Math.floor(i / pairs.length) + seed) % 2 === 1;
  const ask = back ? p.option : p.text;
  const ans = back ? p.text : p.option;
  const ok = input.trim() ? pairClose(input, ans) : null;
  const next = (got: boolean) => {
    setScore([...score, got]);
    setI(i + 1);
    setInput('');
    setShown(false);
  };
  return (
    <div className="pair-drill">
      <p className="small muted" style={{ margin: 0 }}>
        🔁 同义替换 {i + 1}/{pairs.length * 2} · {back ? '选项 / 题干这么说，原文里会怎么说？' : '原文这么说，选项 / 题干会换成什么说法？'}
      </p>
      <p className="pair-ask" lang="en">
        {ask}
      </p>
      {!shown ? (
        <form
          className="row wrap"
          onSubmit={(e) => {
            e.preventDefault();
            setShown(true);
          }}
        >
          <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="写出另一种说法（也可以只在心里想）" aria-label="同义替换作答" lang="en" autoCorrect="off" autoCapitalize="off" spellCheck={false} style={{ flex: 1, minWidth: 200 }} />
          <button type="submit" className="primary small">
            看答案
          </button>
        </form>
      ) : (
        <>
          <p className="small">
            {back ? '原文' : '选项'}：<b lang="en">{ans}</b>
            {ok !== null && <span className={ok ? 'ok-text' : 'bad-text'}>{ok ? ' ✓ 对上了' : ` ✗ 你写的「${input.trim()}」`}</span>}
          </p>
          <div className="row">
            <button className="primary small" onClick={() => next(true)}>
              想到了
            </button>
            <button className="small" onClick={() => next(false)}>
              没想到
            </button>
          </div>
        </>
      )}
    </div>
  );
}
