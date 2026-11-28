// The contract between the server and the app: HTTP bodies and Realtime events.
//
// THIS FILE EXISTS TWICE, byte for byte:
//   server/src/protocol.ts
//   app/src/types/protocol.ts
// Change both together. It has no imports on purpose.
//
// Conventions: money is lamports as a number (1 SOL = 1_000_000_000), times are
// milliseconds since the epoch in SERVER time, question numbers `n` start at 1,
// answer choices are option indexes 0-3.

export const LAMPORTS_PER_SOL = 1_000_000_000;

// ---------- Game ----------

export type GameStatus = 'scheduled' | 'live' | 'finished' | 'cancelled';

export interface GameSummary {
  id: string;
  status: GameStatus;
  startsAt: number;
  entryLamports: number;
  potLamports: number;
  playersCount: number;
  totalQuestions: number;
  secondsPerQuestion: number;
}

// The caller's own place in a game.
export type PlayerStatus = 'in' | 'out' | 'left' | 'winner';
export type OutReason = 'wrong' | 'slow';

export interface MyPlayer {
  status: PlayerStatus;
  wallet: string;
  // Set when status is 'out'.
  outQuestion: number | null;
  outReason: OutReason | null;
}

// ---------- Realtime ----------
//
// Supabase Realtime broadcast on channel `game:<gameId>`. The broadcast event name is
// the `type` below and the broadcast payload is the matching object.

export interface LobbyEvent {
  type: 'lobby';
  playersCount: number;
  potLamports: number;
  // Present when this event was caused by one player joining.
  joined: { handle: string; at: number } | null;
}

// Sent at startsAt. The app shows "Get ready" and counts down to firstQuestionAt.
export interface StartingEvent {
  type: 'starting';
  firstQuestionAt: number;
  introAudioUrl: string | null;
  playersCount: number;
  potLamports: number;
}

export interface QuestionEvent {
  type: 'question';
  n: number;
  total: number;
  text: string;
  options: [string, string, string, string];
  audioUrl: string | null;
  askedAt: number;
  // Answers are accepted until this moment.
  deadline: number;
  playersLeft: number;
  potLamports: number;
}

export interface RevealEvent {
  type: 'reveal';
  n: number;
  total: number;
  correct: number;
  // One or two sentences on why, shown to players who went out.
  explanation: string;
  topic: string;
  audioUrl: string | null;
  wentOut: number;
  playersLeft: number;
  // When the next question is asked, or null after the last one / when nobody is left.
  nextAt: number | null;
}

export interface FinishedEvent {
  type: 'finished';
  playersCount: number;
  potLamports: number;
  winnersCount: number;
  // What each winner received. 0 when there are no winners.
  payoutLamports: number;
  // True when nobody made it and every entry goes back.
  refunded: boolean;
  // True when `refunded` and the players have to take the entry back themselves:
  // POST /tx/refund, sign, send. False when the server already sent it.
  claimRefund: boolean;
  // Payout (or refund) transaction, null if it could not be sent.
  signature: string | null;
  // The first winners for the list; winnersCount may be larger.
  winners: { userId: string; handle: string }[];
  audioUrl: string | null;
  nextGameAt: number | null;
}

export type GameEvent = LobbyEvent | StartingEvent | QuestionEvent | RevealEvent | FinishedEvent;
export type GameEventType = GameEvent['type'];

export function gameChannel(gameId: string): string {
  return `game:${gameId}`;
}

// ---------- HTTP ----------
//
// Every request except GET /time carries `Authorization: Bearer <supabase access token>`.
// Errors are `{ error: ApiErrorCode, message: string }` with a 4xx or 5xx status.

export type ApiErrorCode =
  | 'unauthorized'
  | 'bad_request'
  | 'not_found'
  | 'game_started' // join or leave after the start
  | 'already_joined'
  | 'not_joined'
  | 'not_enough_sol'
  | 'tx_failed' // the transaction is missing, failed or does not pay this game
  | 'too_late' // answer after the deadline
  | 'already_answered'
  | 'out' // answer from a player who is no longer in
  | 'internal';

