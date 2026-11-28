import { describe, expect, test } from 'bun:test';
import { chunk, computePayout, computeReveal, decideEnding, judgeAnswer, outlastedPercent } from './rules';

describe('computeReveal', () => {
  test('wrong answers go out as wrong, missing answers as slow, right answers stay', () => {
    const answers = new Map([
      ['a', 2],
      ['b', 0],
    ]);
    const r = computeReveal(['a', 'b', 'c'], answers, 2);
    expect(r.survivors).toEqual(['a']);
    expect(r.out).toEqual([
      { userId: 'b', reason: 'wrong' },
      { userId: 'c', reason: 'slow' },
    ]);
  });

  test('answers from players who are no longer in are ignored', () => {
    const r = computeReveal(['a'], new Map([['a', 1], ['ghost', 1]]), 1);
    expect(r.survivors).toEqual(['a']);
    expect(r.out).toEqual([]);
  });

  test('everyone can go out on the same question', () => {
    const r = computeReveal(['a', 'b'], new Map([['a', 0]]), 3);
    expect(r.survivors).toEqual([]);
    expect(r.out.map((o) => o.reason)).toEqual(['wrong', 'slow']);
  });

  test('choice 0 is a real answer, not a missing one', () => {
    const r = computeReveal(['a'], new Map([['a', 0]]), 0);
    expect(r.survivors).toEqual(['a']);
  });
});

describe('computePayout', () => {
  test('10% to the treasury, the rest split equally', () => {
    expect(computePayout(1_000_000_000, 2)).toEqual({ perWinner: 450_000_000, treasury: 100_000_000 });
  });

  test('the remainder of the split goes to the treasury', () => {
    // pot 100: fee 10, rest 90, three winners of 30. pot 101: fee 10, rest 91 -> 30 each, 1 left over.
    expect(computePayout(100, 3)).toEqual({ perWinner: 30, treasury: 10 });
    expect(computePayout(101, 3)).toEqual({ perWinner: 30, treasury: 11 });
  });

  test('every lamport is accounted for', () => {
    for (const pot of [1, 9, 10, 999, 50_000_000, 123_456_789, 7_000_000_001]) {
      for (const winners of [1, 2, 3, 7, 13, 250]) {
        const p = computePayout(pot, winners);
        expect(p.perWinner * winners + p.treasury).toBe(pot);
        expect(p.treasury).toBeGreaterThanOrEqual(Math.floor(pot / 10));
        expect(p.treasury - Math.floor(pot / 10)).toBeLessThan(winners);
      }
    }
  });

  test('a single winner takes 90%', () => {
    expect(computePayout(50_000_000, 1)).toEqual({ perWinner: 45_000_000, treasury: 5_000_000 });
  });

  test('no winners pays nothing', () => {
    expect(computePayout(1000, 0)).toEqual({ perWinner: 0, treasury: 0 });
  });

  test('rejects nonsense', () => {
    expect(() => computePayout(-1, 1)).toThrow();
    expect(() => computePayout(1.5, 1)).toThrow();
    expect(() => computePayout(10, -1)).toThrow();
  });
});

describe('decideEnding', () => {
  test('nobody left means refund', () => {
    expect(decideEnding([], 300)).toEqual({ kind: 'refund' });
  });
  test('nobody standing: whoever lasted longest takes the pot', () => {
    const fallen = [
      { userId: 'a', outQuestion: 7 },
      { userId: 'b', outQuestion: 4 },
    ];
    expect(decideEnding([], 200, fallen)).toEqual({ kind: 'settle', winners: ['a'], payout: computePayout(200, 1) });
  });
  test('several went out together on the latest question: they split it', () => {
    const fallen = [
      { userId: 'a', outQuestion: 5 },
      { userId: 'b', outQuestion: 2 },
      { userId: 'c', outQuestion: 5 },
    ];
    expect(decideEnding([], 300, fallen)).toEqual({ kind: 'settle', winners: ['a', 'c'], payout: computePayout(300, 2) });
  });
  test('everyone went out on the same question: nobody outlasted anybody, refund', () => {
    expect(decideEnding([], 200, [{ userId: 'a', outQuestion: 3 }, { userId: 'b', outQuestion: 3 }])).toEqual({ kind: 'refund' });
    expect(decideEnding([], 100, [{ userId: 'a', outQuestion: 6 }])).toEqual({ kind: 'refund' });
  });
  test('players still standing beat everyone who fell', () => {
    const ending = decideEnding(['b'], 200, [{ userId: 'a', outQuestion: 9 }]);
    expect(ending).toMatchObject({ kind: 'settle', winners: ['b'] });
  });

  test('survivors are the winners', () => {
    expect(decideEnding(['a', 'b'], 200)).toEqual({
      kind: 'settle',
      winners: ['a', 'b'],
      payout: { perWinner: 90, treasury: 20 },
    });
  });
});

