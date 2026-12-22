/**
 * 看板（SPEC 9.1）+ 日报 / 周报（9.2）。所有数字由前端从本机数据计算。
 */
import { useEffect, useMemo, useState } from 'react';
import { Badge, Card } from '../components';
import { causeName } from '../lib/causes';
import { findKNode, inKNode, knowledgeTree, type KNode } from '../lib/curriculum/knowledge';
import type { Subject } from '../lib/curriculum';
import { db } from '../lib/db';
import { explainError } from '../lib/llm';
import { useLive } from '../lib/mistakes';
import { tally } from '../lib/chinese';
import { getReportSync, putRepoFile, refreshReports, reportKey, setReportSync, syncReports, weeklyAdvice } from '../lib/reports';
import { calibration, causesOf, FUNNEL, funnel, independence, reviewCompletion } from '../lib/stats';
import { dayStart } from '../lib/srs';
import { MISTAKE_SUBJECTS, type Mistake } from '../lib/types';
import { HBars, LineChart, StatTile, TableView } from '../ui/charts';
import { FigMd } from '../ui/QuestionView';

/** 掌握漏斗的有序蓝色阶（ordinal ramp：最浅一档也和白底拉开 2:1） */
const ORD = ['#84b9f3', '#519ced', '#2370cd', '#0f4a96'];
/** 热力图的顺序蓝阶（数量越多越深） */
const SEQ = ['#cce3fd', '#9dc8f7', '#6aabf1', '#338ced', '#2370cd', '#1757ac', '#0e3d7e'];
const pct = (a: number, b: number) => (b ? `${Math.round((a / b) * 100)}%` : '—');

function Funnel({ ms }: { ms: Mistake[] }) {
  const rows = funnel(ms);
  if (!rows.length) return <p className="muted small">还没有错题。</p>;
  const max = Math.max(...rows.map((r) => FUNNEL.reduce((a, s) => a + r.counts[s], 0)));
  return (
    <>
      <div className="legend">
        {FUNNEL.map((s, i) => (
          <span key={s}>
            <i style={{ background: ORD[i] }} />
            {s}
          </span>
        ))}
      </div>
      <div className="stack-rows">
        {rows.map((r) => {
          const total = FUNNEL.reduce((a, s) => a + r.counts[s], 0);
          return (
            <div key={r.subject} className="stack-row">
              <span className="hbar-l">{r.subject}</span>
              <span className="stack-track">
                <span className="fstack" style={{ width: `calc((100% - 48px) * ${total / max})` }}>
                  {FUNNEL.map((s, i) =>
                    r.counts[s] ? <span key={s} className="seg-fill" style={{ flex: r.counts[s], background: ORD[i] }} title={`${r.subject} · ${s}：${r.counts[s]} 题`} tabIndex={0} aria-label={`${r.subject} ${s} ${r.counts[s]} 题`} /> : null,
                  )}
                </span>
                <span className="hbar-v">{total}</span>
              </span>
            </div>
          );
        })}
      </div>
      <TableView head={['科目', ...FUNNEL, '已掌握占比']} rows={rows.map((r) => [r.subject, ...FUNNEL.map((s) => r.counts[s]), pct(r.counts['已掌握'], FUNNEL.reduce((a, s) => a + r.counts[s], 0))])} />
    </>
  );
}

