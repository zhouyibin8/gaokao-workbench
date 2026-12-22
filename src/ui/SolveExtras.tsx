/**
 * 数学 / 物理错题的附加卡片：
 * - 多选题：错选还是漏选（新高考多选错选 0 分、漏选得部分分，策略完全不同）+ 反例
 * - 「只写破题思路」快刷开关
 * - 一题多解：常规通法 vs 考场快解
 */
import { ClipBtn } from './Clip';
import { altClip, experimentClip, flowClip, tripletClip } from '../lib/clipBuilders';
import { useState } from 'react';
import { Card } from '../components';
import { draftAltSolution, draftFlowCards, draftTriplet } from '../lib/ai';
import { syncFlowCards } from '../lib/flowCards';
import { isMultiChoice, mcqKindOf } from '../lib/answer';
import { explainError } from '../lib/llm';
import { patchMistake } from '../lib/mistakes';
import { ideaDrillOn } from '../lib/srs';
import { ERROR_DIRS, type AltSolution, type ExperimentNote, type FlowCard, type McqKind, type Mistake, type Triplet } from '../lib/types';
import { SketchField, SketchImg } from './Sketch';
import { FigMd } from './QuestionView';

const MCQ_HINT: Record<McqKind, string> = {
  错选: '选了一个不成立的选项，整题 0 分。问题在「判断错了」：以后拿不准的选项宁可不选。下面写一个反例，说明它为什么不成立。',
  漏选: '少选了一个正确选项，只得部分分。问题在「不敢选 / 没想到」：复习时专门看漏掉的那一项是怎么判断成立的。',
};

export function McqCard({ m }: { m: Mistake }) {
  const auto = mcqKindOf({ ...m, mcqKind: undefined });
  const kind = mcqKindOf(m);
  const [ce, setCe] = useState(m.counterexample || '');
  if (!isMultiChoice(m) || !['数学', '物理', '生物', '化学'].includes(m.subject)) return null;
  const set = (k: McqKind) => patchMistake(m.id, (x) => ({ ...x, mcqKind: k === auto ? undefined : k }));
  const wrong = (m.myChoice || []).filter((l) => !(m.answerKey.choice || []).includes(l));
  return (
    <Card title="多选题：错选还是漏选">
      <div className="seg">
        {(['错选', '漏选'] as McqKind[]).map((k) => (
          <button key={k} className={kind === k ? 'on' : ''} onClick={() => set(k)}>
            {k}
            {auto === k ? '（按选项判断）' : ''}
          </button>
        ))}
      </div>
      {kind ? <p className="small">{MCQ_HINT[kind]}</p> : <p className="muted small">选了自己的答案（ABCD）就能自动判断；也可以直接点。</p>}
      {kind === '错选' && (
        <label className="field">
          <span className="small">反例：{wrong.length ? `选项 ${wrong.join('、')} ` : '错选的那一项'}为什么不成立？</span>
          <textarea
            rows={2}
            value={ce}
            onChange={(e) => setCe(e.target.value)}
            onBlur={() => patchMistake(m.id, (x) => ({ ...x, counterexample: ce.trim() || undefined }))}
            placeholder={m.subject === '数学' ? '例：取 a=−1，b=0，则 a²>b² 但 a<b，所以 C 不成立' : '例：若两车同向，相对速度是差不是和，所以 B 不成立'}
            aria-label="反例"
          />
        </label>
      )}
    </Card>
  );
}

export function IdeaDrillToggle({ m }: { m: Mistake }) {
  if (m.subject !== '数学' && m.subject !== '物理') return null;
  const on = ideaDrillOn(m);
  return (
    <div className="row wrap" style={{ marginTop: 10 }}>
      <label className="row small">
        <input type="checkbox" checked={on} onChange={(e) => patchMistake(m.id, (x) => ({ ...x, ideaDrill: e.target.checked }))} />
        ⚡ 思路快刷：做对一次以后，复习在「只写破题思路（30 秒）」和「完整重做」之间交替
      </label>
      {m.ideaDrill === undefined && <span className="muted small">{on ? '（难度 ≥ 4 的大题默认打开）' : '（默认只对难度 ≥ 4 的大题打开）'}</span>}
    </div>
  );
}

