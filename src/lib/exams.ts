/**
 * 考试成绩：总分、得分率、排名的序列和波动统计。纯函数。
 * 不同考试满分不同（周测只考几科），所以趋势图用「得分率」比较，原始分在提示和表格里。
 */
import type { Exam, ExamSubject } from './types';
import { EXAM_SUBJECTS } from './types';

/** 一科算进总分的分：有赋分用赋分 */
export const counted = (s: { score: number; assigned?: number }) => s.assigned ?? s.score;

export function examTotal(e: Exam): { total: number; full: number } | null {
  const xs = EXAM_SUBJECTS.map((k) => e.scores[k]).filter((x): x is NonNullable<typeof x> => !!x);
  const total = e.total ?? (xs.length ? xs.reduce((a, x) => a + counted(x), 0) : NaN);
  const full = e.totalFull ?? (xs.length ? xs.reduce((a, x) => a + x.full, 0) : NaN);
  if (!Number.isFinite(total) || !Number.isFinite(full) || full <= 0) return null;
  return { total, full };
}

export interface Point {
  id: string;
  label: string;
  date: string;
  /** 得分率 0–1，或名次 */
  y: number;
  raw?: string;
}

export const byDate = (a: Exam, b: Exam) => a.date.localeCompare(b.date) || a.createdAt - b.createdAt;

/** 总分得分率序列 */
export function totalSeries(exams: Exam[]): Point[] {
  return [...exams]
    .sort(byDate)
    .flatMap((e) => {
      const t = examTotal(e);
      return t ? [{ id: e.id, label: e.name, date: e.date, y: t.total / t.full, raw: `${fmt(t.total)} / ${fmt(t.full)}` }] : [];
    });
}

/** 单科得分率序列 */
export function subjectSeries(exams: Exam[], subject: ExamSubject): Point[] {
  return [...exams]
    .sort(byDate)
    .flatMap((e) => {
      const s = e.scores[subject];
      return s && s.full > 0 ? [{ id: e.id, label: e.name, date: e.date, y: counted(s) / s.full, raw: `${fmt(counted(s))} / ${fmt(s.full)}${s.assigned != null ? `（原始 ${fmt(s.score)}）` : ''}` }] : [];
    });
}

/**
 * 再选科目（化学、生物）的原始分得分率，和 subjectSeries 一一对应；没填赋分的那次就是 null（两条线重合没意义）。
 * 全都没填赋分返回 null。
 */
export function rawRateSeries(exams: Exam[], subject: ExamSubject): (number | null)[] | null {
  const ys = [...exams]
    .sort(byDate)
    .flatMap((e) => {
      const s = e.scores[subject];
      return s && s.full > 0 ? [s.assigned != null ? s.score / s.full : null] : [];
    });
  return ys.some((v) => v != null) ? ys : null;
}

/** 名次序列（班级 / 年级），名次越小越好 */
export function rankSeries(exams: Exam[], which: 'classRank' | 'gradeRank', subject?: ExamSubject): Point[] {
  return [...exams]
    .sort(byDate)
    .flatMap((e) => {
      const r = subject ? e.scores[subject]?.[which] : e[which];
      const size = which === 'classRank' ? e.classSize : e.gradeSize;
      return r ? [{ id: e.id, label: e.name, date: e.date, y: r, raw: `第 ${r} 名${!subject && size ? ` / ${size}` : ''}` }] : [];
    });
}

export interface SeriesStats {
  n: number;
  latest?: number;
  /** 最近一次比上一次（得分率：百分点；名次：正数 = 进步了几名） */
  delta?: number;
  best?: number;
  mean?: number;
  /** 标准差：波动大小 */
  sd?: number;
}
export function seriesStats(ps: Point[], lowerIsBetter = false): SeriesStats {
  const ys = ps.map((p) => p.y);
  if (!ys.length) return { n: 0 };
  const mean = ys.reduce((a, b) => a + b, 0) / ys.length;
  const sd = ys.length >= 2 ? Math.sqrt(ys.reduce((a, b) => a + (b - mean) ** 2, 0) / (ys.length - 1)) : undefined;
  const latest = ys[ys.length - 1];
  const prev = ys[ys.length - 2];
  return {
    n: ys.length,
    latest,
    delta: prev === undefined ? undefined : lowerIsBetter ? prev - latest : latest - prev,
    best: lowerIsBetter ? Math.min(...ys) : Math.max(...ys),
    mean,
    sd,
  };
}

/** 各科相对自己平均水平的强弱（最近一次得分率 − 平均得分率），用来看哪科在掉 */
export function subjectSwings(exams: Exam[]): { subject: ExamSubject; latest: number; mean: number; diff: number; n: number }[] {
  return EXAM_SUBJECTS.flatMap((subject) => {
    const st = seriesStats(subjectSeries(exams, subject));
    return st.n >= 2 ? [{ subject, latest: st.latest!, mean: st.mean!, diff: st.latest! - st.mean!, n: st.n }] : [];
  });
}

export function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : n.toFixed(1);
}
export const pct = (r: number, d = 0) => `${(r * 100).toFixed(d)}%`;
