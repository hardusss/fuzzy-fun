// What the host says. Copied from docs/COPY.md, "Host voice lines" - keep them in sync.

import { LAMPORTS_PER_SOL } from '../protocol';

const WORDS = [
  'Zero', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
  'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen',
  'Nineteen', 'Twenty',
];

function word(n: number): string {
  return WORDS[n] ?? String(n);
}

function plural(n: number, one: string): string {
  return n === 1 ? one : `${one}s`;
}

// "0.45", "1.5", "12" - at most three decimals, no trailing zeros.
export function formatSol(lamports: number): string {
  const s = (lamports / LAMPORTS_PER_SOL).toFixed(3);
  return s.replace(/\.?0+$/, '');
}

export const hostLines = {
  // COPY: "Welcome to fuzzy dot fun. Ten questions, five seconds each. One wrong answer and
  // you are out. Let's play." - with the numbers of this game.
  intro(total: number, seconds: number): string {
    return (
      `Welcome to fuzzy dot fun. ${word(total)} ${plural(total, 'question')}, ` +
      `${word(seconds).toLowerCase()} ${plural(seconds, 'second')} each. ` +
      `One wrong answer and you are out. Let's play.`
    );
  },
  // The options are not read out.
  question(n: number, text: string): string {
    return `Question ${n}. ${text}`;
  },
  reveal(answer: string): string {
    return `The answer is ${answer.replace(/[.\s]+$/, '')}.`;
  },
  // COPY: "That's the game. {winners} winners split {pot} SOL. Paying out now."
  winners(winners: number, potLamports: number): string {
    const pot = formatSol(potLamports);
    if (winners === 1) return `That's the game. One winner takes ${pot} SOL. Paying out now.`;
    return `That's the game. ${winners} winners split ${pot} SOL. Paying out now.`;
  },
  noWinners(): string {
    return 'Nobody made it. Everyone gets their entry back.';
  },
};
