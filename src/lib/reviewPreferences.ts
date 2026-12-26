import { inDailyReview, type Settings } from './settings';
import { dayStart } from './srs';
import type { Mistake } from './types';

export const MISTAKE_REMINDER_MODES = ['周末', '每天', '关闭'] as const;
export type MistakeReminder = typeof MISTAKE_REMINDER_MODES[number];
export const MISTAKE_REMINDER_KEY = 'mistake-review:reminder';
export const MISTAKE_REMINDER_IGNORED = 'variant-review:ignored-day';

export function mistakeReminder(): MistakeReminder {
  const value = localStorage.getItem(MISTAKE_REMINDER_KEY);
  return value === '每天' || value === '关闭' ? value : '周末';
}

export function showMistakeReminder(mode: MistakeReminder, now: number) {
  const day = new Date(now).getDay();
  return mode === '每天' || (mode === '周末' && (day === 0 || day === 6));
}

export function mistakeDue(m: Mistake, settings: Pick<Settings, 'fullLoop'>, now: number) {
  return inDailyReview(m, settings) && m.status !== '待复盘' &&
    m.srs.nextReviewAt > 0 && m.srs.nextReviewAt < dayStart(now, 1);
}
