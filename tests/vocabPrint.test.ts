import { describe, expect, it } from 'vitest';
import { planVocabPrint, selectPrintWords } from '../src/lib/vocabPrint';
import type { VocabEntry } from '../src/lib/types';

const now = new Date(2026, 11, 25, 0, 5).getTime();
const minute = 60_000;
const day = 1440 * minute;
function word(lemma: string, fields: Partial<VocabEntry> = {}): VocabEntry {
  return { lemma, card: { lemma, senses: [{ zh: '示例' }, { zh: '另一个义项' }] },
    addedAt: now - 60 * day, contexts: [], srs: { step: 2, nextReviewAt: now - 1 }, reviews: [], ...fields } as VocabEntry;
}
const recent = (lemma: string) => word(lemma, { addedAt: now - minute });
const weak = (lemma: string) => word(lemma, { reviews: [{ at: now - day, mode: '看义拼写', correct: true, rating: '慢', sense: 0 }] });

describe('print recommendations', () => {
  it('interleaves one due weak word per three new words and uses the weak sense', () => {
    const weakSense = word('weak-a', { senseSrs: { 0: {step:2,nextReviewAt:now-2}, 1: {step:1,nextReviewAt:now-1} },
      reviews: [{ at: now - day, mode: '看义拼写', correct: false, sense: 1 }] });
    const future = weak('future');
    future.srs.nextReviewAt = now + 1;
    const plan = planVocabPrint([recent('n1'), recent('n2'), recent('n3'), recent('n4'), weakSense, weak('weak-b'), word('no-logs'), future], [{ at: now - day, words: [['weak-a',0],['weak-b',0],['no-logs',0],['future',0]] }], now);
    expect(plan.recommended.map(w => w.lemma)).toEqual(['n1','n2','n3','weak-a','n4','weak-b']);
    expect(plan.recommended[3].printSense).toBe(1);
    expect(plan.all.map(w => w.lemma)).toContain('no-logs');
  });

  it('uses local calendar boundaries and leaves manual reprints available', () => {
    const existing = [recent('new'), weak('yesterday'), weak('today'), word('manual')];
    const plan = planVocabPrint(existing, [
      { at: now - 10 * minute, words: [['yesterday',0],['manual',0]] },
      { at: now - minute, words: [['new',0],['today',0]] },
    ], now);
    expect(plan.recommended.map(w => w.lemma)).toEqual(['yesterday']);
    expect(selectPrintWords(plan, { yesterday: false, today: true, manual: true }).map(w => w.lemma)).toEqual(['today','manual']);
    expect(existing[2].srs.nextReviewAt).toBe(now - 1);
  });

  it('limits weak-only sheets and keeps unreviewed unprinted words eligible', () => {
    const previous = Array.from({ length: 9 }, (_, index) => weak('w' + index));
    expect(planVocabPrint(previous, [{ at: now - day, words: previous.map(w => [w.lemma, 0]) }], now).recommended).toHaveLength(5);
    const old = word('unreviewed', { srs: { step:0, nextReviewAt: now - day } });
    expect(planVocabPrint([old], [], now).recommended[0].printKind).toBe('新词');
    expect(planVocabPrint([old], [{ at: now - day, words: [['unreviewed',0]] }], now).recommended).toHaveLength(0);
  });
  it('carries unconfirmed words across midnight irrespective of enrollment date or review activity', () => {
    const entries = [recent('today'), word('yesterday', { addedAt: now - 10 * minute }), weak('older')];
    const before = planVocabPrint(entries, [], now - 6 * minute);
    expect(before.recommended.map(w => w.lemma)).toEqual(['yesterday', 'older']);
    const today = planVocabPrint(entries, [], now);
    expect(today.recommended.map(w => w.lemma)).toEqual(['today', 'yesterday', 'older']);
    expect([today.pendingToday, today.pendingEarlier]).toEqual([1, 2]);
    const after = planVocabPrint(entries, [{ at: now, words: [['today', 0], ['yesterday', 0]] }], now + minute);
    expect(after.recommended.map(w => w.lemma)).toEqual(['older']);
  });

});
