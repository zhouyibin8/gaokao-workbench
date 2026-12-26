import { mistakeReminder, showMistakeReminder, MISTAKE_REMINDER_IGNORED } from '../lib/reviewPreferences';
import { skipReflection } from '../lib/reflection';
import { mistakeTitle } from '../lib/kb';
import { getNoteVariants, isNewVariant } from '../lib/noteVariants';
/**
 * 首页 · 今日：看板。
 * - 倒计时：高考 + 自己加的（月考、期末…），存在 kv `countdowns`，跟着同步和备份走。
 * - 今天的提醒：复习、单词、Notes、复盘、变式、快拍、核心句、周日晚上备份。都不是强制的，「忽略」今天就不再提醒（只在这台设备记）。
 * - 看板数字：连续学习、本周复习和正确率、本周新增、已掌握、本周最常见错因。
 */
import { parentVariants } from '../lib/variantTodo';
import { liveNotes } from '../lib/kb';
import { db } from '../lib/db';
import { LAST_BACKUP_KEY } from '../lib/backup';
import { alive, useLive } from '../lib/mistakes';
import { inDailyReview, useSettings } from '../lib/settings';
import { DAY, dayStart, dueQueue } from '../lib/srs';
import { causeClusters } from '../lib/stats';
import { gaokaoTime } from '../lib/settings';
import { useState } from 'react';
import { MISTAKE_SUBJECTS } from '../lib/types';
import type { Mistake } from '../lib/types';

function ymdLocal(t: number) {
  const d = new Date(t);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

/** 自己加的倒计时 */
export interface CountdownItem {
  id: string;
  name: string;
  /** yyyy-mm-dd */
  date: string;
}
export const COUNTDOWN_KEY = 'countdowns';

/** 还有几天（按日历天算，今天 = 0） */
export function daysUntil(target: number, now: number): number {
  return Math.round((dayStart(target) - dayStart(now)) / DAY);
}

/** 连续学习天数：今天（或到昨天为止）往前，每天至少复习过一次或录过一道题 */
export function studyStreak(ms: Mistake[], now: number): number {
  const days = new Set<string>();
  for (const m of ms) {
    days.add(ymdLocal(m.createdAt));
    for (const r of m.reviews) days.add(ymdLocal(r.at));
  }
  let t = days.has(ymdLocal(now)) ? now : now - DAY;
  let n = 0;
  while (days.has(ymdLocal(t))) {
    n++;
    t -= DAY;
  }
  return n;
}

const DISMISS_KEY = 'homeDismiss';
function useDismiss(): [(k: string) => boolean, (k: string) => void] {
  const today = ymdLocal(Date.now());
  const [map, setMap] = useState<Record<string, string>>(() => {
    try {
      return JSON.parse(localStorage.getItem(DISMISS_KEY) || '{}');
    } catch {
      return {};
    }
  });
  return [
    (k) => map[k] === today,
    (k) => {
      const next = Object.fromEntries(Object.entries({ ...map, [k]: today }).filter(([, d]) => d === today));
      localStorage.setItem(DISMISS_KEY, JSON.stringify(next));
      setMap(next);
    },
  ];
}

function Countdowns({ items, gaokao, now }: { items: CountdownItem[]; gaokao: number; now: number }) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const [date, setDate] = useState('');
  const save = (xs: CountdownItem[]) => db.kv.put({ key: COUNTDOWN_KEY, value: xs });
  const shown = items
    .map((c) => ({ ...c, left: daysUntil(new Date(`${c.date}T00:00:00`).getTime(), now) }))
    .filter((c) => c.left >= 0)
    .sort((a, b) => a.left - b.left);
  // 和侧栏的高考倒计时一致（按满 24 小时算）
  const gk = Math.floor((gaokao - now) / DAY);
  return (
    <div className="cd-row">
      <div className="cd-tile main">
        <span className="small">距离 {new Date(gaokao).getFullYear()} 高考</span>
        <b>{Math.max(0, gk)}</b>
        <span className="small">天</span>
      </div>
      {shown.map((c) => (
        <div key={c.id} className={`cd-tile ${c.left <= 7 ? 'soon' : ''}`}>
          <span className="small">{c.name}</span>
          <b>{c.left === 0 ? '今天' : c.left}</b>
          <span className="small">{c.left === 0 ? '加油！' : `天 · ${c.date.slice(5).replace('-', '/')}`}</span>
          <button className="ghost cd-x" aria-label={`删掉倒计时「${c.name}」`} onClick={() => confirm(`删掉「${c.name}」的倒计时？`) && save(items.filter((x) => x.id !== c.id))}>
            ×
          </button>
        </div>
      ))}
      {adding ? (
        <div className="cd-tile cd-add">
          <input placeholder="考试名，比如 期末考" value={name} onChange={(e) => setName(e.target.value)} aria-label="倒计时名称" />
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} aria-label="倒计时日期" />
          <div className="row">
            <button
              className="primary"
              disabled={!name.trim() || !date}
              onClick={async () => {
                await save([...items, { id: `cd${Date.now().toString(36)}`, name: name.trim(), date }]);
                setName('');
                setDate('');
                setAdding(false);
              }}
            >
              加上
            </button>
            <button className="ghost" onClick={() => setAdding(false)}>
              取消
            </button>
          </div>
        </div>
      ) : (
        <button className="cd-tile cd-new" onClick={() => setAdding(true)}>
          ＋ 加倒计时
        </button>
      )}
    </div>
  );
}

