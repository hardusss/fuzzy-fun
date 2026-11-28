// The rules of the game as pure functions: no I/O, no clock. Tested in rules.test.ts.

import type { OutReason } from '../protocol';

export const TREASURY_BPS = 1000; // 10%

export interface RevealOutcome {
  // Players who go out on this question, with the reason.
  out: { userId: string; reason: OutReason }[];
  // Players still in after this question (they answered correctly).
  survivors: string[];
}

// `inPlayers` are the players still in before the reveal; `answers` maps userId -> choice
// for this question. No answer = slow, wrong answer = wrong.
export function computeReveal(
  inPlayers: readonly string[],
  answers: ReadonlyMap<string, number>,
  correct: number,
): RevealOutcome {
  const out: RevealOutcome['out'] = [];
  const survivors: string[] = [];
  for (const userId of inPlayers) {
    const choice = answers.get(userId);
    if (choice === undefined) out.push({ userId, reason: 'slow' });
    else if (choice !== correct) out.push({ userId, reason: 'wrong' });
    else survivors.push(userId);
  }
  return { out, survivors };
}

export type AnswerVerdict = 'ok' | 'not_joined' | 'out' | 'too_late' | 'already_answered' | 'bad_request';

// Decides whether an answer is accepted. `current` is the open question, if any.
export function judgeAnswer(input: {
  playerStatus: 'in' | 'out' | 'left' | 'winner' | null;
  current: { n: number; deadline: number } | null;
  // The highest question number asked so far (0 before the first).
  lastAsked: number;
  total: number;
  n: number;
  choice: number;
  now: number;
  graceMs: number;
  alreadyAnswered: boolean;
}): AnswerVerdict {
  const { n, choice } = input;
  if (!Number.isInteger(n) || n < 1 || n > input.total) return 'bad_request';
  if (!Number.isInteger(choice) || choice < 0 || choice > 3) return 'bad_request';
  if (input.playerStatus === null || input.playerStatus === 'left') return 'not_joined';
  if (input.playerStatus !== 'in') return 'out';
  if (n > input.lastAsked) return 'bad_request'; // not asked yet
  if (!input.current || input.current.n !== n) return 'too_late';
  if (input.now > input.current.deadline + input.graceMs) return 'too_late';
  if (input.alreadyAnswered) return 'already_answered';
  return 'ok';
}

export interface Payout {
  // What each winner receives.
  perWinner: number;
  // 10% of the pot plus whatever does not divide equally.
  treasury: number;
}

// 10% to the treasury, the rest split equally, remainder to the treasury.
// With no winners nothing is paid out here (the caller refunds instead).
export function computePayout(potLamports: number, winnersCount: number): Payout {
  if (!Number.isSafeInteger(potLamports) || potLamports < 0) throw new Error('bad pot');
  if (!Number.isInteger(winnersCount) || winnersCount < 0) throw new Error('bad winners count');
  if (winnersCount === 0) return { perWinner: 0, treasury: 0 };
  const fee = Math.floor((potLamports * TREASURY_BPS) / 10_000);
  const rest = potLamports - fee;
  const perWinner = Math.floor(rest / winnersCount);
  return { perWinner, treasury: potLamports - perWinner * winnersCount };
}

export type Ending =
  | { kind: 'refund' } // nobody got further than anybody else: every entry goes back
  | { kind: 'settle'; winners: string[]; payout: Payout };

// Who takes the pot.
//   - Players still standing at the end split it.
//   - If nobody is standing, the ones who lasted longest (went out on the latest
//     question) split it: getting further than the others is a win.
//   - If everyone went out on the same question (or there was one player and they went
//     out), nobody outlasted anybody and every entry goes back.
// `fallen` are the players who went out, with the question they went out on.
export function decideEnding(
  survivors: readonly string[],
  potLamports: number,
  fallen: readonly { userId: string; outQuestion: number }[] = [],
): Ending {
  let winners = [...survivors];
  if (winners.length === 0 && fallen.length > 0) {
    const furthest = Math.max(...fallen.map((p) => p.outQuestion));
    const lastOut = fallen.filter((p) => p.outQuestion === furthest);
    if (lastOut.length < fallen.length) winners = lastOut.map((p) => p.userId);
  }
  if (winners.length === 0) return { kind: 'refund' };
  return { kind: 'settle', winners, payout: computePayout(potLamports, winners.length) };
}

// How far a player got: winners rank above everyone, others by the question they went out on.
function reach(p: { status: string; outQuestion: number | null }, total: number): number {
  if (p.status === 'winner') return total + 1;
  return p.outQuestion ?? total + 1; // still 'in' (refunded game cut short): treat as top
}

// Share of the other players the caller outlasted, 0-100.
export function outlastedPercent(
  me: { status: string; outQuestion: number | null },
  others: readonly { status: string; outQuestion: number | null }[],
  total: number,
): number {
  if (others.length === 0) return me.status === 'winner' ? 100 : 0;
  const mine = reach(me, total);
  const beaten = others.filter((o) => reach(o, total) < mine).length;
  return Math.round((beaten / others.length) * 100);
}

// Splits a list into chunks of at most `size`.
export function chunk<T>(items: readonly T[], size: number): T[][] {
  if (size < 1) throw new Error('bad chunk size');
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}