/** 知识点热力图：按知识结构（板块 › 专题），点有下一级的格子进去看更细的（来源课程 › 题型 / 课次），最底层点格子看题 */
function Heatmap({ ms, subject, go }: { ms: Mistake[]; subject: string; go: (r: string) => void }) {
  const roots = useMemo(() => knowledgeTree(subject as Subject), [subject]);
  const [path, setPath] = useState<string[]>([]);
  useEffect(() => setPath([]), [subject]);
  const cur = path[path.length - 1];
  // 每个节点（含下面的）里还没掌握的错题数
  const count = useMemo(() => {
    const c = new Map<string, number>();
    const xs = ms.filter((m) => m.subject === subject && m.status !== '已掌握' && !m.deletedAt && m.outcome !== '好题' && m.nodeIds.length);
    const walk = (k: KNode) => {
      const n = xs.filter((m) => inKNode(m.nodeIds, k.covers)).length;
      if (!n) return;
      c.set(k.id, n);
      k.children.forEach(walk);
    };
    roots.forEach(walk);
    return c;
  }, [ms, subject, roots]);
  if (!roots.length) return <p className="muted small">{subject}没有知识树，看不了热力图。</p>;
  const node = (id: string) => findKNode(subject as Subject, id);
  // 顶层：每个板块一组，板块下的专题是格子；单独成块的专题（如数学「数列」）挨着放在一组
  const groups: { title: string; cells: KNode[] }[] = [];
  if (cur) groups.push({ title: '', cells: node(cur)?.children || [] });
  else
    for (const r of roots) {
      if (r.kind === 'group') groups.push({ title: r.name, cells: r.children });
      else if (groups.length && !groups[groups.length - 1].title) groups[groups.length - 1].cells.push(r);
      else groups.push({ title: '', cells: [r] });
    }
  const all = groups.flatMap((g) => g.cells);
  const max = Math.max(1, ...all.map((c) => count.get(c.id) || 0));
  const color = (n: number) => (n ? SEQ[Math.min(SEQ.length - 1, Math.floor((n / max) * (SEQ.length - 1)) || 1)] : '#f4f4f4');
  const dark = (n: number) => n > 0 && SEQ.indexOf(color(n)) >= 3;
  const showList = (id: string) => {
    sessionStorage.setItem('listFilter', JSON.stringify({ subject, node: id }));
    go('list');
  };
  const open = (n: KNode) => {
    if (n.children.length) setPath([...path, n.id]);
    else if (count.get(n.id)) showList(n.id);
  };
  const full = (id: string) => [...path.map((p) => node(p)?.name), node(id)?.name].filter(Boolean).join(' › ');
  return (
    <>
      {cur && (
        <nav className="crumbs row wrap" aria-label="热力图层级">
          <button className="ghost small" onClick={() => setPath([])}>
            全部专题
          </button>
          {path.map((id, i) => (
            <span key={id} className="row">
              <span className="muted">›</span>
              <button className={`ghost small ${i === path.length - 1 ? 'on' : ''}`} onClick={() => setPath(path.slice(0, i + 1))}>
                {node(id)?.name}
              </button>
            </span>
          ))}
          {!!count.get(cur) && (
            <button className="small" style={{ marginLeft: 'auto' }} onClick={() => showList(cur)}>
              看这部分的 {count.get(cur)} 道题
            </button>
          )}
        </nav>
      )}
      {groups.map((g) => (
        <div key={g.title || g.cells[0]?.id || 'cur'}>
          {g.title && <div className="heat-book">{g.title}</div>}
          <div className="heat">
            {g.cells.map((c) => {
              const n = count.get(c.id) || 0;
              const deeper = c.children.length > 0;
              return (
                <button key={c.id} className="heat-cell" style={{ background: color(n), color: dark(n) ? '#fff' : '#191919' }} title={`${full(c.id)}${c.sub ? `（${c.sub}）` : ''}：${n} 道未掌握${deeper ? '（点开看细分）' : n ? '（点开看题）' : ''}`} onClick={() => open(c)} aria-label={`${c.name}，${n} 道未掌握${deeper ? '，点开看细分' : ''}`}>
                  <span className="heat-name">{c.name}</span>
                  <span className="heat-foot">
                    <b>{n || ''}</b>
                    {deeper && <span className="heat-more">›</span>}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      ))}
      <div className="legend small">
        <span>少</span>
        {SEQ.map((c) => (
          <i key={c} style={{ background: c }} />
        ))}
        <span>多（未掌握错题数）。带 › 的格子点开看更细的知识点，最底层点格子看题。</span>
      </div>
      <TableView head={['知识点', '未掌握错题']} rows={all.filter((c) => count.get(c.id)).sort((a, b) => (count.get(b.id) || 0) - (count.get(a.id) || 0)).map((c) => [full(c.id), count.get(c.id) || 0])} />
    </>
  );
}

function Reports() {
  const rows = useLive(() => db.reports.orderBy('createdAt').reverse().toArray(), []);
  const sync = useLive(() => getReportSync(), []);
  const [kind, setKind] = useState<'日报' | '周报'>('日报');
  const [sel, setSel] = useState<string>('');
  const [busy, setBusy] = useState('');
  const [err, setErr] = useState('');
  useEffect(() => {
    refreshReports().catch(() => {});
  }, []);
  const list = (rows || []).filter((r) => r.kind === kind).sort((a, b) => b.key.localeCompare(a.key));
  const cur = list.find((r) => r.key === sel) || list[0];
  useEffect(() => {
    if (cur && !cur.seenAt) db.reports.update(cur.key, { seenAt: Date.now() });
  }, [cur]);
  return (
    <>
      <div className="row wrap no-print">
        <div className="seg">
          {(['日报', '周报'] as const).map((k) => (
            <button key={k} className={kind === k ? 'on' : ''} onClick={() => (setKind(k), setSel(''))}>
              {k}
            </button>
          ))}
        </div>
        <select value={cur?.key || ''} onChange={(e) => setSel(e.target.value)} style={{ width: 'auto' }} aria-label="选报告">
          {list.map((r) => (
            <option key={r.key} value={r.key}>
              {r.key.split(':')[1]}
              {r.key === reportKey(kind, Date.now()) ? (kind === '日报' ? '（今天，实时）' : '（本周，实时）') : ''}
            </option>
          ))}
        </select>
        <button onClick={() => window.print()}>打印</button>
        {kind === '周报' && cur && (
          <button
            disabled={!!busy}
            onClick={async () => {
              setBusy('AI 写建议中…');
              setErr('');
              try {
                await weeklyAdvice(cur.key);
              } catch (e) {
                setErr(explainError(e));
              } finally {
                setBusy('');
              }
            }}
          >
            {busy || (cur.advice ? '重写下周建议' : 'AI 写下周建议')}
          </button>
        )}
      </div>
      {err && <p className="err">{err}</p>}
      {cur ? (
        <Card className="report">
          <FigMd text={cur.markdown} />
          <p className="muted small no-print">
            数字都是从这台 iPad 上的记录算出来的。{cur.uploadedAt ? `已发给 Berry（${new Date(cur.uploadedAt).toLocaleString()} 上传）` : sync?.enabled ? '等待上传…' : ''}
          </p>
        </Card>
      ) : (
        <p className="muted">还没有报告。</p>
      )}
      <p className="muted small no-print">
        日报每天自动生成，周报每周一开始、周日晚上补上 AI 写的下周建议。
      </p>
      <EmailCard />
    </>
  );
}

/** 发邮件给 Berry：把报告上传到私有课本仓库的 reports/，仓库里的定时任务每晚发邮件 */
function EmailCard() {
  const sync = useLive(() => getReportSync(), []);
  const [msg, setMsg] = useState('');
  if (!sync) return null;
  return (
    <Card title="每天发邮件给 Berry" className="no-print">
      <p className="small muted">
        打开后，日报和周报（只有统计数字，没有题目原文）会上传到私有仓库 <code>reports/</code> 文件夹，仓库里的定时任务每晚 24:00 把这一天的日报发到 Berry 的邮箱，周日再加发周报；那天没打开工作台，邮件会写"今天没有学习"。
        需要「课本」页里填的 GitHub token 有 <b>Contents：Read and write</b> 权限（README 里有步骤）。
      </p>
      <label className="check">
        <input type="checkbox" checked={sync.enabled} onChange={(e) => { const on = e.target.checked; setReportSync({ enabled: on }).then(() => { if (on) syncReports(); }); }} /> 打开
      </label>
      {sync.enabled && (
        <div className="row wrap small">
          {sync.lastError ? <span className="err">上次上传失败：{sync.lastError}</span> : sync.lastAt ? <span className="muted">上次上传：{new Date(sync.lastAt).toLocaleString()}</span> : null}
          <button className="small" onClick={() => syncReports().then(async () => setMsg((await getReportSync()).lastError ? '上传失败，看上面的原因' : '已上传'))}>
            现在上传
          </button>
          <button
            className="small ghost"
            onClick={async () => {
              setMsg('测试中…');
              try {
                await putRepoFile('reports/test.md', `# 测试\n\n工作台写入测试 ${new Date().toLocaleString()}\n`, '写入测试');
                setMsg('写入成功：token 有写权限');
              } catch (e) {
                setMsg(e instanceof Error ? e.message : String(e));
              }
            }}
          >
            测试写入权限
          </button>
          {msg && <span>{msg}</span>}
        </div>
      )}
    </Card>
  );
}

export default function DashboardPage({ go }: { go: (r: string) => void }) {
  const [tab, setTab] = useState<'board' | 'reports'>(() => (location.hash.includes('reports') ? 'reports' : 'board'));
  const ms = useLive(() => db.mistakes.filter((m) => !m.deletedAt).toArray(), []);
  const vocab = useLive(() => db.vocab.toArray(), []);
  const essays = useLive(() => db.essays.toArray(), []);
  const [subject, setSubject] = useState<string>('');
  const [days, setDays] = useState(30);
  const now = Date.now();
  const since = dayStart(now, -days + 1);
  if (!ms || !vocab || !essays) return <p className="muted">加载中…</p>;
  const scoped = subject ? ms.filter((m) => m.subject === subject) : ms;
  const c7 = reviewCompletion(scoped, now, 7);
  const c30 = reviewCompletion(scoped, now, 30);
  const ind = independence(scoped, since);
  const indTotal = ind.reduce((a, b) => a + b, 0);
  const weekStart = dayStart(now, -((new Date(now).getDay() + 6) % 7));
  // 错因分布
  const causeCount = new Map<string, number>();
  for (const m of scoped) if (m.createdAt >= since && m.outcome !== '好题') for (const c of causesOf(m)) causeCount.set(c, (causeCount.get(c) || 0) + 1);
  const causes = [...causeCount.entries()].sort((a, b) => b[1] - a[1]).slice(0, 10);
  const zh = ms.filter((m) => m.subject === '语文' && m.createdAt >= since);
  const traps = tally(zh, (m) => m.traps);
  const dimsMissed = tally(zh, (m) => m.dimMissed);
  // 自评校准（按科目）
  const calRows = MISTAKE_SUBJECTS.map((sub) => ({ sub, c: calibration(ms.filter((m) => m.subject === sub), since) })).filter((x) => x.c.会.ok + x.c.会.bad + x.c.半会.ok + x.c.半会.bad + x.c.不会.ok + x.c.不会.bad > 0);
  const over = calRows.filter((x) => x.c.会.ok + x.c.会.bad >= 5 && x.c.会.bad / (x.c.会.ok + x.c.会.bad) > 0.2);
  // 作文
  const essayPts = essays
    .flatMap((e) => e.drafts.filter((d) => d.grade).map((d) => ({ e, g: d.grade! })))
    .sort((a, b) => a.g.at - b.g.at)
    .map(({ e, g }, i) => ({ id: `${e.id}-${i}`, label: new Date(g.at).toLocaleDateString().slice(5), sub: e.task, y: g.total / g.max, raw: `${g.total}/${g.max}${e.teacherScore != null ? `，老师 ${e.teacherScore}` : ''}` }));
  const vDue = vocab.filter((v) => v.srs.nextReviewAt <= now).length;
  const vWeek = vocab.filter((v) => v.addedAt >= weekStart).length;

  return (
    <div className="page">
      <div className="row wrap no-print" style={{ justifyContent: 'space-between' }}>
        <h1>看板</h1>
        <div className="seg">
          <button className={tab === 'board' ? 'on' : ''} onClick={() => (setTab('board'), go('board'))}>
            看板
          </button>
          <button className={tab === 'reports' ? 'on' : ''} onClick={() => (setTab('reports'), go('reports'))}>
            日报 / 周报
          </button>
        </div>
      </div>
      {tab === 'reports' ? (
        <Reports />
      ) : (
        <>
          <div className="row wrap">
            <select value={subject} onChange={(e) => setSubject(e.target.value)} style={{ width: 'auto' }} aria-label="科目">
              <option value="">全部科目</option>
              {MISTAKE_SUBJECTS.map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
            <div className="seg">
              {[7, 30, 90].map((d) => (
                <button key={d} className={days === d ? 'on' : ''} onClick={() => setDays(d)}>
                  近 {d} 天
                </button>
              ))}
            </div>
          </div>
          <div className="stats">
            <StatTile label="复习完成率 · 近 7 天" value={c7.rate == null ? '—' : pct(c7.done, c7.due)} note={`做了 ${c7.done} 次，欠 ${c7.due - c7.done} 题`} />
            <StatTile label="复习完成率 · 近 30 天" value={c30.rate == null ? '—' : pct(c30.done, c30.due)} note={`做了 ${c30.done} 次`} />
            <StatTile label="本周新增错题" value={String(scoped.filter((m) => m.createdAt >= weekStart).length)} note={`已掌握共 ${scoped.filter((m) => m.status === '已掌握').length} 题`} />
            <StatTile label="单词本" value={`${vocab.length} 个`} note={`本周新增 ${vWeek} · 今天到期 ${vDue}`} />
          </div>

          <Card title="掌握漏斗">
            <Funnel ms={scoped} />
          </Card>

          <div className="grid2">
            <Card title={<>错因分布 <span className="muted small">近 {days} 天，点错因看题</span></>}>
              {causes.length ? (
                <>
                  <HBars rows={causes.map(([c, n]) => ({ key: c, label: causeName(c), value: n, detail: `${causeName(c)}：${n} 题` }))} format={(v) => `${v}`} onPick={(c) => (sessionStorage.setItem('listFilter', JSON.stringify({ subject, cause: c })), go('list'))} />
                  <TableView head={['错因', '题数']} rows={causes.map(([c, n]) => [causeName(c), n])} />
                </>
              ) : (
                <p className="muted small">这段时间还没有带错因的错题。</p>
              )}
            </Card>
            <Card title={<>独立程度 <span className="muted small">复盘时看提示到哪一级</span></>}>
              {indTotal ? (
                <>
                  <HBars max={indTotal} rows={['没看提示', '只看提示 1', '看了提示 2', '看了完整解析'].map((l, i) => ({ key: l, label: l, value: ind[i], detail: `${l}：${ind[i]} 题` }))} format={(v) => pct(v, indTotal)} />
                  <TableView head={['级别', '题数', '占比']} rows={['没看提示', '只看提示 1', '看了提示 2', '看了完整解析'].map((l, i) => [l, ind[i], pct(ind[i], indTotal)])} />
                </>
              ) : (
                <p className="muted small">还没有诊断过的错题。</p>
              )}
            </Card>
          </div>

          {(!subject || subject === '语文') && (traps.length > 0 || dimsMissed.length > 0) && (
            <Card title={<>语文：最常掉的坑 <span className="muted small">近 {days} 天，自己在错题里勾的</span></>}>
              <div className="grid2">
                <div>
                  <h4>设误陷阱 Top 3</h4>
                  {traps.length ? <HBars rows={traps.slice(0, 3).map(([t, n]) => ({ key: t, label: t, value: n, detail: `${t}：${n} 题` }))} format={(v) => `${v}`} /> : <p className="muted small">还没勾过。</p>}
                </div>
                <div>
                  <h4>最常漏的踩点维度</h4>
                  {dimsMissed.length ? <HBars rows={dimsMissed.slice(0, 3).map(([t, n]) => ({ key: t, label: t, value: n, detail: `${t}：${n} 题` }))} format={(v) => `${v}`} /> : <p className="muted small">还没勾过。</p>}
                </div>
              </div>
              <TableView head={['类别', '名称', '题数']} rows={[...traps.map(([t, n]) => ['陷阱', t, n]), ...dimsMissed.map(([t, n]) => ['漏掉的维度', t, n])]} />
            </Card>
          )}

          <Card title={<>知识点热力图 <span className="muted small">颜色 = 还没掌握的错题数</span></>}>
            <div className="seg wrap">
              {['数学', '物理', '化学', '生物', '语文', '英语'].map((s) => (
                <button key={s} className={(subject || '数学') === s ? 'on' : ''} onClick={() => setSubject(s)}>
                  {s}
                </button>
              ))}
            </div>
            <Heatmap ms={ms} subject={['数学', '物理', '化学', '生物', '语文', '英语'].includes(subject) ? subject : '数学'} go={go} />
          </Card>

          <div className="grid2">
            <Card title={<>自评校准 <span className="muted small">看答案前的把握 vs 实际</span></>}>
              {calRows.length ? (
                <>
                  {over.map((x) => (
                    <p key={x.sub} className="warnbox small">
                      ⚠ 你可能高估了自己在<b>{x.sub}</b>的掌握程度：选「有把握」的题里错了 {pct(x.c.会.bad, x.c.会.ok + x.c.会.bad)}。
                    </p>
                  ))}
                  <div className="tbl-wrap">
                    <table className="tbl small">
                      <thead>
                        <tr>
                          <th>科目</th>
                          <th>有把握 → 错</th>
                          <th>不太确定 → 对</th>
                          <th>不会</th>
                        </tr>
                      </thead>
                      <tbody>
                        {calRows.map(({ sub, c }) => (
                          <tr key={sub}>
                            <td>{sub}</td>
                            <td className="num">
                              {c.会.bad} / {c.会.ok + c.会.bad}（{pct(c.会.bad, c.会.ok + c.会.bad)}）
                            </td>
                            <td className="num">
                              {c.半会.ok} / {c.半会.ok + c.半会.bad}
                            </td>
                            <td className="num">{c.不会.ok + c.不会.bad}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              ) : (
                <p className="muted small">复习时选了把握度以后，这里会显示。</p>
              )}
            </Card>
            <Card title={<>作文得分率 <span className="muted small">AI 估分，提示里有老师分</span></>}>
              {essayPts.length ? (
                <>
                  <LineChart title="作文得分率" points={essayPts} format={(y) => `${Math.round(y * 100)}%`} height={180} />
                  <TableView
                    head={['日期', '类型', 'AI 估分', '老师', '差']}
                    rows={essays
                      .flatMap((e) => {
                        const g = [...e.drafts].reverse().find((d) => d.grade)?.grade;
                        return g ? [[new Date(g.at).toLocaleDateString(), e.task, `${g.total}/${g.max}`, e.teacherScore ?? '—', e.teacherScore != null ? e.teacherScore - g.total : '—']] : [];
                      })}
                  />
                </>
              ) : (
                <p className="muted small">还没有批改过的作文。</p>
              )}
            </Card>
          </div>
          <p className="muted small">
            复习完成率 = 这段时间做过的复习次数 ÷（做过的 + 现在还欠着的）。<Badge>近 {days} 天</Badge> 作用于错因、独立程度和自评校准；漏斗和热力图是现在的状态。
          </p>
        </>
      )}
    </div>
  );
}