export function AltSolutionCard({ m }: { m: Mistake }) {
  const [a, setA] = useState<AltSolution>(m.altSolution || { normal: '', quick: '', saves: '', limits: '' });
  const [busy, setBusy] = useState('');
  const [editing, setEditing] = useState(!m.altSolution?.quick);
  if (m.subject !== '数学' && m.subject !== '物理') return null;
  const save = (v: AltSolution) => patchMistake(m.id, (x) => ({ ...x, altSolution: v.normal.trim() || v.quick.trim() ? v : undefined }));
  const ask = async () => {
    setBusy('AI 正在写快解…');
    try {
      const out = await draftAltSolution({ ...m, altSolution: a });
      const v = { normal: a.normal.trim() || out.normal, quick: out.quick, saves: out.saves, limits: out.limits, ai: true };
      setA(v);
      await save(v);
      setEditing(false);
    } catch (e) {
      setBusy(explainError(e));
      return;
    }
    setBusy('');
  };
  const field = (k: keyof Omit<AltSolution, 'ai'>, label: string, rows: number, ph: string) => (
    <label className="field">
      <span className="small">{label}</span>
      <textarea rows={rows} value={a[k]} onChange={(e) => setA({ ...a, [k]: e.target.value })} onBlur={() => save(a)} placeholder={ph} aria-label={label} />
    </label>
  );
  return (
    <Card
      title="一题多解：常规通法 vs 考场快解"
      actions={
        <>
          {m.altSolution && <ClipBtn make={() => altClip(m)} label="一题多解存进 Note" />}
          {!editing && (
            <button className="ghost small" onClick={() => setEditing(true)}>
              编辑
            </button>
          )}
          <button className="ghost small" disabled={!!busy && busy.endsWith('…')} onClick={ask}>
            {busy.endsWith('…') ? busy : '✨ 让 AI 写快解'}
          </button>
        </>
      }
    >
      {busy && !busy.endsWith('…') && <p className="bad-text small">{busy}</p>}
      {editing ? (
        <>
          <div className="split">
            {field('normal', '常规通法（我的解法要点）', 5, '1. 设… 2. 联立… 3. …')}
            {field('quick', m.subject === '数学' ? '考场快解（特殊值 / 数形结合 / 二级结论…）' : '考场快解（整体法 / 等效 / 图像法 / 守恒…）', 5, '可以让 AI 写')}
          </div>
          {field('saves', '快解省掉了哪一步', 1, '例：省掉了联立消元')}
          {field('limits', '什么时候不能用', 1, '例：只适用于选择题；必须先确认是等比数列')}
          {a.quick.trim() && (
            <button className="small" onClick={() => setEditing(false)}>
              完成
            </button>
          )}
        </>
      ) : (
        <>
          <div className="alt-cols">
            <div>
              <h4>常规通法</h4>
              <FigMd text={a.normal || '（没写）'} />
            </div>
            <div>
              <h4>⚡ 考场快解</h4>
              <FigMd text={a.quick} />
            </div>
          </div>
          {a.saves && (
            <p className="small">
              <b>省在哪：</b>
              {a.saves}
            </p>
          )}
          {a.limits && (
            <p className="small warn-text">
              <b>不能用的时候：</b>
              {a.limits}
            </p>
          )}
          {a.ai && <p className="muted small">AI 写的，用之前自己验证一遍。</p>}
        </>
      )}
    </Card>
  );
}

/** 实验题吗：物理实验题、化学实验题型，或者已经记过实验要点 */
export function isExperiment(m: Pick<Mistake, 'questionTypeId' | 'experiment' | 'subject'>): boolean {
  if (m.experiment) return true;
  const t = m.questionTypeId || '';
  return t.startsWith('qt.ph.sy') || t === 'qt.ch.xz.sy' || t === 'qt.ch.fx.sy';
}

