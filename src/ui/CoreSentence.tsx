/**
 * 「核心一句话」卡片：AI 起草 → 学生确认或修改。生物要先对照课本核对出处。
 */
import { useEffect, useState } from 'react';
import { Badge } from '../components';
import { parseCitations, type ParsedCitation } from '../lib/citation';
import { claimOverlap, findBioPage, hasTextbook, pageAround, parseTextbookURL } from '../lib/textbook';
import TbPageSheet, { claimTerms } from './TbPageSheet';
import { redraftCore } from '../lib/ai';
import { explainError } from '../lib/llm';
import { patchMistake } from '../lib/mistakes';
import type { Mistake, WebSource } from '../lib/types';
import { FigMd } from './QuestionView';
import { SketchField, SketchImg } from './Sketch';
import { SCIENCE } from '../prompts/common';

export function Sources({ sources }: { sources?: WebSource[] }) {
  const [open, setOpen] = useState<{ bookId: string; pdf: number } | null>(null);
  if (!sources?.length) return null;
  const book = sources.filter((s) => parseTextbookURL(s.url));
  const web = sources.filter((s) => !parseTextbookURL(s.url));
  return (
    <>
      {book.length > 0 && (
        <details className="sources" open>
          <summary>课本来源（{book.length}，本机课本包）</summary>
          <div className="row wrap">
            {book.map((s) => (
              <button key={s.url} className="chip" onClick={() => setOpen(parseTextbookURL(s.url))}>
                📖 {s.title}
              </button>
            ))}
          </div>
        </details>
      )}
      {web.length > 0 && (
        <details className="sources">
          <summary>联网来源（{web.length}）</summary>
          <ol>
            {web.map((s) => (
              <li key={s.url}>
                <a href={s.url} target="_blank" rel="noreferrer">
                  {s.title || s.url}
                </a>
              </li>
            ))}
          </ol>
        </details>
      )}
      {open && <TbPageSheet bookId={open.bookId} pdf={open.pdf} onClose={() => setOpen(null)} />}
    </>
  );
}

type PageCheck = { state: 'none' } | { state: 'missing' } | { state: 'found'; bookId: string; pdf: number; overlap: number; terms: string[] };

/** 出处到书页的：在本机课本里核对这一页存不存在、这句话在不在这页（含前后页） */
async function checkPage(c: ParsedCitation): Promise<PageCheck> {
  if (!(await hasTextbook('生物'))) return { state: 'none' };
  const f = await findBioPage(c.book, c.page!);
  if (!f) return { state: 'missing' };
  const around = await pageAround(f.book.id, f.page.pdf);
  const text = [around.prev?.text, around.page?.text, around.next?.text].join('\n');
  return { state: 'found', bookId: f.book.id, pdf: f.page.pdf, overlap: claimOverlap(c.claim, text), terms: claimTerms(c.claim) };
}
const pageOk = (r: PageCheck, c: ParsedCitation) => r.state === 'found' && (r.overlap >= 0.5 || !c.claim);

/**
 * 生物：要不要强制勾选「我已对照课本核对过」。
 * 只有出处都在本机课本里「原文吻合」时不用勾（避免习惯性盲勾）；
 * 没导入课本包（走联网搜索）、出处可疑、这页没找到这句话、没有任何出处 → 要勾。
 * 只写了【课本未涉及】的不用勾（已经明确提示以老师为准）。
 */
export async function bioNeedsCheck(text: string): Promise<boolean> {
  if (!(await hasTextbook('生物'))) return true;
  const cs = parseCitations(text);
  if (!cs.length) return !text.includes('【课本未涉及】');
  for (const c of cs) {
    if (c.kind !== 'page') return true;
    if (!pageOk(await checkPage(c), c)) return true;
  }
  return false;
}
export function useBioNeedsCheck(text: string, on: boolean): boolean | null {
  const [r, setR] = useState<boolean | null>(null);
  useEffect(() => {
    if (!on) return;
    let alive = true;
    setR(null);
    const t = setTimeout(() => bioNeedsCheck(text).then((x) => alive && setR(x)), 300);
    return () => {
      alive = false;
      clearTimeout(t);
    };
  }, [text, on]);
  return on ? r : false;
}

function PageCitation({ c }: { c: ParsedCitation }) {
  const [r, setR] = useState<PageCheck | null>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    let alive = true;
    checkPage(c).then((x) => alive && setR(x));
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.book, c.page, c.claim]);
  if (!r) return <li className="muted small">{c.raw} 核对中…</li>;
  if (r.state === 'none')
    return (
      <li>
        <Badge>未核对</Badge> {c.raw} <span className="muted small">导入课本包后可以自动核对原文</span>
      </li>
    );
  if (r.state === 'missing')
    return (
      <li className="bad">
        <Badge tone="warn">出处可疑</Badge> {c.raw} <span className="muted small">课本里没有这一页</span>
      </li>
    );
  const ok = pageOk(r, c);
  return (
    <li className={ok ? '' : 'bad'}>
      {ok ? <Badge tone="ok">原文吻合</Badge> : <Badge tone="warn">这页没找到这句话</Badge>} {c.raw}{' '}
      <button className="ghost small" onClick={() => setOpen(true)}>
        看原文
      </button>
      {!ok && <span className="muted small"> 可能是编的或换了说法，请看原文核对</span>}
      {open && <TbPageSheet bookId={r.bookId} pdf={r.pdf} terms={r.terms} onClose={() => setOpen(false)} />}
    </li>
  );
}

