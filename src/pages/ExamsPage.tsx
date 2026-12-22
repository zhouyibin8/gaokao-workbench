/**
 * 考试 / 测试：记录每次考试的各科成绩、赋分、班级和年级排名，看成绩波动。
 * 趋势用「得分率」（不同考试满分不同）；名次图小的在上；每张图都能展开表格。
 */
import { useMemo, useState } from 'react';
import { Card } from '../components';
import { db } from '../lib/db';
import { byDate, counted, examTotal, fmt, pct, rankSeries, seriesStats, rawRateSeries, subjectSeries, subjectSwings, totalSeries, type Point } from '../lib/exams';
import { today, uid, useLive } from '../lib/mistakes';
import { EXAM_KINDS, EXAM_SUBJECTS, type Exam, type ExamKind, type ExamScore, type ExamSubject } from '../lib/types';
import { HBars, LineChart, StatTile, TableView, VIZ } from '../ui/charts';

const FULL: Record<ExamSubject, number> = { 语文: 150, 数学: 150, 英语: 150, 物理: 100, 化学: 100, 生物: 100 };
/** 江西 3+1+2：化学、生物是再选科目，可以填赋分 */
const ASSIGNED: ExamSubject[] = ['化学', '生物'];
const BIG: ExamKind[] = ['月考', '联考', '期中', '期末', '模考'];

const toPts = (ps: Point[]) => ps.map((p) => ({ id: p.id, label: p.label, sub: p.date, y: p.y, raw: p.raw }));
const pp = (d: number) => `${d > 0 ? '+' : d < 0 ? '−' : '±'}${Math.abs(d * 100).toFixed(1)} 个百分点`;
const num = (v: string) => (v.trim() === '' || !Number.isFinite(Number(v)) ? undefined : Number(v));