export function ExperimentCard({ m }: { m: Mistake }) {
  const [e, setE] = useState<ExperimentNote>(m.experiment || {});
  const [open, setOpen] = useState(isExperiment(m));
  if (m.subject !== '物理' && m.subject !== '化学') return null;
  if (!open)
    return (
      <p className="small">
        <button className="ghost small" onClick={() => setOpen(true)}>
          ＋ 按实验题记录（装置模型、误差方向）
        </button>
      </p>
    );
  const save = (v: ExperimentNote) => {
    setE(v);
    const empty = !v.model?.trim() && !v.modelSketch && !v.principle?.trim() && !v.errorDir && !v.chain?.trim();
    return patchMistake(m.id, (x) => ({ ...x, experiment: empty ? undefined : v }));
  };
  const phys = m.subject === '物理';
  return (
    <Card title="🔬 实验题要点" actions={m.experiment ? <ClipBtn make={() => experimentClip(m)} label="实验要点存进 Note" /> : undefined}>
      <p className="muted small">实验题丢分多在「装置是什么模型」和「误差往哪边偏、为什么」。这两样记清楚，复习时看答案会一起显示。</p>
      <div className="split">
        <label className="field">
          <span className="small">{phys ? '装置 / 电路模型' : '装置 / 流程模型'}</span>
          <textarea rows={3} value={e.model || ''} onChange={(ev) => setE({ ...e, model: ev.target.value })} onBlur={() => save(e)} placeholder={phys ? '例：伏安法测电阻，电流表外接；滑动变阻器分压接法' : '例：启普发生器制 H₂ → 浓硫酸干燥 → 加热 CuO'} aria-label="装置模型" />
        </label>
        <label className="field">
          <span className="small">原理（依据的公式或规律）</span>
          <textarea rows={3} value={e.principle || ''} onChange={(ev) => setE({ ...e, principle: ev.target.value })} onBlur={() => save(e)} placeholder={phys ? '例：$R=\\frac{U}{I}$' : '例：$CuO+H_2 \\xrightarrow{\\triangle} Cu+H_2O$，称量前后质量差'} aria-label="实验原理" />
        </label>
      </div>
      <SketchField owner={m.id} id={e.modelSketch} label="装置图" hint={phys ? '电路图、装置示意' : '装置连接示意'} onChange={(id) => save({ ...e, modelSketch: id })} />
      <div className="field" style={{ marginTop: 10 }}>
        <span className="small">误差方向（测量值比真实值）</span>
        <div className="seg">
          {ERROR_DIRS.map((d) => (
            <button key={d} className={e.errorDir === d ? 'on' : ''} onClick={() => save({ ...e, errorDir: e.errorDir === d ? undefined : d })}>
              {d}
            </button>
          ))}
        </div>
      </div>
      <label className="field">
        <span className="small">推导链：误差从哪来 → 怎么传到结果（一步一行）</span>
        <textarea
          rows={4}
          value={e.chain || ''}
          onChange={(ev) => setE({ ...e, chain: ev.target.value })}
          onBlur={() => save(e)}
          placeholder={phys ? '电压表分流\n→ 电流表读数 I 比通过 R 的电流大\n→ R测 = U / I 偏小' : '装置内残留 H₂O 未赶尽\n→ 测得水的质量偏小\n→ 算出的 O 含量偏小'}
          aria-label="推导链"
        />
      </label>
    </Card>
  );
}

/** 复习看答案时显示的实验要点 */
export function ExperimentView({ e }: { e: ExperimentNote }) {
  return (
    <div className="exp-view small">
      <b>🔬 实验要点</b>
      {e.model && (
        <div>
          <span className="muted">模型：</span>
          <FigMd text={e.model} inline />
        </div>
      )}
      {e.principle && (
        <div>
          <span className="muted">原理：</span>
          <FigMd text={e.principle} inline />
        </div>
      )}
      {e.modelSketch && <SketchImg id={e.modelSketch} alt="装置图" />}
      {e.errorDir && (
        <div>
          <span className="muted">误差：</span>
          <b>{e.errorDir}</b>
        </div>
      )}
      {e.chain && <div className="exp-chain">{e.chain}</div>}
    </div>
  );
}

