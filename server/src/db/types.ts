// Domain rows (camelCase, times in epoch ms) and the storage interfaces the rest of the
// server talks to. `supabase.ts` is the real implementation, `memory.ts` is for tests.

import type {
  FinishedEvent,
  GameEvent,
  GameStatus,
  GameSummary,
  LeaderboardPeriod,
  OutReason,
  PlayerStatus,
} from '../protocol';

export interface Game {
  id: string;
  status: GameStatus;
  startsAt: number;
  entryLamports: number;
  potLamports: number;
  playersCount: number;
  totalQuestions: number;
  secondsPerQuestion: number;
  chainRef: string;
  settleSignature: string | null;
  winnersCount: number;
  payoutLamports: number;
  refunded: boolean;
  finishedEvent: FinishedEvent | null;
  introAudioUrl: string | null;
}

export interface Player {
  gameId: string;
  userId: string;
  wallet: string;
  joinSignature: string;
  // Join signatures this user already used and got refunded for (leave, then join again).
  priorSignatures: string[];
  status: PlayerStatus;
  outQuestion: number | null;
  outReason: OutReason | null;
  joinedAt: number;
}

export interface Question {
  n: number;
  text: string;
  options: [string, string, string, string];
  correct: number;
  topic: string;
  explanation: string;
  audioUrl: string | null;
  revealAudioUrl: string | null;
}

export interface Profile {
  id: string;
  handle: string;
  isGuest: boolean;
  wallet: string | null;
}

export interface Result {
  gameId: string;
  userId: string;
  wonLamports: number;
  correctCount: number;
}

export interface LeaderEntry {
  userId: string;
  handle: string;
  wins: number;
  wonLamports: number;
}

export interface UserStats {
  games: number;
  wins: number;
  wonLamports: number;
  bestRun: { n: number; total: number } | null;
}

// A unique constraint was hit. `what` says which one.
export class DuplicateError extends Error {
  readonly what: 'wallet' | 'signature' | 'other';
  constructor(what: 'wallet' | 'signature' | 'other') {
    super(`duplicate ${what}`);
    this.what = what;
  }
}

export interface Store {
  insertGame(game: Game): Promise<void>;
  updateGame(id: string, patch: Partial<Omit<Game, 'id'>>): Promise<void>;
  getGame(id: string): Promise<Game | null>;
  listGames(statuses: GameStatus[]): Promise<Game[]>;

  insertQuestions(gameId: string, questions: Question[]): Promise<void>;
  getQuestions(gameId: string): Promise<Question[]>;
  setQuestionAudio(
    gameId: string,
    n: number,
    patch: { audioUrl?: string | null; revealAudioUrl?: string | null },
  ): Promise<void>;

  getPlayers(gameId: string): Promise<Player[]>;
  getPlayer(gameId: string, userId: string): Promise<Player | null>;
  // Insert, or overwrite the row of a user who left. Throws DuplicateError.
  upsertPlayer(player: Player): Promise<void>;
  updatePlayers(
    gameId: string,
    userIds: string[],
    patch: Partial<Pick<Player, 'status' | 'outQuestion' | 'outReason'>>,
  ): Promise<void>;
  // The user's latest entries across games (not the ones they left), newest first.
  recentEntries(userId: string, limit: number): Promise<Player[]>;
  // Players that have not left.
  countPlayers(gameId: string): Promise<number>;

  insertAnswer(a: { gameId: string; n: number; userId: string; choice: number; answeredAt: number }): Promise<void>;
  getAnswers(gameId: string, userId: string): Promise<Record<number, number>>;

  insertResults(rows: Result[]): Promise<void>;
  getResult(gameId: string, userId: string): Promise<Result | null>;

  getProfile(userId: string): Promise<Profile | null>;
  // Makes sure the user has a profile row. Normally a database trigger creates it at
  // sign-up; this covers accounts that are older than that trigger.
  ensureProfile(userId: string): Promise<void>;
  getProfiles(userIds: string[]): Promise<Profile[]>;
  setProfileWallet(userId: string, wallet: string): Promise<void>;

  // Devices to notify. A token belongs to one user at a time: saving it again for
  // someone else (another account on the same phone) moves it.
  savePushToken(userId: string, token: string): Promise<void>;
  deletePushToken(token: string): Promise<void>;
  // Tokens of these users, or of everyone when null.
  pushTokens(userIds: string[] | null): Promise<string[]>;

  // Everyone with at least one win in the period, best first.
  leaderboard(period: LeaderboardPeriod): Promise<LeaderEntry[]>;
  userStats(userId: string): Promise<UserStats>;
}

export interface Auth {
  // The user id behind a Supabase access token, or null.
  userIdFromToken(token: string): Promise<string | null>;
}

export interface Broadcaster {
  send(gameId: string, event: GameEvent): Promise<void>;
}

export interface AudioStore {
  // Uploads an mp3 and returns its public URL.
  upload(path: string, bytes: Uint8Array): Promise<string>;
}

export function toSummary(g: Game): GameSummary {
  return {
    id: g.id,
    status: g.status,
    startsAt: g.startsAt,
    entryLamports: g.entryLamports,
    potLamports: g.potLamports,
    playersCount: g.playersCount,
    totalQuestions: g.totalQuestions,
    secondsPerQuestion: g.secondsPerQuestion,
  };
}
