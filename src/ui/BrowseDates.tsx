import { useEffect, useState } from 'react';

function day(date = new Date()) {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

export function useBrowseDates(page: string) {
  const key = 'browse-dates:' + page;
  const [today, setToday] = useState(() => localStorage.getItem(key) !== 'all');
  const [start, setStart] = useState(day);
  useEffect(() => {
    const refresh = () => setStart(day());
    const timer = setInterval(refresh, 15000);
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  const next = new Date(start);
  next.setDate(next.getDate() + 1);
  return {
    today, start, end: next.getTime(),
    change(value: boolean) { setToday(value); localStorage.setItem(key, value ? 'today' : 'all'); },
  };
}

export function inBrowseDates(date: number, range: ReturnType<typeof useBrowseDates>) {
  return !range.today || (date >= range.start && date < range.end);
}

export default function BrowseDates({ range }: { range: ReturnType<typeof useBrowseDates> }) {
  return <div className="seg" role="group" aria-label="浏览日期">
    <button type="button" aria-pressed={range.today} className={range.today ? 'on' : ''} onClick={() => range.change(true)}>今天</button>
    <button type="button" aria-pressed={!range.today} className={!range.today ? 'on' : ''} onClick={() => range.change(false)}>全部</button>
  </div>;
}
