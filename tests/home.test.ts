import { describe, expect, it } from 'vitest';
import 'fake-indexeddb/auto';
import { daysUntil, studyStreak } from '../src/pages/HomePage';
import type { Mistake } from '../src/lib/types';

const T = new Date('2026-12-23T21:30:00').getTime();
const DAY = 86400000;
const m = (createdAt: number, reviews: number[] = []) => ({ createdAt, reviews: reviews.map((at) => ({ at, correct: true, kind: '原题' })) }) as unknown as Mistake;

describe('今日看板', () => {
  it('倒计时按日历天算：今天 0、明天 1，不受几点影响', () => {
    expect(daysUntil(new Date('2026-12-23T00:00:00').getTime(), T)).toBe(0);
    expect(daysUntil(new Date('2026-12-24T00:00:00').getTime(), T)).toBe(1);
    expect(daysUntil(new Date('2027-01-15T00:00:00').getTime(), T)).toBe(23);
    expect(daysUntil(new Date('2026-12-20T00:00:00').getTime(), T)).toBe(-3);
  });
  it('连续学习：今天还没学也从昨天往前数；断了就停', () => {
    expect(studyStreak([], T)).toBe(0);
    expect(studyStreak([m(T - 1 * DAY, [T - 2 * DAY]), m(T - 3 * DAY)], T)).toBe(3);
    expect(studyStreak([m(T, [T - DAY]), m(T - 3 * DAY)], T)).toBe(2);
  });
});