/** 化学流程题：拆成「条件 → 目的 → 方程式」微卡片进背诵复习 */
export function FlowCardsCard({ m, go }: { m: Mistake; go: (r: string) => void }) {
  const isFlow = m.questionTypeId === 'qt.ch.fx.lc' || !!m.flowCards?.length;
  const [rows, setRows] = useState<FlowCard[]>(m.flowCards || []);
  const [open, setOpen] = useState(isFlow);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  if (m.subject !== '化学' || m.microOf) return null;
  if (!open)
    return (
      <p className="small">
        <button className="ghost small" onClick={() => setOpen(true)}>
          ＋ 拆成流程微卡片（条件 → 目的 → 方程式）
        </button>
      </p>
    );
  const set = (i: number, k: 'cond' | 'purpose' | 'eq', v: string) => setRows(rows.map((r, j) => (j === i ? { ...r, [k]: v } : r)));
  const ask = async () => {
    setBusy('AI 拆卡中…');
    setMsg('');
    try {
      const cards = await draftFlowCards(m);
      // 已有的卡（有 cardId）保留，AI 拆的追加在后面
      setRows([...rows.filter((r) => r.cond.trim()), ...cards]);
    } catch (e) {
      setMsg(explainError(e));
    } finally {
      setBusy('');
    }
  };
  const save = async () => {
    const out = await syncFlowCards(m, rows);
    setRows(out);
    setMsg(out.length ? `已加入背诵复习：${out.length} 张卡，明天开始出现。` : '没有卡片。');
  };
  const dirty = JSON.stringify(rows) !== JSON.stringify(m.flowCards || []);
  return (
    <Card
      title="⚗️ 流程微卡片"
      actions={
        <>
          {!!m.flowCards?.length && <ClipBtn make={() => flowClip(m)} label="流程微卡片存进 Note" />}
          <button className="ghost small" disabled={!!busy} onClick={ask}>
            {busy || '✨ AI 从解析里拆'}
          </button>
        </>
      }
    >
      <p className="muted small">流程题丢分多在「这一步的目的」答不到采分点。拆成小卡片按背诵方式复习：看条件 → 说目的 → 写方程式。</p>
      {rows.length > 0 && (
        <div className="flow-rows">
          {rows.map((r, i) => (
            <div className="flow-row" key={i}>
              <input value={r.cond} onChange={(e) => set(i, 'cond', e.target.value)} placeholder="条件 / 操作，如：加入 H₂O₂" aria-label={`条件 ${i + 1}`} />
              <span className="flow-arrow">→</span>
              <textarea rows={2} value={r.purpose} onChange={(e) => set(i, 'purpose', e.target.value)} placeholder="目的（采分点表述）" aria-label={`目的 ${i + 1}`} />
              <input value={r.eq || ''} onChange={(e) => set(i, 'eq', e.target.value)} placeholder="方程式（选填），如 $\ce{2Fe^2+ + H2O2 + 2H+ = 2Fe^3+ + 2H2O}$" aria-label={`方程式 ${i + 1}`} />
              <button className="ghost small" onClick={() => setRows(rows.filter((_, j) => j !== i))} aria-label={`删除第 ${i + 1} 张`}>
                ✕
              </button>
              {r.eq?.trim() && (
                <div className="flow-eq small">
                  <FigMd text={r.eq} inline />
                </div>
              )}
            </div>
          ))}
        </div>
      )}
      <div className="row wrap" style={{ marginTop: 8 }}>
        <button className="small" onClick={() => setRows([...rows, { cond: '', purpose: '', eq: '' }])}>
          ＋ 一张
        </button>
        <button className="primary small" disabled={!dirty} onClick={save}>
          {m.flowCards?.length ? '保存修改' : '加入背诵复习'}
        </button>
        {m.flowCards?.length ? <span className="muted small">已有 {m.flowCards.length} 张在复习</span> : null}
      </div>
      {msg && <p className="small">{msg}</p>}
      {m.flowCards?.some((c) => c.cardId) && (
        <div className="row wrap small" style={{ marginTop: 6 }}>
          {m.flowCards.map((c, i) =>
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

/** 有机题：键线式 / 结构简式直接画在草稿板上作答 */
export function isOrganic(m: Pick<Mistake, 'subject' | 'questionTypeId' | 'nodeIds'>, nodeText = ''): boolean {
  if (m.subject !== '化学') return false;
  if (m.questionTypeId === 'qt.ch.fx.yj' || m.questionTypeId === 'qt.ch.xz.yj') return true;
  return /有机|烃|醇|醛|羧酸|酯|聚合/.test(nodeText);
}
export const ORGANIC_FOCUS = '学生在草稿板上手绘键线式 / 结构简式作答：按结构判断（碳骨架、官能团种类和位置、原子连接、H 数、反应类型），不苛求书写美观';

/** 概念性错误的反驳文本：先说出直觉，再驳倒，最后给课本表述 */
export function RefuteView({ r }: { r: { intuition: string; why: string; textbook: string } }) {
  return (
    <div className="refute">
      <div className="refute-row">
        <span className="refute-tag">直觉</span>
        <span>
          「<FigMd text={r.intuition} inline />」
        </span>
      </div>
      <div className="refute-row">
        <span className="refute-tag bad">为什么不对</span>
        <FigMd text={r.why} inline />
      </div>
      {r.textbook && (
        <div className="refute-row">
          <span className="refute-tag ok">课本怎么说</span>
          <FigMd text={r.textbook} inline />
        </div>
      )}
    </div>
  );
}

// ---------------- 化学三重表征（Johnstone） ----------------
export const TRIPLET_COLS: { k: keyof Triplet; label: string; hint: string }[] = [
  { k: 'macro', label: '宏观', hint: '看得见的现象：颜色、沉淀、气体、温度…' },
  { k: 'micro', label: '微观', hint: '粒子层面：离子 / 分子 / 电子怎么变' },
  { k: 'symbol', label: '符号', hint: '方程式、电子式、结构简式，如 \\ce{Fe^3+ + 3OH- -> Fe(OH)3 v}' },
];

export function TripletCard({ m }: { m: Mistake }) {
  const [t, setT] = useState<Triplet>(m.triplet || { macro: '', micro: '', symbol: '' });
  const [open, setOpen] = useState(!!m.triplet);
  const [busy, setBusy] = useState('');
  const [msg, setMsg] = useState('');
  if (m.subject !== '化学' || m.microOf) return null;
  if (!open)
    return (
      <p className="small">
        <button className="ghost small" onClick={() => setOpen(true)}>
          ＋ 三重表征（宏观 / 微观 / 符号）
        </button>
      </p>
    );
  const dirty = JSON.stringify(t) !== JSON.stringify(m.triplet || { macro: '', micro: '', symbol: '' });
  const ask = async () => {
    setBusy('AI 起草中…');
    setMsg('');
    try {
      setT(await draftTriplet(m));
    } catch (e) {
      setMsg(explainError(e));
    } finally {
      setBusy('');
    }
  };
  return (
    <Card
      title="🔺 三重表征"
      actions={
        <>
          {m.triplet && <ClipBtn make={() => tripletClip(m)} label="三重表征存进 Note" />}
          <button className="ghost small" disabled={!!busy} onClick={ask}>
            {busy || '✨ AI 起草三栏'}
          </button>
        </>
      }
    >
      <p className="muted small">同一件事用三种方式说：宏观现象、微观粒子、化学符号。复习时会随机遮住一栏让你补出来——三栏能互相换算才算真懂。</p>
      <div className="triplet">
        {TRIPLET_COLS.map((c) => (
          <label className="field" key={c.k}>
            <span className="small">
              <b>{c.label}</b>
            </span>
            <textarea rows={3} value={t[c.k]} onChange={(e) => setT({ ...t, [c.k]: e.target.value })} placeholder={c.hint} aria-label={c.label} />
            {t[c.k].includes('$') && <FigMd text={t[c.k]} inline />}
          </label>
        ))}
      </div>
      <div className="row">
        <button
          className="primary small"
          disabled={!dirty}
          onClick={async () => {
            const full = t.macro.trim() && t.micro.trim() && t.symbol.trim();
            await patchMistake(m.id, (x) => ({ ...x, triplet: full ? t : undefined }));
            setMsg(full ? '已保存，复习时会随机遮一栏。' : '三栏都写了才会在复习时出现。');
          }}
        >
          保存
        </button>
        {msg && <span className="small muted">{msg}</span>}
      </div>
    </Card>
  );
}

/** 复习时：随机遮住一栏，先想再点开 */
export function TripletQuiz({ t, seed }: { t: Triplet; seed: number }) {
  const hide = TRIPLET_COLS[seed % 3].k;
  const [shown, setShown] = useState(false);
  return (
    <div className="triplet-quiz small">
      <b>🔺 三重表征：补出被遮住的那一栏</b>
      <div className="triplet">
        {TRIPLET_COLS.map((c) => (
          <div key={c.k} className={`tq-col ${c.k === hide && !shown ? 'hidden' : ''}`}>
            <span className="muted">{c.label}</span>
            {c.k === hide && !shown ? (
              <button className="small" onClick={() => setShown(true)}>
                想好了，点开
              </button>
            ) : (
              <FigMd text={t[c.k]} inline />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
