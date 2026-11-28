// The whole server minus the outside world: engine + routes on in-memory storage and a
// fake chain, with timings shrunk to milliseconds.

import { describe, expect, test } from 'bun:test';
import { createQuestionMaker } from '../agent/questions';
import { silentVoice } from '../agent/voice';
import { NotEnoughSolError, type ChainAdapter, type LeaveOutcome } from '../chain/types';
import { MemoryAuth, MemoryBroadcaster, MemoryStore } from '../db/memory';
import type { Game } from '../db/types';
import type { GameTuning } from '../lib/config';
import type {
  CurrentGameResponse,
  GameResultResponse,
  LeaderboardResponse,
  LeaveResponse,
  MeResponse,
} from '../protocol';
import { createRouter } from '../routes/router';
import { Engine } from './engine';

const ENTRY = 50_000_000;
const ADMIN = 'test-admin-token';
// Real-looking addresses (any valid base58 32-byte key works; these are program ids).
const WALLETS = {
  a: 'Vote111111111111111111111111111111111111111',
  b: 'Stake11111111111111111111111111111111111111',
  c: 'Config1111111111111111111111111111111111111',
  d: 'SysvarRent111111111111111111111111111111111',
};

class FakeChain implements ChainAdapter {
  readonly mode = 'transfer' as const;
  readonly playersClaimRefunds = false;
  validSignatures = new Set<string>();
  poorWallets = new Set<string>();
  settled: { gameId: string; pot: number; wallets: string[] }[] = [];
  refunded: { gameId: string; wallets: string[] }[] = [];
  left: string[] = [];
  failSettle = false;
  failLeave = false;

  async createGame() {
    return 'fake:vault';
  }
  async buildJoinTx(game: Game, wallet: string, userId: string) {
    if (this.poorWallets.has(wallet)) throw new NotEnoughSolError();
    return `tx:${game.id}:${wallet}:${userId}`;
  }
  async verifyJoin(_game: Game, _wallet: string, _userId: string, signature: string) {
    return this.validSignatures.has(signature);
  }
  async leave(_game: Game, wallet: string): Promise<LeaveOutcome> {
    if (this.failLeave) throw new Error('rpc down');
    this.left.push(wallet);
    return { kind: 'done', signature: `leave:${wallet}` };
  }
  async verifyLeave() {
    return false;
  }
  async settle(game: Game, wallets: string[]) {
    if (this.failSettle) throw new Error('rpc down');
    this.settled.push({ gameId: game.id, pot: game.potLamports, wallets });
    return 'settle-sig';
  }
  async canRefund() {
    return false;
  }
  async buildRefundTx(): Promise<string> {
    throw new Error('not used');
  }
  async refundAll(game: Game, wallets: string[]) {
    this.refunded.push({ gameId: game.id, wallets });
    return wallets.length ? 'refund-sig' : null;
  }
}