interface Reminder {
  key: string;
  text: React.ReactNode;
  action: string;
  go: string;
  tone?: 'warn';
  ignore?: string;
  skipId?: string;
}

export default function HomePage({ go }: { go: (r: string) => void }) {
  const s = useSettings();
  const all = useLive(() => db.mistakes.filter(alive).toArray(), []);
  // 只数数，不引 dict.ts（它会把 AI 调用代码带进首屏包）
  const vocab = useLive(async () => ({ total: await db.vocab.count(), due: await db.vocab.where('srs.nextReviewAt').belowOrEqual(Date.now()).count() }), []);
  const inboxCount = useLive(() => db.inbox.count(), []);
  // 家长后台发来、还没做的变式题
  const varTodo = useLive(async () => parentVariants(await db.mistakes.toArray()).filter(x => isNewVariant(x.v)).length + (await getNoteVariants()).filter(isNewVariant).length, []);
  // Note 复习：加入复习的篇数、今天到期的篇数
  const noteRev = useLive(async () => {
    // 错题在回收站里的 Note 不算
    const xs = liveNotes(await db.notes.toArray(), await db.mistakes.toArray()).filter((n) => n.review);
    return { total: xs.length, due: xs.filter((n) => n.review!.nextReviewAt <= Date.now()).length };
  }, []);
  const lastBackup = useLive(() => db.kv.get(LAST_BACKUP_KEY).then((r) => (r?.value as number) || 0), []);
  const cds = useLive(() => db.kv.get(COUNTDOWN_KEY).then((r) => (r?.value as CountdownItem[]) || []), []);
  const [dismissed, dismiss] = useDismiss();
  if (!all || !s || !vocab) return <p className="muted">加载中…</p>;
  const now = Date.now();
  const { queue, overflow } = dueQueue(all.filter((m) => inDailyReview(m, s)), now, s.dailyReviewCap);
  const words = { queue: Math.min(vocab.due, s.dailyVocabCap), overflow: Math.max(0, vocab.due - s.dailyVocabCap) };
  const pending = all.filter(m => m.status === '待复盘' && !m.microOf && !m.tbCloze).sort((a, b) => a.createdAt - b.createdAt);
  const weekStart = dayStart(now, -((new Date(now).getDay() + 6) % 7));
  const weekNew = all.filter((m) => m.createdAt >= weekStart).length;
  const weekReviews = all.flatMap((m) => m.reviews.filter((r) => r.at >= weekStart));
  const weekRight = weekReviews.filter((r) => r.correct).length;
  const mastered = all.filter((m) => m.status === '已掌握').length;
  const streak = studyStreak(all, now);
  const topCause = causeClusters(all, now, 7, 1)
    .flatMap((g) => g.items.map((c) => ({ ...c, subject: g.subject })))
    .sort((a, b) => b.n - a.n)[0];
  const inboxN = inboxCount || 0;
  const d = new Date(now);
  // 备份：只在周日晚上提醒一次（这几天备份过就不提醒）
  const backupTime = all.length > 0 && d.getDay() === 0 && d.getHours() >= 18 && now - (lastBackup || 0) > 3 * DAY;
  const bySubject = (xs: typeof all) => MISTAKE_SUBJECTS.map((sub) => [sub, xs.filter((m) => m.subject === sub).length] as const).filter(([, n]) => n);
  const subj = (xs: typeof all) => bySubject(xs).map(([sub, n]) => `${sub} ${n}`).join(' · ');

  const reminders: Reminder[] = [];
  if (queue.length && showMistakeReminder(mistakeReminder(), now) && localStorage.getItem(MISTAKE_REMINDER_IGNORED) !== String(dayStart(now)))
    reminders.push({
      key: 'review',
      text: (
        <>
          今天有 <b>{queue.length}</b> 道错题该复习了<span className="muted small">（{subj(queue)}{overflow > 0 ? `；另有 ${overflow} 道顺延` : ''}）</span>
        </>
      ),
      action: '开始复习',
      go: 'review',
      ignore: '今天先不复习',
    });
  if (words.queue)
    reminders.push({
      key: 'vocab',
      text: (
        <>
          今天要复习 <b>{words.queue}</b> 个单词{words.overflow > 0 && <span className="muted small">（另有 {words.overflow} 个顺延）</span>}
        </>
      ),
      action: '复习单词',
      go: 'vocab-review',
    });
  if (noteRev?.due)
    reminders.push({
      key: 'notes',
      text: (
        <span>
          今天要复习 <b>{noteRev.due}</b> 篇 Note
        </span>
      ),
      action: '复习 Notes',
      go: 'note-review',
    });
  if (pending.length)
    reminders.push({
      key: 'reflect',
      text: (
        <>
          有 <b>{pending.length}</b> 道错题还没复盘，有空的时候做一下就好<span className="muted small">（{subj(pending)}）</span><br /><span className="small muted">下一道：{mistakeTitle(pending[0])}</span>
        </>
      ),
      action: '去复盘',
      go: `m/${pending[0].id}`,
      skipId: pending[0].id,
    });
  if (varTodo)
    reminders.push({
      key: 'variants',
      text: (
        <>
          家长发来的变式题还有 <b>{varTodo}</b> 道没做
        </>
      ),
      action: '去做',
      go: 'variants',
    });
  if (inboxN)
    reminders.push({
      key: 'inbox',
      text: (
        <>
          快拍收件箱里有 <b>{inboxN}</b> 张还没整理
        </>
      ),
      action: '去整理',
      go: 'inbox',
    });
  if (backupTime)
    reminders.push({
      key: 'backup',
      text: <>周日晚上了，导出一份备份吧（数据只存在这台 iPad 上）</>,
      action: '去备份',
      go: 'data',
      tone: 'warn',
    });
  const shown = reminders.filter((r) => !dismissed(r.key));

  return (
    <div className="page home">
      <div className="row wrap" style={{ justifyContent: 'space-between' }}>
        <h1>今日</h1>
        <button onClick={() => go('images')}>图片管理</button>
      </div>
      {!s.apiKey && (
        <p className="warnbox">
          还没有填 API Key：AI 识别和诊断用不了。<button className="ghost" onClick={() => go('settings')}>去设置</button>
        </p>
      )}
      <Countdowns items={cds || []} gaokao={gaokaoTime(s)} now={now} />

      <h2 className="home-h">今天的提醒</h2>
      {shown.length ? (
        <ul className="reminders">
          {shown.map((r) => (
            <li key={r.key} className={r.tone === 'warn' ? 'warn' : ''}>
              <span className="rem-text">{r.text}</span>
              <span className="row">
                <button className="primary" onClick={() => go(r.go)}>
                  {r.action}
                </button>
                {r.skipId && <button onClick={() => void skipReflection(r.skipId!)}>跳过这题复盘</button>}
                <button className="ghost" onClick={() => {
                  if (r.key === 'review') localStorage.setItem(MISTAKE_REMINDER_IGNORED, String(dayStart(now)));
                  dismiss(r.key);
                }} title="今天不再提醒这一条">
                  {r.ignore || '忽略'}
                </button>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="muted">{reminders.length ? '今天的提醒都处理过了。' : '今天没有要做的事，录题或者自己翻翻 Notes 吧。'}</p>
      )}

      <h2 className="home-h">看板</h2>
      <div className="kpis">
        <div className="kpi">
          <span className="muted small">连续学习</span>
          <b>{streak}</b>
          <span className="small">天</span>
        </div>
        <div className="kpi">
          <span className="muted small">本周复习</span>
          <b>{weekReviews.length}</b>
          <span className="small">次{weekReviews.length ? ` · 对 ${Math.round((weekRight / weekReviews.length) * 100)}%` : ''}</span>
        </div>
        <div className="kpi">
          <span className="muted small">本周新增</span>
          <b>{weekNew}</b>
          <span className="small">道错题</span>
        </div>
        <div className="kpi">
          <span className="muted small">已掌握</span>
          <b>{mastered}</b>
          <span className="small">/ {all.length} 道</span>
        </div>
        <button
          className="kpi kpi-btn"
          disabled={!topCause}
          onClick={() => {
            if (!topCause) return;
            sessionStorage.setItem('listFilter', JSON.stringify({ subject: topCause.subject, cause: topCause.code }));
            go('list');
          }}
        >
          <span className="muted small">本周最常见错因</span>
          {topCause ? (
            <>
              <b className="kpi-text">{topCause.name}</b>
              <span className="small">
                {topCause.subject} · {topCause.n} 道 →
              </span>
            </>
          ) : (
            <span className="small">这周还没有</span>
          )}
        </button>
      </div>

      <div className="row wrap home-actions">
        <button className="primary" onClick={() => go('add')}>
          ＋ 录题
        </button>
        <button onClick={() => go('inbox')}>📥 快拍{inboxN ? ` · ${inboxN} 张待整理` : ''}</button>
        {varTodo ? <button onClick={() => go('variants')}>📝 变式待做 · {varTodo} 道</button> : null}
        <button onClick={() => go('review')} disabled={!queue.length}>
          🔁 复习错题{queue.length ? `（${queue.length}）` : ''}
        </button>
        {vocab.total > 0 && <button onClick={() => go('vocab')}>🔤 单词本 · {vocab.total}</button>}
        <button onClick={() => go('board')}>📈 看板 · 周报</button>
      </div>
    </div>
  );
}
