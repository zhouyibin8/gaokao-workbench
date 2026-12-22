/** 侧栏顶上：今天的日期 + 距离高考的倒计时（每秒更新，只重画这一小块） */
import { useEffect, useState } from 'react';
import { gaokaoTime, useSettings } from '../lib/settings';

const WEEK = '日一二三四五六';
const pad = (n: number) => String(n).padStart(2, '0');

export function countdownParts(target: number, now: number): { d: number; h: number; m: number; s: number } | null {
  const left = Math.floor((target - now) / 1000);
  if (left <= 0) return null;
  return { d: Math.floor(left / 86400), h: Math.floor((left % 86400) / 3600), m: Math.floor((left % 3600) / 60), s: left % 60 };
}

export default function Countdown() {
  const settings = useSettings();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const d = new Date(now);
  const target = gaokaoTime(settings);
  const p = countdownParts(target, now);
  const year = new Date(target).getFullYear();
  return (
    <div className="countdown" aria-live="off">
      <div className="cd-date">
        {d.getFullYear()}年{d.getMonth() + 1}月{d.getDate()}日 星期{WEEK[d.getDay()]}
      </div>
      {p ? (
        <div className="cd-box" role="timer" aria-label={`距离 ${year} 年高考还有 ${p.d} 天 ${p.h} 小时 ${p.m} 分钟`}>
          <div className="cd-title">距离 {year} 高考还有</div>
          <div className="cd-days">
            <b>{p.d}</b> 天
          </div>
          <div className="cd-hms">
            {pad(p.h)} 小时 {pad(p.m)} 分 {pad(p.s)} 秒
          </div>
        </div>
      ) : (
        <div className="cd-box">
          <div className="cd-title">高考加油！</div>
        </div>
      )}
    </div>
  );
}