function setup(tuning: Partial<GameTuning> = {}) {
  const store = new MemoryStore();
  const chain = new FakeChain();
  const broadcaster = new MemoryBroadcaster();
  for (const id of ['a', 'b', 'c', 'd']) {
    store.profiles.set(id, { id, handle: `user_${id}`, isGuest: false, wallet: null });
  }
  const engine = new Engine({
    store,
    chain,
    broadcaster,
    questions: createQuestionMaker(null),
    voice: silentVoice,
    defaultTopic: 'test',
    tuning: {
      minPlayers: 1,
      introMs: 30,
      revealMs: 40,
      answerGraceMs: 20,
      autoScheduleMinutes: null,
      autoEntryLamports: ENTRY,
      totalQuestions: 3,
      secondsPerQuestion: 0.2,
      ...tuning,
    },
  });
  const handle = createRouter({ store, auth: new MemoryAuth(), chain, engine, adminToken: ADMIN });

  async function call<T>(method: string, path: string, user?: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await handle(
      new Request(`http://test${path}`, {
        method,
        headers: {
          ...(user ? { authorization: `Bearer token-${user}` } : {}),
          ...(body ? { 'content-type': 'application/json' } : {}),
          ...headers,
        },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );
    return { status: res.status, body: (await res.json()) as T & { error?: string }, headers: res.headers };
  }

  async function join(user: keyof typeof WALLETS, gameId: string) {
    const sig = `sig-${user}-${Math.random()}`;
    chain.validSignatures.add(sig);
    return call('POST', '/tx/join/confirm', user, { gameId, wallet: WALLETS[user], signature: sig });
  }

  async function until(what: () => boolean, ms = 3000) {
    const end = Date.now() + ms;
    while (!what()) {
      if (Date.now() > end) throw new Error('timed out waiting');
      await new Promise((r) => setTimeout(r, 2));
    }
  }

  // Waits for question n to be open and returns the index of the right answer.
  async function question(gameId: string, n: number): Promise<number> {
    await until(() => broadcaster.of(gameId, 'question').some((q) => q.n === n));
    return store.questions.get(gameId)?.[n - 1]?.correct as number;
  }

  const answer = (user: string, gameId: string, n: number, choice: number) =>
    call('POST', '/answer', user, { gameId, n, choice });

  return { store, chain, broadcaster, engine, call, join, until, question, answer };
}

async function createGame(s: ReturnType<typeof setup>, startsInMs = 150): Promise<string> {
  // The admin route takes whole seconds (min 5); tests need milliseconds.
  const game = await s.engine.createGame({ startsAt: Date.now() + startsInMs, entryLamports: ENTRY });
  return game.id;
}

describe('a full game', () => {
  test('lobby, questions, reveals, payout, result, leaderboard', async () => {
    const s = setup();
    const id = await createGame(s, 250);

    // lobby
    const tx = await s.call<{ transaction: string }>('POST', '/tx/join', 'a', { gameId: id, wallet: WALLETS.a });
    expect(tx.body.transaction).toBe(`tx:${id}:${WALLETS.a}:a`);
    expect((await s.join('a', id)).status).toBe(200);
    expect((await s.join('b', id)).status).toBe(200);
    expect((await s.join('c', id)).status).toBe(200);
    expect(s.store.profiles.get('a')?.wallet).toBe(WALLETS.a);

    const cur = await s.call<CurrentGameResponse>('GET', '/games/current', 'a');
    expect(cur.body.game).toMatchObject({ id, status: 'scheduled', playersCount: 3, potLamports: 3 * ENTRY });
    expect(cur.body.me).toEqual({ status: 'in', wallet: WALLETS.a, outQuestion: null, outReason: null });
    expect(cur.body.lastEvent).toBeNull();
    const lobby = s.broadcaster.of(id, 'lobby');
    expect(lobby.length).toBe(3);
    expect(lobby[2]).toMatchObject({ playersCount: 3, potLamports: 3 * ENTRY, joined: { handle: 'user_c' } });

    // an answer before the start is refused
    expect((await s.answer('a', id, 1, 0)).body.error).toBe('bad_request');

    // question 1: a right, b wrong, c silent
    const c1 = await s.question(id, 1);
    expect((await s.call('POST', '/tx/join', 'd', { gameId: id, wallet: WALLETS.d })).body.error).toBe('game_started');
    expect((await s.call('POST', '/tx/leave', 'a', { gameId: id })).body.error).toBe('game_started');
    expect((await s.call<{ ok: boolean }>('POST', '/answer', 'a', { gameId: id, n: 1, choice: c1 })).body).toEqual({ ok: true });
    expect((await s.answer('a', id, 1, c1)).body.error).toBe('already_answered');
    expect((await s.answer('b', id, 1, (c1 + 1) % 4)).status).toBe(200);
    expect((await s.answer('d', id, 1, c1)).body.error).toBe('not_joined');
    expect((await s.answer('a', id, 2, c1)).body.error).toBe('bad_request');
    expect((await s.answer('a', id, 1, 7)).body.error).toBe('bad_request');
    expect((await s.call('POST', '/answer', undefined, { gameId: id, n: 1, choice: 0 })).status).toBe(401);

    // a late opener catches up, and never sees the answer in the question
    const mid = await s.call<CurrentGameResponse>('GET', '/games/current', 'a');
    expect(mid.body.game?.status).toBe('live');
    expect(mid.body.lastEvent?.type).toBe('question');
    expect(JSON.stringify(mid.body.lastEvent)).not.toContain('correct');
    expect(mid.body.myAnswers).toEqual({ 1: c1 });

    await s.until(() => s.broadcaster.of(id, 'reveal').length === 1);
    const r1 = s.broadcaster.of(id, 'reveal')[0];
    expect(r1).toMatchObject({ n: 1, total: 3, correct: c1, wentOut: 2, playersLeft: 1 });
    expect(r1?.nextAt).toBeGreaterThan(Date.now() - 5);
    expect((await s.answer('a', id, 1, c1)).body.error).toBe('too_late');
    expect((await s.answer('b', id, 1, c1)).body.error).toBe('out');

    // questions 2 and 3: a keeps going
    const c2 = await s.question(id, 2);
    expect((await s.answer('b', id, 2, c2)).body.error).toBe('out');
    expect((await s.answer('a', id, 2, c2)).status).toBe(200);
    const c3 = await s.question(id, 3);
    expect((await s.answer('a', id, 3, c3)).status).toBe(200);

    await s.until(() => s.broadcaster.of(id, 'finished').length === 1);
    expect(s.broadcaster.types(id).filter((t) => t !== 'lobby')).toEqual([
      'starting', 'question', 'reveal', 'question', 'reveal', 'question', 'reveal', 'finished',
    ]);
    expect(s.broadcaster.of(id, 'reveal')[2]?.nextAt).toBeNull();

    // timing: the deadline is askedAt + secondsPerQuestion, the reveal comes after it
    const q1 = s.broadcaster.of(id, 'question')[0];
    expect((q1?.deadline ?? 0) - (q1?.askedAt ?? 0)).toBe(200);
    expect(q1).toMatchObject({ n: 1, total: 3, playersLeft: 3, potLamports: 3 * ENTRY });
    const starting = s.broadcaster.of(id, 'starting')[0];
    expect(q1?.askedAt).toBeGreaterThanOrEqual(starting?.firstQuestionAt ?? Infinity);

    // money: pot 0.15 SOL, 10% off, one winner
    const finished = s.broadcaster.of(id, 'finished')[0];
    expect(finished).toEqual({
      type: 'finished',
      playersCount: 3,
      potLamports: 150_000_000,
      winnersCount: 1,
      payoutLamports: 135_000_000,
      refunded: false,
      claimRefund: false,
      signature: 'settle-sig',
      winners: [{ userId: 'a', handle: 'user_a' }],
      audioUrl: null,
      nextGameAt: null,
    });
    expect(s.chain.settled).toEqual([{ gameId: id, pot: 150_000_000, wallets: [WALLETS.a] }]);
    expect(s.chain.refunded).toEqual([]);

    // database
    const game = await s.store.getGame(id);
    expect(game).toMatchObject({ status: 'finished', settleSignature: 'settle-sig', winnersCount: 1, payoutLamports: 135_000_000, refunded: false });
    expect(game?.finishedEvent).toEqual(finished as NonNullable<typeof finished>);
    const players = Object.fromEntries((await s.store.getPlayers(id)).map((p) => [p.userId, p]));
    expect(players.a).toMatchObject({ status: 'winner', outQuestion: null });
    expect(players.b).toMatchObject({ status: 'out', outQuestion: 1, outReason: 'wrong' });
    expect(players.c).toMatchObject({ status: 'out', outQuestion: 1, outReason: 'slow' });
    expect(s.store.results.sort((x, y) => x.userId.localeCompare(y.userId))).toEqual([
      { gameId: id, userId: 'a', wonLamports: 135_000_000, correctCount: 3 },
      { gameId: id, userId: 'b', wonLamports: 0, correctCount: 0 },
      { gameId: id, userId: 'c', wonLamports: 0, correctCount: 0 },
    ]);
    await s.until(() => s.store.answers.length === 4);

    // afterwards
    const resA = await s.call<GameResultResponse>('GET', `/games/${id}/result`, 'a');
    expect(resA.body.me).toMatchObject({ status: 'winner', wonLamports: 135_000_000, correctCount: 3 });
    expect(resA.body.outlastedPercent).toBe(100);
    expect(resA.body.finished.signature).toBe('settle-sig');
    const resB = await s.call<GameResultResponse>('GET', `/games/${id}/result`, 'b');
    expect(resB.body.me).toMatchObject({ status: 'out', outQuestion: 1, outReason: 'wrong', wonLamports: 0 });
    expect(resB.body.outlastedPercent).toBe(0);
    const resD = await s.call<GameResultResponse>('GET', `/games/${id}/result`, 'd');
    expect(resD.body.me).toBeNull();
    expect(resD.body.outlastedPercent).toBeNull();

    const board = await s.call<LeaderboardResponse>('GET', '/leaderboard?period=week', 'b');
    expect(board.body.rows).toEqual([{ rank: 1, userId: 'a', handle: 'user_a', wins: 1, wonLamports: 135_000_000 }]);
    expect(board.body.me).toBeNull();
    expect((await s.call('GET', '/leaderboard?period=year', 'b')).body.error).toBe('bad_request');

    const me = await s.call<MeResponse>('GET', '/me', 'a');
    expect(me.body).toEqual({
      userId: 'a', handle: 'user_a', isGuest: false, wallet: WALLETS.a,
      games: 1, wins: 1, wonLamports: 135_000_000, bestRun: { n: 3, total: 3 },
    });

    const after = await s.call<CurrentGameResponse>('GET', '/games/current', 'a');
    expect(after.body).toEqual({ game: null, me: null, lastEvent: null, myAnswers: {}, nextGameAt: null });
    expect((await s.answer('a', id, 3, c3)).body.error).toBe('too_late');
  });

  test('several winners split the pot', async () => {
    const s = setup({ totalQuestions: 1 });
    const id = await createGame(s);
    await s.join('a', id);
    await s.join('b', id);
    await s.join('c', id);
    const c = await s.question(id, 1);
    await s.answer('a', id, 1, c);
    await s.answer('b', id, 1, c);
    await s.until(() => s.broadcaster.of(id, 'finished').length === 1);
    expect(s.broadcaster.of(id, 'finished')[0]).toMatchObject({ winnersCount: 2, payoutLamports: 67_500_000, refunded: false });
    expect(s.chain.settled[0]?.wallets.sort()).toEqual([WALLETS.a, WALLETS.b].sort());
  });

  test('nobody left, but one lasted longer: that player takes the pot', async () => {
    const s = setup();
    const id = await createGame(s);
    await s.join('a', id);
    await s.join('b', id);
    // Question 1: a is right, b is wrong. Question 2: a is wrong too.
    const c1 = await s.question(id, 1);
    await s.answer('a', id, 1, c1);
    await s.answer('b', id, 1, (c1 + 1) % 4);
    const c2 = await s.question(id, 2);
    await s.answer('a', id, 2, (c2 + 1) % 4);
    await s.until(() => s.broadcaster.of(id, 'finished').length === 1);

    expect(s.broadcaster.of(id, 'finished')[0]).toMatchObject({
      winnersCount: 1, payoutLamports: 90_000_000, refunded: false, claimRefund: false,
      winners: [{ userId: 'a', handle: 'user_a' }],
    });
    expect(s.chain.settled[0]?.wallets).toEqual([WALLETS.a]);
    expect(s.chain.refunded).toEqual([]);
    const resA = await s.call<GameResultResponse>('GET', `/games/${id}/result`, 'a');
    expect(resA.body.me).toMatchObject({ status: 'winner', outQuestion: 2, wonLamports: 90_000_000 });
    const resB = await s.call<GameResultResponse>('GET', `/games/${id}/result`, 'b');
    expect(resB.body.me).toMatchObject({ status: 'out', outQuestion: 1, wonLamports: 0 });
  });

  test('nobody left: the game stops early and everyone is refunded', async () => {
    const s = setup();
    const id = await createGame(s);
    await s.join('a', id);
    await s.join('b', id);
    const c = await s.question(id, 1);
    await s.answer('a', id, 1, (c + 1) % 4);
    await s.until(() => s.broadcaster.of(id, 'finished').length === 1);

    expect(s.broadcaster.types(id).filter((t) => t !== 'lobby')).toEqual(['starting', 'question', 'reveal', 'finished']);
    expect(s.broadcaster.of(id, 'reveal')[0]).toMatchObject({ wentOut: 2, playersLeft: 0, nextAt: null });
    expect(s.broadcaster.of(id, 'finished')[0]).toMatchObject({
      winnersCount: 0, payoutLamports: 0, refunded: true, signature: 'refund-sig', winners: [],
    });
    expect(s.chain.settled).toEqual([]);
    expect(s.chain.refunded[0]?.wallets.sort()).toEqual([WALLETS.a, WALLETS.b].sort());
    expect((await s.store.getGame(id))?.status).toBe('finished');
    expect(s.store.results.map((r) => r.wonLamports)).toEqual([0, 0]);
  });

  test('a failed payout does not stop the game: finished with signature null', async () => {
    const s = setup({ totalQuestions: 1 });
    s.chain.failSettle = true;
    const id = await createGame(s);
    await s.join('a', id);
    const c = await s.question(id, 1);
    await s.answer('a', id, 1, c);
    await s.until(() => s.broadcaster.of(id, 'finished').length === 1);
    expect(s.broadcaster.of(id, 'finished')[0]).toMatchObject({ winnersCount: 1, payoutLamports: 45_000_000, signature: null, refunded: false });
    expect((await s.store.getGame(id))?.status).toBe('finished');
    expect(s.chain.refunded).toEqual([]); // never refund on top of a payout attempt
  });

  test('fewer than MIN_PLAYERS at the start: cancelled and refunded', async () => {
    const s = setup({ minPlayers: 2 });
    const id = await createGame(s);
    await s.join('a', id);
    await s.until(() => s.broadcaster.of(id, 'finished').length === 1);
    expect(s.broadcaster.types(id)).toEqual(['lobby', 'finished']);
    expect(s.broadcaster.of(id, 'finished')[0]).toMatchObject({ refunded: true, signature: 'refund-sig', winnersCount: 0 });
    expect(s.chain.refunded).toEqual([{ gameId: id, wallets: [WALLETS.a] }]);
    expect(await s.store.getGame(id)).toMatchObject({ status: 'cancelled', refunded: true });
    expect(s.store.results).toEqual([]);
  });
});

describe('joining and leaving', () => {
  test('a user and a wallet can be in a game only once', async () => {
    const s = setup();
    const id = await createGame(s, 60_000);
    expect((await s.join('a', id)).status).toBe(200);
    expect((await s.join('a', id)).body.error).toBe('already_joined');
    expect((await s.call('POST', '/tx/join', 'a', { gameId: id, wallet: WALLETS.a })).body.error).toBe('already_joined');
    // b tries a's wallet
    expect((await s.call('POST', '/tx/join', 'b', { gameId: id, wallet: WALLETS.a })).body.error).toBe('already_joined');
    s.chain.validSignatures.add('sig-b');
    const stolen = await s.call('POST', '/tx/join/confirm', 'b', { gameId: id, wallet: WALLETS.a, signature: 'sig-b' });
    expect(stolen.body.error).toBe('already_joined');
    expect((await s.store.getGame(id))?.playersCount).toBe(1);
    s.engine.stop();
  });

  test('confirm is idempotent, rejects unknown transactions and bad input', async () => {
    const s = setup();
    const id = await createGame(s, 60_000);
    const bad = await s.call('POST', '/tx/join/confirm', 'a', { gameId: id, wallet: WALLETS.a, signature: 'nope' });
    expect(bad.status).toBe(422);
    expect(bad.body.error).toBe('tx_failed');

    s.chain.validSignatures.add('good');
    const body = { gameId: id, wallet: WALLETS.a, signature: 'good' };
    expect((await s.call('POST', '/tx/join/confirm', 'a', body)).status).toBe(200);
    expect((await s.call('POST', '/tx/join/confirm', 'a', body)).status).toBe(200);
    expect((await s.store.getGame(id))?.playersCount).toBe(1);
    expect(s.broadcaster.of(id, 'lobby').length).toBe(1);

    expect((await s.call('POST', '/tx/join', 'b', { gameId: id, wallet: 'not-a-wallet' })).body.error).toBe('bad_request');
    expect((await s.call('POST', '/tx/join', 'b', { gameId: 'missing', wallet: WALLETS.b })).body.error).toBe('not_found');
    expect((await s.call('POST', '/tx/join', 'b', { wallet: WALLETS.b })).body.error).toBe('bad_request');
    s.chain.poorWallets.add(WALLETS.b);
    expect((await s.call('POST', '/tx/join', 'b', { gameId: id, wallet: WALLETS.b })).body.error).toBe('not_enough_sol');
    s.engine.stop();
  });

  test('leave returns the entry; an old signature cannot be used again', async () => {
    const s = setup();
    const id = await createGame(s, 60_000);
    s.chain.validSignatures.add('first');
    await s.call('POST', '/tx/join/confirm', 'a', { gameId: id, wallet: WALLETS.a, signature: 'first' });
    await s.join('b', id);

    const left = await s.call<LeaveResponse>('POST', '/tx/leave', 'a', { gameId: id });
    expect(left.body).toMatchObject({ kind: 'done', signature: `leave:${WALLETS.a}`, game: { playersCount: 1, potLamports: ENTRY } });
    expect(s.chain.left).toEqual([WALLETS.a]);
    expect(s.broadcaster.of(id, 'lobby').at(-1)).toEqual({ type: 'lobby', playersCount: 1, potLamports: ENTRY, joined: null });
    expect((await s.call('POST', '/tx/leave', 'a', { gameId: id })).body.error).toBe('not_joined');
    expect((await s.call<CurrentGameResponse>('GET', '/games/current', 'a')).body.me).toBeNull();

    // the refunded transaction must not buy a second entry
    const replay = await s.call('POST', '/tx/join/confirm', 'a', { gameId: id, wallet: WALLETS.a, signature: 'first' });
    expect(replay.body.error).toBe('tx_failed');
    // a fresh payment does
    s.chain.validSignatures.add('second');
    expect((await s.call('POST', '/tx/join/confirm', 'a', { gameId: id, wallet: WALLETS.a, signature: 'second' })).status).toBe(200);
    await s.call('POST', '/tx/leave', 'a', { gameId: id });
    for (const sig of ['first', 'second']) {
      const again = await s.call('POST', '/tx/join/confirm', 'a', { gameId: id, wallet: WALLETS.a, signature: sig });
      expect(again.body.error).toBe('tx_failed');
    }
    expect(s.chain.left).toEqual([WALLETS.a, WALLETS.a]);
    s.engine.stop();
  });

  test('a failed refund keeps the player in the game', async () => {
    const s = setup();
    const id = await createGame(s, 60_000);
    await s.join('a', id);
    s.chain.failLeave = true;
    expect((await s.call('POST', '/tx/leave', 'a', { gameId: id })).body.error).toBe('tx_failed');
    expect((await s.store.getPlayer(id, 'a'))?.status).toBe('in');
    expect((await s.store.getGame(id))?.playersCount).toBe(1);
    s.engine.stop();
  });

  test('an entry that is confirmed after the start is sent back, once', async () => {
    const s = setup({ totalQuestions: 1 });
    const id = await createGame(s, 80);
    await s.join('a', id);
    await s.question(id, 1);
    s.chain.validSignatures.add('late');
    const body = { gameId: id, wallet: WALLETS.b, signature: 'late' };
    const late = await s.call('POST', '/tx/join/confirm', 'b', body);
    expect(late.body.error).toBe('game_started');
    expect(s.chain.left).toEqual([WALLETS.b]);
    expect((await s.call('POST', '/tx/join/confirm', 'b', body)).body.error).toBe('tx_failed');
    expect(s.chain.left).toEqual([WALLETS.b]);
    await s.until(() => s.broadcaster.of(id, 'finished').length === 1);
    expect(s.broadcaster.of(id, 'finished')[0]?.playersCount).toBe(1);
  });
});

describe('boot', () => {
  const row = (over: Partial<Game>): Game => ({
    id: 'g', status: 'scheduled', startsAt: Date.now() + 60_000, entryLamports: ENTRY, potLamports: ENTRY,
    playersCount: 1, totalQuestions: 3, secondsPerQuestion: 1, chainRef: 'x', settleSignature: null,
    winnersCount: 0, payoutLamports: 0, refunded: false, finishedEvent: null, introAudioUrl: null, ...over,
  });
  const player = (gameId: string, userId: string, wallet: string, status: 'in' | 'out' | 'left') => ({
    gameId, userId, wallet, joinSignature: `${gameId}-${userId}`, priorSignatures: [], status,
    outQuestion: null, outReason: null, joinedAt: Date.now(),
  });

  test('a game left live by a crash is cancelled and refunded; a scheduled one resumes', async () => {
    const s = setup();
    await s.store.insertGame(row({ id: 'crashed', status: 'live' }));
    await s.store.insertGame(row({ id: 'upcoming' }));
    await s.store.insertGame(row({ id: 'missed', startsAt: Date.now() - 10 * 60_000 }));
    s.store.players.push(
      player('crashed', 'a', WALLETS.a, 'in'),
      player('crashed', 'b', WALLETS.b, 'out'),
      player('crashed', 'c', WALLETS.c, 'left'),
      player('missed', 'd', WALLETS.d, 'in'),
    );
    await s.engine.boot();

    expect(await s.store.getGame('crashed')).toMatchObject({ status: 'cancelled', refunded: true, settleSignature: 'refund-sig' });
    expect(await s.store.getGame('missed')).toMatchObject({ status: 'cancelled', refunded: true });
    expect(s.chain.refunded.sort((x, y) => x.gameId.localeCompare(y.gameId))).toEqual([
      { gameId: 'crashed', wallets: [WALLETS.a, WALLETS.b] },
      { gameId: 'missed', wallets: [WALLETS.d] },
    ]);
    expect(s.engine.current()?.game.id).toBe('upcoming');
    expect(s.engine.joinOpen('upcoming')).toBe(true);
    s.engine.stop();
  });

  test('AUTO_SCHEDULE_MINUTES keeps one upcoming game', async () => {
    const s = setup({ autoScheduleMinutes: 5, totalQuestions: 1 });
    await s.engine.boot();
    const first = s.engine.current()?.game;
    expect(first?.status).toBe('scheduled');
    expect((first?.startsAt ?? 0) - Date.now()).toBeGreaterThan(4.9 * 60_000);
    expect(first?.entryLamports).toBe(ENTRY);
    await s.engine.boot(); // a second boot must not add another
    expect((await s.store.listGames(['scheduled'])).length).toBe(1);
    s.engine.stop();
  });

  test('after a game the next one is announced and created', async () => {
    const s = setup({ autoScheduleMinutes: 5, totalQuestions: 1 });
    const id = await createGame(s, 50);
    await s.join('a', id);
    const c = await s.question(id, 1);
    await s.answer('a', id, 1, c);
    await s.until(() => s.broadcaster.of(id, 'finished').length === 1);
    const nextAt = s.broadcaster.of(id, 'finished')[0]?.nextGameAt ?? 0;
    expect(nextAt - Date.now()).toBeGreaterThan(4.9 * 60_000);
    await s.until(() => s.engine.current() !== null);
    expect(s.engine.current()?.game.startsAt).toBe(nextAt);
    s.engine.stop();
  });
});

describe('http', () => {
  test('time and health need no token; everything else does', async () => {
    const s = setup();
    const before = Date.now();
    const time = await s.call<{ now: number }>('GET', '/time');
    expect(time.status).toBe(200);
    expect(time.body.now).toBeGreaterThanOrEqual(before);
    expect(time.headers.get('access-control-allow-origin')).toBe('*');
    expect((await s.call<{ ok: boolean }>('GET', '/health')).body.ok).toBe(true);
    for (const path of ['/games/current', '/me', '/leaderboard', '/games/x/result']) {
      const res = await s.call('GET', path);
      expect(res.status).toBe(401);
      expect(res.body.error).toBe('unauthorized');
      expect(res.headers.get('access-control-allow-origin')).toBe('*');
    }
    expect((await s.call('GET', '/games/current', undefined, undefined, { authorization: 'Bearer wrong' })).status).toBe(401);
    expect((await s.call('GET', '/nope', 'a')).status).toBe(404);
    expect((await s.call('GET', '/games/nope/result', 'a')).body.error).toBe('not_found');
  });

  test('CORS preflight', async () => {
    const s = setup();
    const handle = createRouter({ store: s.store, auth: new MemoryAuth(), chain: s.chain, engine: s.engine, adminToken: ADMIN });
    const res = await handle(new Request('http://test/answer', { method: 'OPTIONS' }));
    expect(res.status).toBe(204);
    expect(res.headers.get('access-control-allow-headers')).toContain('authorization');
  });

  test('POST /admin/games needs the token and creates a scheduled game', async () => {
    const s = setup();
    const body = { startsInSeconds: 120, entrySol: 0.05, totalQuestions: 5, secondsPerQuestion: 7 };
    expect((await s.call('POST', '/admin/games', undefined, body)).status).toBe(401);
    expect((await s.call('POST', '/admin/games', undefined, body, { 'x-admin-token': 'wrong' })).status).toBe(401);
    expect((await s.call('POST', '/admin/games', undefined, { entrySol: 1 }, { 'x-admin-token': ADMIN })).body.error).toBe('bad_request');
    expect((await s.call('POST', '/admin/games', undefined, { ...body, entrySol: -1 }, { 'x-admin-token': ADMIN })).body.error).toBe('bad_request');

    const before = Date.now();
    const res = await s.call<{ game: { id: string } }>('POST', '/admin/games', undefined, body, { 'x-admin-token': ADMIN });
    expect(res.status).toBe(200);
    expect(res.body.game).toMatchObject({
      status: 'scheduled', entryLamports: 50_000_000, potLamports: 0, playersCount: 0, totalQuestions: 5, secondsPerQuestion: 7,
    });
    const stored = await s.store.getGame(res.body.game.id);
    expect((stored?.startsAt ?? 0) - before).toBeGreaterThanOrEqual(120_000);
    expect((stored?.startsAt ?? 0) - before).toBeLessThan(121_000);
    expect(s.store.questions.get(res.body.game.id)?.length).toBe(5);
    s.engine.stop();
  });

  test('no ADMIN_TOKEN configured: the admin route is closed', async () => {
    const s = setup();
    const handle = createRouter({ store: s.store, auth: new MemoryAuth(), chain: s.chain, engine: s.engine, adminToken: null });
    const res = await handle(new Request('http://test/admin/games', { method: 'POST', headers: { 'x-admin-token': '' }, body: '{}' }));
    expect(res.status).toBe(401);
  });
});