describe('judgeAnswer', () => {
  const base = {
    playerStatus: 'in' as const,
    current: { n: 2, deadline: 1000 },
    lastAsked: 2,
    total: 10,
    n: 2,
    choice: 1,
    now: 900,
    graceMs: 400,
    alreadyAnswered: false,
  };

  test('accepts an answer in time', () => {
    expect(judgeAnswer(base)).toBe('ok');
  });
  test('accepts inside the grace window and rejects after it', () => {
    expect(judgeAnswer({ ...base, now: 1400 })).toBe('ok');
    expect(judgeAnswer({ ...base, now: 1401 })).toBe('too_late');
  });
  test('one answer per question', () => {
    expect(judgeAnswer({ ...base, alreadyAnswered: true })).toBe('already_answered');
  });
  test('an earlier question is too late, a future one is a bad request', () => {
    expect(judgeAnswer({ ...base, n: 1 })).toBe('too_late');
    expect(judgeAnswer({ ...base, n: 3 })).toBe('bad_request');
  });
  test('between questions is too late', () => {
    expect(judgeAnswer({ ...base, current: null })).toBe('too_late');
  });
  test('players who are out or not in the game are rejected', () => {
    expect(judgeAnswer({ ...base, playerStatus: 'out' })).toBe('out');
    expect(judgeAnswer({ ...base, playerStatus: null })).toBe('not_joined');
    expect(judgeAnswer({ ...base, playerStatus: 'left' })).toBe('not_joined');
  });
  test('choice and n must be valid', () => {
    expect(judgeAnswer({ ...base, choice: 4 })).toBe('bad_request');
    expect(judgeAnswer({ ...base, choice: -1 })).toBe('bad_request');
    expect(judgeAnswer({ ...base, choice: 1.5 })).toBe('bad_request');
    expect(judgeAnswer({ ...base, n: 0 })).toBe('bad_request');
    expect(judgeAnswer({ ...base, n: 11 })).toBe('bad_request');
  });
});

describe('outlastedPercent', () => {
  const out = (q: number) => ({ status: 'out', outQuestion: q });
  const winner = { status: 'winner', outQuestion: null };

  test('a winner outlasts everyone who went out', () => {
    expect(outlastedPercent(winner, [out(1), out(5), out(9)], 10)).toBe(100);
  });
  test('co-winners do not outlast each other', () => {
    expect(outlastedPercent(winner, [winner, out(3)], 10)).toBe(50);
  });
  test('out on 3 beats those out on 1 and 2 only', () => {
    expect(outlastedPercent(out(3), [out(1), out(2), out(3), out(4), winner], 10)).toBe(40);
  });
  test('first out outlasted nobody', () => {
    expect(outlastedPercent(out(1), [out(1), out(2)], 10)).toBe(0);
  });
  test('playing alone', () => {
    expect(outlastedPercent(winner, [], 10)).toBe(100);
    expect(outlastedPercent(out(2), [], 10)).toBe(0);
  });
});

describe('chunk', () => {
  test('splits into batches', () => {
    expect(chunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
    expect(chunk([], 3)).toEqual([]);
  });
});