function ExamForm({ exam, onDone }: { exam?: Exam; onDone: () => void }) {
  const [name, setName] = useState(exam?.name || '');
  const [date, setDate] = useState(exam?.date || today());
  const [kind, setKind] = useState<ExamKind>(exam?.kind || '月考');
  const [rows, setRows] = useState<Record<string, Record<string, string>>>(() =>
    Object.fromEntries(
      EXAM_SUBJECTS.map((k) => {
        const s = exam?.scores[k];
        return [k, { score: s?.score?.toString() ?? '', full: (s?.full ?? FULL[k]).toString(), assigned: s?.assigned?.toString() ?? '', classRank: s?.classRank?.toString() ?? '', gradeRank: s?.gradeRank?.toString() ?? '' }];
      }),
    ),
  );
  const [tot, setTot] = useState({
    total: exam?.total?.toString() ?? '',
    totalFull: exam?.totalFull?.toString() ?? '',
    classRank: exam?.classRank?.toString() ?? '',
    gradeRank: exam?.gradeRank?.toString() ?? '',
    classSize: exam?.classSize?.toString() ?? '',
    gradeSize: exam?.gradeSize?.toString() ?? '',
  });
  const [note, setNote] = useState(exam?.note || '');
  const scores: Exam['scores'] = {};
  for (const k of EXAM_SUBJECTS) {
    const r = rows[k];
    const score = num(r.score);
    const full = num(r.full);
    if (score === undefined || !full) continue;
    const s: ExamScore = { score, full };
    if (num(r.assigned) !== undefined) s.assigned = num(r.assigned);
    if (num(r.classRank)) s.classRank = num(r.classRank);
    if (num(r.gradeRank)) s.gradeRank = num(r.gradeRank);
    scores[k] = s;
  }
  const draft: Exam = {
    id: exam?.id || uid(),
    name: name.trim() || `${kind} ${date}`,
    date,
    kind,
    scores,
    total: num(tot.total),
    totalFull: num(tot.totalFull),
    classRank: num(tot.classRank) || undefined,
    gradeRank: num(tot.gradeRank) || undefined,
    classSize: num(tot.classSize) || undefined,
    gradeSize: num(tot.gradeSize) || undefined,
    note: note.trim() || undefined,
    createdAt: exam?.createdAt || Date.now(),
    updatedAt: Date.now(),
  };
  const auto = examTotal({ ...draft, total: undefined, totalFull: undefined });
  const bad = EXAM_SUBJECTS.filter((k) => scores[k] && scores[k]!.score > scores[k]!.full);
  const set = (k: string, f: string, v: string) => setRows((r) => ({ ...r, [k]: { ...r[k], [f]: v } }));
  return (
    <Card title={exam ? '修改考试' : '记一次考试'}>
      <div className="row wrap">
        <input value={name} onChange={(e) => setName(e.target.value)} placeholder="名称，如：高二上 12 月月考" style={{ flex: 2, minWidth: 220 }} aria-label="考试名称" />
        <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="日期" style={{ width: 170 }} />
        <select value={kind} onChange={(e) => setKind(e.target.value as ExamKind)} style={{ width: 'auto' }} aria-label="类型">
          {EXAM_KINDS.map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
      </div>
      <div className="tbl-wrap">
        <table className="tbl exam-form">
          <thead>
            <tr>
              <th>科目</th>
              <th>得分</th>
              <th>满分</th>
              <th>赋分</th>
              <th>班排</th>
              <th>级排</th>
            </tr>
          </thead>
          <tbody>
            {EXAM_SUBJECTS.map((k) => (
              <tr key={k}>
                <td>{k}</td>
                {(['score', 'full', 'assigned', 'classRank', 'gradeRank'] as const).map((f) => (
                  <td key={f}>
                    {f === 'assigned' && !ASSIGNED.includes(k) ? (
                      <span className="muted">—</span>
                    ) : (
                      <input type="number" inputMode="decimal" min={0} value={rows[k][f]} onChange={(e) => set(k, f, e.target.value)} aria-label={`${k}${{ score: '得分', full: '满分', assigned: '赋分', classRank: '班排', gradeRank: '级排' }[f]}`} />
                    )}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="muted small">没考的科目空着。化学、生物有赋分就填，总分按赋分算。</p>
      <div className="row wrap exam-tot">
        <label>
          总分 <input type="number" inputMode="decimal" value={tot.total} onChange={(e) => setTot({ ...tot, total: e.target.value })} placeholder={auto ? fmt(auto.total) : ''} aria-label="总分" />
        </label>
        <label>
          总分满分 <input type="number" inputMode="decimal" value={tot.totalFull} onChange={(e) => setTot({ ...tot, totalFull: e.target.value })} placeholder={auto ? fmt(auto.full) : ''} aria-label="总分满分" />
        </label>
        <label>
          班级名次 <input type="number" value={tot.classRank} onChange={(e) => setTot({ ...tot, classRank: e.target.value })} aria-label="班级名次" />
        </label>
        <label>
          班级人数 <input type="number" value={tot.classSize} onChange={(e) => setTot({ ...tot, classSize: e.target.value })} aria-label="班级人数" />
        </label>
        <label>
          年级名次 <input type="number" value={tot.gradeRank} onChange={(e) => setTot({ ...tot, gradeRank: e.target.value })} aria-label="年级名次" />
        </label>
        <label>
          年级人数 <input type="number" value={tot.gradeSize} onChange={(e) => setTot({ ...tot, gradeSize: e.target.value })} aria-label="年级人数" />
        </label>
      </div>
      <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="备注（选填）：这次哪里失分多、状态怎么样" />
      {bad.length > 0 && <p className="err">{bad.join('、')}的得分比满分还高</p>}
      <div className="row">
        <button
          className="primary"
          disabled={!Object.keys(scores).length && !num(tot.total)}
          onClick={async () => {
            if (bad.length) return;
            await db.exams.put(draft);
            onDone();
          }}
        >
          保存
        </button>
        <button className="ghost" onClick={onDone}>
          取消
        </button>
        {exam && (
          <button
            className="ghost danger"
            onClick={async () => {
              if (confirm(`删除「${exam.name}」？`)) {
                await db.exams.delete(exam.id);
                onDone();
              }
            }}
          >
            删除
          </button>
        )}
      </div>
    </Card>
  );
}

export default function ExamsPage() {
  const all = useLive(() => db.exams.toArray(), []);
  const [editing, setEditing] = useState<Exam | 'new' | null>(null);
  const [scope, setScope] = useState<'all' | 'big' | 'small'>('all');
  const exams = useMemo(() => (all || []).filter((e) => scope === 'all' || (scope === 'big' ? BIG.includes(e.kind) : !BIG.includes(e.kind))).sort(byDate), [all, scope]);
  if (!all) return <p className="muted">加载中…</p>;

  const total = totalSeries(exams);
  const ts = seriesStats(total);
  const grade = rankSeries(exams, 'gradeRank');
  const cls = rankSeries(exams, 'classRank');
  const gs = seriesStats(grade, true);
  const cs = seriesStats(cls, true);
  const swings = subjectSwings(exams);
  const pick = (id: string) => setEditing(all.find((e) => e.id === id) || null);

  return (
    <div className="page">
      <div className="row wrap" style={{ justifyContent: 'space-between' }}>
        <h1>
          考试 <span className="muted small">{all.length} 次</span>
        </h1>
        <button className="primary" onClick={() => setEditing('new')}>
          ＋ 记一次考试
        </button>
      </div>
      {editing && <ExamForm key={editing === 'new' ? 'new' : editing.id} exam={editing === 'new' ? undefined : editing} onDone={() => setEditing(null)} />}
      {!all.length && !editing && <p className="muted">还没有记录。每次考完把各科分数和排名记下来，这里会画出成绩变化。</p>}

      {all.length > 0 && (
        <>
          <div className="seg">
            <button className={scope === 'all' ? 'on' : ''} onClick={() => setScope('all')}>
              全部
            </button>
            <button className={scope === 'big' ? 'on' : ''} onClick={() => setScope('big')}>
              月考及以上
            </button>
            <button className={scope === 'small' ? 'on' : ''} onClick={() => setScope('small')}>
              周测等
            </button>
          </div>

          <div className="stats">
            <StatTile label="最近一次总分得分率" value={ts.latest != null ? pct(ts.latest, 1) : '—'} delta={ts.delta != null ? `比上次 ${pp(ts.delta)}` : undefined} deltaGood={ts.delta == null || Math.abs(ts.delta) < 0.0005 ? null : ts.delta > 0} note={total.length ? total[total.length - 1].raw : undefined} />
            <StatTile label="年级名次" value={gs.latest != null ? `第 ${gs.latest} 名` : '—'} delta={gs.delta ? `比上次${gs.delta > 0 ? '进步' : '退步'} ${Math.abs(gs.delta)} 名` : undefined} deltaGood={gs.delta ? gs.delta > 0 : null} note={gs.best != null ? `最好 第 ${gs.best} 名` : undefined} />
            <StatTile label="最好得分率" value={ts.best != null ? pct(ts.best, 1) : '—'} note={ts.mean != null ? `平均 ${pct(ts.mean, 1)}` : undefined} />
            <StatTile label="波动（标准差）" value={ts.sd != null ? `${(ts.sd * 100).toFixed(1)} 个百分点` : '—'} note={ts.sd != null ? (ts.sd < 0.02 ? '很稳' : ts.sd < 0.04 ? '有起伏' : '起伏较大') : '至少两次才能算'} />
          </div>

          <Card title="总分得分率">
            <LineChart title="总分得分率" points={toPts(total)} format={(y) => pct(y)} reference={ts.mean != null && total.length > 1 ? { y: ts.mean, label: `平均 ${pct(ts.mean)}` } : undefined} onPick={pick} />
            <TableView head={['考试', '日期', '总分', '得分率', '班排', '级排']} rows={exams.map((e) => {
              const t = examTotal(e);
              return [e.name, e.date, t ? `${fmt(t.total)} / ${fmt(t.full)}` : '—', t ? pct(t.total / t.full, 1) : '—', e.classRank ? `${e.classRank}${e.classSize ? '/' + e.classSize : ''}` : '—', e.gradeRank ? `${e.gradeRank}${e.gradeSize ? '/' + e.gradeSize : ''}` : '—'];
            })} />
          </Card>

          {(grade.length > 0 || cls.length > 0) && (
            <div className="grid2">
              {grade.length > 0 && (
                <Card title={<>年级名次 <span className="muted small">越靠上越好</span></>}>
                  <LineChart title="年级名次" points={toPts(grade)} invert format={(y) => `${Math.round(y)}`} reference={gs.mean != null && grade.length > 1 ? { y: gs.mean, label: `平均 ${Math.round(gs.mean)}` } : undefined} height={190} onPick={pick} />
                  <TableView head={['考试', '年级名次']} rows={grade.map((p) => [p.label, p.raw || p.y])} />
                </Card>
              )}
              {cls.length > 0 && (
                <Card title={<>班级名次 <span className="muted small">越靠上越好</span></>}>
                  <LineChart title="班级名次" points={toPts(cls)} invert format={(y) => `${Math.round(y)}`} reference={cs.mean != null && cls.length > 1 ? { y: cs.mean, label: `平均 ${Math.round(cs.mean)}` } : undefined} height={190} onPick={pick} />
                  <TableView head={['考试', '班级名次']} rows={cls.map((p) => [p.label, p.raw || p.y])} />
                </Card>
              )}
            </div>
          )}

          {swings.length > 0 && (
            <Card title={<>各科最近一次 vs 自己的平均 <span className="muted small">看哪科在涨、哪科在掉</span></>}>
              <HBars
                rows={[...swings].sort((a, b) => a.diff - b.diff).map((s) => ({
                  key: s.subject,
                  label: (
                    <>
                      {s.diff >= 0 ? '▲' : '▼'} {s.subject}
                    </>
                  ),
                  value: Math.abs(s.diff),
                  color: s.diff >= 0 ? VIZ.good : VIZ.critical,
                  detail: `最近 ${pct(s.latest, 1)}，平均 ${pct(s.mean, 1)}（${s.n} 次）`,
                }))}
                format={(v) => `${(v * 100).toFixed(1)}`}
              />
              <p className="muted small">数值是相差的百分点。▲ 高于自己平均，▼ 低于自己平均。</p>
            </Card>
          )}

          <h2>各科得分率</h2>
          <div className="grid3">
            {EXAM_SUBJECTS.map((k) => {
              const ps = subjectSeries(exams, k);
              if (!ps.length) return null;
              const st = seriesStats(ps);
              const raw2 = ASSIGNED.includes(k) ? rawRateSeries(exams, k) : null;
              return (
                <Card
                  key={k}
                  title={
                    <>
                      {k}{' '}
                      <span className="muted small">
                        {st.delta != null ? `比上次 ${pp(st.delta)}` : ''}
                        {st.sd != null ? ` · 波动 ${(st.sd * 100).toFixed(1)}` : ''}
                      </span>
                    </>
                  }
                >
                  {raw2 ? (
                    <>
                      <LineChart title={`${k}赋分和原始分得分率`} points={toPts(ps)} name1="赋分" series2={{ name: '原始', ys: raw2 }} format={(y) => pct(y)} height={180} onPick={pick} />
                      <p className="muted small">两条线一起降：自己知识点滑坡；只有原始分降、赋分没怎么动：多半是这次卷子难。</p>
                      <TableView head={['考试', '分数', '赋分率', '原始得分率']} rows={ps.map((p, i) => [p.label, p.raw || '', pct(p.y, 1), raw2[i] != null ? pct(raw2[i]!, 1) : '—'])} />
                    </>
                  ) : (
                    <>
                      <LineChart title={`${k}得分率`} points={toPts(ps)} format={(y) => pct(y)} reference={st.mean != null && ps.length > 1 ? { y: st.mean, label: `均 ${pct(st.mean)}` } : undefined} height={160} onPick={pick} />
                      <TableView head={['考试', '分数', '得分率']} rows={ps.map((p) => [p.label, p.raw || '', pct(p.y, 1)])} />
                    </>
                  )}
                </Card>
              );
            })}
          </div>

          <Card title="全部考试">
            <div className="tbl-wrap">
              <table className="tbl small">
                <thead>
                  <tr>
                    <th>日期</th>
                    <th>考试</th>
                    {EXAM_SUBJECTS.map((k) => (
                      <th key={k}>{k}</th>
                    ))}
                    <th>总分</th>
                    <th>班 / 级</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {[...exams].reverse().map((e) => {
                    const t = examTotal(e);
                    return (
                      <tr key={e.id}>
                        <td>{e.date}</td>
                        <td>
                          {e.name} <span className="muted">{e.kind}</span>
                        </td>
                        {EXAM_SUBJECTS.map((k) => (
                          <td key={k} className="num">
                            {e.scores[k] ? fmt(counted(e.scores[k]!)) : '—'}
                          </td>
                        ))}
                        <td className="num">{t ? fmt(t.total) : '—'}</td>
                        <td className="num">
                          {e.classRank ?? '—'} / {e.gradeRank ?? '—'}
                        </td>
                        <td>
                          <button className="ghost small" onClick={() => setEditing(e)}>
                            修改
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      )}
    </div>
  );
}