/** 列出文本里的课本出处，标出不存在的（可能是模型编的） */
export function CitationCheck({ text }: { text: string }) {
  const cs = parseCitations(text);
  if (!cs.length) return text.includes('【课本未涉及】') ? <p className="small"><Badge tone="warn">课本未涉及</Badge> 这部分课本里没有依据，请以老师讲的为准。</p> : null;
  return (
    <ul className="cites">
      {cs.map((c, i) =>
        c.kind === 'page' ? (
          <PageCitation key={i} c={c} />
        ) : (
          <li key={i} className={c.valid ? '' : 'bad'}>
            {c.valid ? <Badge tone="ok">出处存在</Badge> : <Badge tone="warn">出处可疑</Badge>} {c.raw} <span className="muted small">{c.valid ? c.title : c.problem}</span>
          </li>
        ),
      )}
    </ul>
  );
}

export default function CoreSentenceCard({ m, compact }: { m: Mistake; compact?: boolean }) {
  const core = m.core;
  const [editing, setEditing] = useState(!core || core.status === '待确认');
  const [text, setText] = useState(core?.text || '');
  const [keyStep, setKeyStep] = useState(core?.keyStep || '');
  const [checked, setChecked] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const bio = m.subject === '生物';
  const science = SCIENCE.includes(m.subject);
  const needCheck = useBioNeedsCheck(text, bio && editing);

  const redraft = async () => {
    setBusy(true);
    setErr('');
    try {
      const r = await redraftCore(m);
      setText(r.text);
      setKeyStep(r.keyStep || '');
      await patchMistake(m.id, (x) => ({ ...x, core: { sketch: x.core?.sketch, text: r.text, aiText: r.text, keyStep: r.keyStep, sources: r.sources, status: '待确认' } }));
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
      core: { ...(x.core || {}), text: t, keyStep: keyStep.trim() || undefined, citation: parseCitations(t)[0]?.raw, status: '已确认', confirmedAt: Date.now() },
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
        {core.keyStep && (
          <div className="small key-step">
            <b>关键第一步：</b>
            <FigMd text={core.keyStep} inline />
          </div>
        )}
        {science && !compact ? (
          <SketchField
            owner={m.id}
            id={core.sketch}
            label="草图"
            hint={m.subject === '物理' ? '受力图、运动过程、电路：一张图 + 一句话，比长篇文字好记' : '示意图、结构式、数轴：一张图 + 一句话'}
            onChange={(id) => patchMistake(m.id, (x) => (x.core ? { ...x, core: { ...x.core, sketch: id } } : x))}
          />
        ) : (
          core.sketch && <SketchImg id={core.sketch} />
        )}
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
        {science && ' 理科按「遇到【题目特征】，先【第一步动作】，别漏【易错条件】」写，三处都要具体。'}
      </p>
      <textarea
        rows={2}
        value={text}
        placeholder={busy ? 'AI 起草中…' : science ? '遇到【题目特征】，先【第一步动作】，别漏【易错条件】' : bio ? '例：分泌蛋白先在内质网加工，再到高尔基体【必修1 第52页】' : '例：看到「匀变速 + 相邻相等时间」就想到 Δx = aT²'}
        onChange={(e) => setText(e.target.value)}
      />
      {science && (
        <label className="field">
          <span className="small muted">关键第一步（选填，计算大题用）</span>
          <input value={keyStep} onChange={(e) => setKeyStep(e.target.value)} placeholder="例：先对整体用动量守恒列 m₁v₀ = (m₁+m₂)v" />
        </label>
      )}
      {bio && text && <CitationCheck text={text} />}
      {core?.sources && <Sources sources={core.sources} />}
      {err && <p className="err">{err}</p>}
      {bio && needCheck && (
        <label className="check">
          <input type="checkbox" checked={checked} onChange={(e) => setChecked(e.target.checked)} />
          我已经翻课本核对过这句话和出处
          <span className="muted small">（{text.includes('【') ? '有出处没对上原文，或没导入课本包' : '没有写出处'}）</span>
        </label>
      )}
      <div className="row wrap">
        <button className="primary" disabled={!text.trim() || (bio && (needCheck === null || (needCheck && !checked)))} onClick={confirm}>
          确认这句话
        </button>
        <button disabled={busy} onClick={redraft}>
          {busy ? (bio ? '查课本中…' : '起草中…') : core ? 'AI 重新起草' : 'AI 起草'}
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