export interface ApiError {
  error: ApiErrorCode;
  message: string;
}

// GET /time
export interface TimeResponse {
  now: number;
}

// GET /games/current - the game that is running, or the next scheduled one.
export interface CurrentGameResponse {
  game: GameSummary | null;
  me: MyPlayer | null;
  // The latest event of a live game, so an app that opens late can catch up.
  // A question here never contains the answer.
  lastEvent: GameEvent | null;
  // The picks the caller already made in this game, by question number.
  myAnswers: Record<number, number>;
  // When no game is scheduled yet but the next start is known.
  nextGameAt: number | null;
}

// POST /tx/join - build the entry transaction for the player to sign.
export interface JoinTxRequest {
  gameId: string;
  wallet: string;
}
export interface JoinTxResponse {
  // Unsigned transaction, base64. Fee payer is the player's wallet.
  transaction: string;
}

// POST /tx/join/confirm - the app sent the transaction; the server checks it on chain.
export interface JoinConfirmRequest {
  gameId: string;
  wallet: string;
  signature: string;
}
export interface JoinConfirmResponse {
  game: GameSummary;
  me: MyPlayer;
}

// POST /tx/leave - give the entry back before the start.
export interface LeaveRequest {
  gameId: string;
}
export type LeaveResponse =
  // The server returned the entry itself.
  | { kind: 'done'; signature: string; game: GameSummary }
  // The player has to sign this (base64) and then call /tx/leave/confirm.
  | { kind: 'sign'; transaction: string };

// POST /tx/leave/confirm
export interface LeaveConfirmRequest {
  gameId: string;
  signature: string;
}
export interface LeaveConfirmResponse {
  game: GameSummary;
}

// POST /tx/refund - only for a game whose `finished.claimRefund` is true. The player
// signs and sends the returned transaction; there is nothing to confirm afterwards.
// `not_joined` means this wallet has nothing left to take back.
export interface RefundTxRequest {
  gameId: string;
}
export interface RefundTxResponse {
  // Unsigned transaction, base64. Fee payer is the player's wallet.
  transaction: string;
}

// GET /refunds - entries the caller can still take back from finished games (games whose
// `claimRefund` was true and whose entry is still in the vault). Each one is collected
// with POST /tx/refund. Empty when there is nothing to collect.
export interface RefundsResponse {
  refunds: { gameId: string; entryLamports: number }[];
}

// POST /push/token - register this device for notifications (call again whenever the
// token changes). POST /push/token/remove - stop notifying this device.
export interface PushTokenRequest {
  // The device's FCM registration token.
  token: string;
}
export interface PushTokenResponse {
  ok: true;
}

// POST /answer
export interface AnswerRequest {
  gameId: string;
  n: number;
  choice: number;
}
export interface AnswerResponse {
  ok: true;
}

// GET /games/:id/result - available once the game is finished.
export interface GameResultResponse {
  game: GameSummary;
  finished: FinishedEvent;
  me: (MyPlayer & { wonLamports: number; correctCount: number }) | null;
  // Share of players the caller outlasted, 0-100. Null if the caller did not play.
  outlastedPercent: number | null;
}

// GET /leaderboard?period=week|all
export type LeaderboardPeriod = 'week' | 'all';
export interface LeaderboardRow {
  rank: number;
  userId: string;
  handle: string;
  wins: number;
  wonLamports: number;
}
export interface LeaderboardResponse {
  rows: LeaderboardRow[];
  // The caller's own row, also when it is outside `rows`. Null if they never won.
  me: LeaderboardRow | null;
}

// GET /me
export interface MeResponse {
  userId: string;
  handle: string;
  isGuest: boolean;
  wallet: string | null;
  games: number;
  wins: number;
  wonLamports: number;
  // Most questions survived in one game, and that game's total.
  bestRun: { n: number; total: number } | null;
}
