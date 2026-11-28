// HTTP: one function from Request to Response. No framework; the routes are a short list.

import { PublicKey } from '@solana/web3.js';
import { NoRefundError, NotEnoughSolError, type ChainAdapter } from '../chain/types';
import { DuplicateError, toSummary, type Auth, type Game, type Player, type Store } from '../db/types';
import type { Engine } from '../game/engine';
import { outlastedPercent } from '../game/rules';
import { KeyedLock } from '../lib/async';
import { solToLamports } from '../lib/config';
import { ApiFail } from '../lib/errors';
import { log } from '../lib/log';
import type {
  PushTokenResponse,
  RefundTxResponse,
  RefundsResponse,
  AnswerResponse,
  ApiError,
  CurrentGameResponse,
  GameResultResponse,
  JoinConfirmResponse,
  JoinTxResponse,
  LeaderboardPeriod,
  LeaderboardResponse,
  LeaderboardRow,
  LeaveConfirmResponse,
  LeaveResponse,
  MeResponse,
  MyPlayer,
  TimeResponse,
} from '../protocol';

export interface RouterDeps {
  store: Store;
  auth: Auth;
  chain: ChainAdapter;
  engine: Engine;
  adminToken: string | null;
  now?: () => number;
}

const LEADERBOARD_ROWS = 50;

const CORS: Record<string, string> = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
  'access-control-allow-headers': 'authorization, content-type, x-admin-token',
  'access-control-max-age': '86400',
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...CORS },
  });
}

function errorResponse(e: unknown): Response {
  if (e instanceof ApiFail) {
    const body: ApiError = { error: e.code, message: e.message };
    return json(body, e.status);
  }
  log.error('unhandled error in a route', e);
  const body: ApiError = { error: 'internal', message: 'Something went wrong on our side.' };
  return json(body, 500);
}

async function body(req: Request): Promise<Record<string, unknown>> {
  let data: unknown;
  try {
    data = await req.json();
  } catch {
    throw new ApiFail('bad_request', 'The body must be JSON.');
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) {
    throw new ApiFail('bad_request', 'The body must be a JSON object.');
  }
  return data as Record<string, unknown>;
}

function str(b: Record<string, unknown>, key: string): string {
  const v = b[key];
  if (typeof v !== 'string' || !v.trim() || v.length > 200) throw new ApiFail('bad_request', `"${key}" is required.`);
  return v.trim();
}

function int(b: Record<string, unknown>, key: string): number {
  const v = b[key];
  if (typeof v !== 'number' || !Number.isInteger(v)) throw new ApiFail('bad_request', `"${key}" must be a whole number.`);
  return v;
}

function walletOf(b: Record<string, unknown>): string {
  const raw = str(b, 'wallet');
  try {
    return new PublicKey(raw).toBase58();
  } catch {
    throw new ApiFail('bad_request', '"wallet" is not a Solana address.');
  }
}

function toMe(p: Player): MyPlayer {
  return { status: p.status, wallet: p.wallet, outQuestion: p.outQuestion, outReason: p.outReason };
}

// Constant-time-ish comparison for the admin token.
function sameSecret(a: string, b: string): boolean {
  const x = new TextEncoder().encode(a);
  const y = new TextEncoder().encode(b);
  let diff = x.length ^ y.length;
  for (let i = 0; i < x.length; i++) diff |= (x[i] ?? 0) ^ (y[i % Math.max(1, y.length)] ?? 0);
  return diff === 0;
}

export function createRouter(deps: RouterDeps): (req: Request) => Promise<Response> {
  const { store, auth, chain, engine } = deps;
  const now = deps.now ?? Date.now;
  // One join/leave at a time per user and game.
  const userLocks = new KeyedLock();

  const withProfile = new Set<string>();

  async function user(req: Request): Promise<string> {
    const header = req.headers.get('authorization') ?? '';
    const token = /^Bearer\s+(.+)$/i.exec(header)?.[1]?.trim();
    if (!token) throw new ApiFail('unauthorized', 'Sign in first.');
    const userId = await auth.userIdFromToken(token);
    if (!userId) throw new ApiFail('unauthorized', 'Your session has expired. Sign in again.');
    // Once per user per server run. A failure here must not lock the user out; the
    // routes that need the profile will report it themselves.
    if (!withProfile.has(userId)) {
      await store
        .ensureProfile(userId)
        .then(() => withProfile.add(userId))
        .catch((e) => log.error(`could not make sure ${userId} has a profile`, e));
    }
    return userId;
  }

  // A game that can still be joined or left: known to the engine and not started.
  function openGame(gameId: string): Game {
    const game = engine.game(gameId);
    if (!game) throw new ApiFail('not_found', 'No such upcoming game.');
    if (!engine.joinOpen(gameId)) throw new ApiFail('game_started', 'The game has already started.');
    return game;
  }

  async function assertCanJoin(game: Game, userId: string, wallet: string): Promise<Player | null> {
    const players = await store.getPlayers(game.id);
    const mine = players.find((p) => p.userId === userId) ?? null;
    if (mine && mine.status !== 'left') throw new ApiFail('already_joined', 'You are already in this game.');
    if (players.some((p) => p.userId !== userId && p.wallet === wallet && p.status !== 'left')) {
      throw new ApiFail('already_joined', 'This wallet is already in this game.');
    }
    return mine;
  }

  // ---------- handlers ----------

  async function getCurrent(req: Request): Promise<CurrentGameResponse> {
    const userId = await user(req);
    const cur = engine.current();
    if (!cur) {
      return { game: null, me: null, lastEvent: null, myAnswers: {}, nextGameAt: engine.nextGameAt() };
    }
    const live = engine.livePlayer(cur.game.id, userId);
    if (live) {
      return {
        game: toSummary(cur.game),
        me: live.me,
        lastEvent: cur.lastEvent,
        myAnswers: live.answers,
        nextGameAt: null,
      };
    }
    const player = await store.getPlayer(cur.game.id, userId);
    return {
      game: toSummary(cur.game),
      me: player && player.status !== 'left' ? toMe(player) : null,
      lastEvent: cur.lastEvent,
      myAnswers: {},
      nextGameAt: null,
    };
  }

  async function joinTx(req: Request): Promise<JoinTxResponse> {
    const userId = await user(req);
    const b = await body(req);
    const game = openGame(str(b, 'gameId'));
    const wallet = walletOf(b);
    await assertCanJoin(game, userId, wallet);
    try {
      return { transaction: await chain.buildJoinTx(game, wallet, userId) };
    } catch (e) {
      if (e instanceof NotEnoughSolError) {
        throw new ApiFail('not_enough_sol', 'This wallet does not hold enough SOL for the entry and the fee.');
      }
      throw e;
    }
  }

  async function joinConfirm(req: Request): Promise<JoinConfirmResponse> {
    const userId = await user(req);
    const b = await body(req);
    const gameId = str(b, 'gameId');
    const wallet = walletOf(b);
    const signature = str(b, 'signature');

    return userLocks.run(`${gameId}:${userId}`, async () => {
      // Also a game that just started or ended: a paid entry that arrives late is sent back.
      const game = engine.game(gameId) ?? (await store.getGame(gameId));
      if (!game) throw new ApiFail('not_found', 'No such game.');

      const existing = await store.getPlayer(gameId, userId);
      // The app asking twice about the same transaction is fine.
      if (existing && existing.status !== 'left' && existing.joinSignature === signature) {
        return { game: toSummary(game), me: toMe(existing) };
      }
      if (existing && (existing.joinSignature === signature || existing.priorSignatures.includes(signature))) {
        throw new ApiFail('tx_failed', 'This transaction was already used and refunded.');
      }
      if (!engine.joinOpen(gameId) && existing && existing.status !== 'left') {
        throw new ApiFail('already_joined', 'You are already in this game.');
      }
      const previous = engine.joinOpen(gameId) ? await assertCanJoin(game, userId, wallet) : existing;

      if (!(await chain.verifyJoin(game, wallet, userId, signature))) {
        throw new ApiFail('tx_failed', 'The transaction was not found, failed, or does not pay for this game.');
      }

      const player: Player = {
        gameId,
        userId,
        wallet,
        joinSignature: signature,
        priorSignatures: previous ? [...previous.priorSignatures, previous.joinSignature] : [],
        status: 'in',
        outQuestion: null,
        outReason: null,
        joinedAt: now(),
      };
      const profile = await store.getProfile(userId).catch(() => null);
      let updated: Game;
      try {
        updated = await engine.addPlayer(player, profile?.handle ?? 'player');
      } catch (e) {
        if (e instanceof DuplicateError) {
          if (e.what === 'signature') throw new ApiFail('tx_failed', 'This transaction was already used.');
          throw new ApiFail('already_joined', 'This wallet is already in this game.');
        }
        if (e instanceof ApiFail && e.code === 'game_started') {
          await refundLateJoin(game, player);
        }
        throw e;
      }
      await store.setProfileWallet(userId, wallet).catch((e) => log.error('saving the wallet on the profile failed', e));
      return { game: toSummary(updated), me: toMe(player) };
    });
  }

  // The entry was paid but the game started before we could confirm it: give it back and
  // remember the signature (as a row with status 'left') so it cannot be refunded twice.
  async function refundLateJoin(game: Game, player: Player): Promise<void> {
    try {
      await store.upsertPlayer({ ...player, status: 'left' });
    } catch (e) {
      log.loud(`late join ${player.joinSignature}: could not record it, NOT refunding ${player.wallet}`, e);
      return;
    }
    try {
      const out = await chain.leave(game, player.wallet);
      if (out.kind === 'done') {
        log.info(`late join by ${player.wallet} for game ${game.id} refunded`, out.signature);
        throw new ApiFail('game_started', 'The game started before your entry arrived. It was sent back.');
      }
      log.loud(`late join by ${player.wallet} for game ${game.id} (${player.joinSignature}) needs a manual refund`);
    } catch (e) {
      if (e instanceof ApiFail) throw e;
      log.loud(`late join by ${player.wallet} for game ${game.id} (${player.joinSignature}): REFUND FAILED`, e);
    }
  }

  async function leave(req: Request): Promise<LeaveResponse> {
    const userId = await user(req);
    const b = await body(req);
    const gameId = str(b, 'gameId');

    return userLocks.run(`${gameId}:${userId}`, async () => {
      const game = openGame(gameId);
      const player = await store.getPlayer(gameId, userId);
      if (!player || player.status === 'left') throw new ApiFail('not_joined', 'You are not in this game.');

      if (chain.mode === 'program') {
        // The player signs `leave` themselves; nothing changes until /tx/leave/confirm.
        const out = await chain.leave(game, player.wallet);
        if (out.kind === 'sign') return out;
        const updated = await engine.removePlayer(gameId, userId);
        return { kind: 'done', signature: out.signature, game: toSummary(updated) };
      }

      // The server pays the entry back. Take the player out first, so the game can never
      // start with someone who has their money back; put them back in if the refund fails.
      const updated = await engine.removePlayer(gameId, userId);
      try {
        const out = await chain.leave(game, player.wallet);
        if (out.kind !== 'done') throw new Error('the transfer adapter must refund by itself');
        return { kind: 'done', signature: out.signature, game: toSummary(updated) };
      } catch (e) {
        log.error(`leave: refund to ${player.wallet} for game ${gameId} failed, putting the player back`, e);
        try {
          await engine.addPlayer(player, (await store.getProfile(userId).catch(() => null))?.handle ?? 'player');
        } catch (e2) {
          log.loud(
            `leave: ${player.wallet} is out of game ${gameId} WITHOUT a refund (${player.joinSignature}) - refund by hand`,
            e2,
          );
        }
        throw new ApiFail('tx_failed', 'We could not send your entry back. You are still in the game.');
      }
    });
  }

  async function leaveConfirm(req: Request): Promise<LeaveConfirmResponse> {
    const userId = await user(req);
    const b = await body(req);
    const gameId = str(b, 'gameId');
    const signature = str(b, 'signature');

    return userLocks.run(`${gameId}:${userId}`, async () => {
      const game = engine.game(gameId) ?? (await store.getGame(gameId));
      if (!game) throw new ApiFail('not_found', 'No such game.');
      const player = await store.getPlayer(gameId, userId);
      if (!player) throw new ApiFail('not_joined', 'You are not in this game.');
      if (player.status === 'left') return { game: toSummary(game) };
      if (!(await chain.verifyLeave(game, player.wallet, signature))) {
        throw new ApiFail('tx_failed', 'The transaction was not found, failed, or does not leave this game.');
      }
      return { game: toSummary(await engine.removePlayer(gameId, userId)) };
    });
  }

  async function answer(req: Request): Promise<AnswerResponse> {
    const userId = await user(req);
    const b = await body(req);
    engine.submitAnswer(str(b, 'gameId'), userId, int(b, 'n'), int(b, 'choice'));
    return { ok: true };
  }

  // FCM tokens are long opaque strings; anything else is not one.
  function pushTokenOf(b: Record<string, unknown>): string {
    const v = b.token;
    if (typeof v !== 'string' || v.length < 20 || v.length > 4096 || /\s/.test(v)) {
      throw new ApiFail('bad_request', '"token" is required.');
    }
    return v;
  }

  async function pushToken(req: Request): Promise<PushTokenResponse> {
    const userId = await user(req);
    await store.savePushToken(userId, pushTokenOf(await body(req)));
    return { ok: true };
  }

  async function pushTokenRemove(req: Request): Promise<PushTokenResponse> {
    await user(req);
    await store.deletePushToken(pushTokenOf(await body(req)));
    return { ok: true };
  }

  // Entries the caller can still collect. Looks at their latest games only: a refund
  // older than that has long been claimed or can be claimed from the chain directly.
  async function refunds(req: Request): Promise<RefundsResponse> {
    const userId = await user(req);
    if (!chain.playersClaimRefunds) return { refunds: [] };
    const out: RefundsResponse['refunds'] = [];
    for (const entry of await store.recentEntries(userId, 8)) {
      const game = await store.getGame(entry.gameId);
      if (!game?.finishedEvent?.claimRefund) continue;
      const owed = await chain.canRefund(game, entry.wallet).catch((e) => {
        log.warn(`refunds: could not check ${entry.wallet} in game ${game.id}`, e);
        return false;
      });
      if (owed) out.push({ gameId: game.id, entryLamports: game.entryLamports });
    }
    return { refunds: out };
  }

  // A refunded game in program mode: the player takes the entry back with their own signature.
  async function refundTx(req: Request): Promise<RefundTxResponse> {
    const userId = await user(req);
    const b = await body(req);
    const gameId = str(b, 'gameId');
    const game = await store.getGame(gameId);
    if (!game) throw new ApiFail('not_found', 'No such game.');
    if (!game.finishedEvent?.claimRefund) throw new ApiFail('bad_request', 'This game has nothing to claim.');
    const player = await store.getPlayer(gameId, userId);
    if (!player || player.status === 'left') throw new ApiFail('not_joined', 'You were not in this game.');
    try {
      return { transaction: await chain.buildRefundTx(game, player.wallet) };
    } catch (e) {
      if (e instanceof NoRefundError) throw new ApiFail('not_joined', 'This entry was already taken back.');
      throw e;
    }
  }

  async function result(req: Request, gameId: string): Promise<GameResultResponse> {
    const userId = await user(req);
    const game = await store.getGame(gameId);
    if (!game) throw new ApiFail('not_found', 'No such game.');
    if (!game.finishedEvent) throw new ApiFail('not_found', 'This game is not finished yet.');

    const players = (await store.getPlayers(gameId)).filter((p) => p.status !== 'left');
    const mine = players.find((p) => p.userId === userId) ?? null;
    if (!mine) return { game: toSummary(game), finished: game.finishedEvent, me: null, outlastedPercent: null };
    const res = await store.getResult(gameId, userId);
    return {
      game: toSummary(game),
      finished: game.finishedEvent,
      me: { ...toMe(mine), wonLamports: res?.wonLamports ?? 0, correctCount: res?.correctCount ?? 0 },
      outlastedPercent: outlastedPercent(
        mine,
        players.filter((p) => p.userId !== userId),
        game.totalQuestions,
      ),
    };
  }

  async function leaderboard(req: Request, url: URL): Promise<LeaderboardResponse> {
    const userId = await user(req);
    const period = (url.searchParams.get('period') ?? 'week') as LeaderboardPeriod;
    if (period !== 'week' && period !== 'all') throw new ApiFail('bad_request', 'period must be "week" or "all".');
    const ranked: LeaderboardRow[] = (await store.leaderboard(period)).map((e, i) => ({ rank: i + 1, ...e }));
    return {
      rows: ranked.slice(0, LEADERBOARD_ROWS),
      me: ranked.find((r) => r.userId === userId) ?? null,
    };
  }

  async function me(req: Request): Promise<MeResponse> {
    const userId = await user(req);
    const [profile, stats] = await Promise.all([store.getProfile(userId), store.userStats(userId)]);
    return {
      userId,
      handle: profile?.handle ?? 'guest',
      isGuest: profile?.isGuest ?? true,
      wallet: profile?.wallet ?? null,
      ...stats,
    };
  }

  async function adminCreate(req: Request): Promise<unknown> {
    const given = req.headers.get('x-admin-token') ?? '';
    if (!deps.adminToken || !sameSecret(given, deps.adminToken)) {
      throw new ApiFail('unauthorized', 'A valid x-admin-token header is required.');
    }
    const b = await body(req);
    const numField = (key: string, min: number, max: number, required: boolean): number | undefined => {
      const v = b[key];
      if (v === undefined || v === null) {
        if (required) throw new ApiFail('bad_request', `"${key}" is required.`);
        return undefined;
      }
      if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max) {
        throw new ApiFail('bad_request', `"${key}" must be a number between ${min} and ${max}.`);
      }
      return v;
    };
    const startsInSeconds = numField('startsInSeconds', 5, 7 * 24 * 3600, true) as number;
    const entrySol = numField('entrySol', 0.000001, 1000, true) as number;
    const totalQuestions = numField('totalQuestions', 1, 50, false);
    const secondsPerQuestion = numField('secondsPerQuestion', 1, 60, false);
    for (const [key, v] of [['totalQuestions', totalQuestions], ['secondsPerQuestion', secondsPerQuestion]] as const) {
      if (v !== undefined && !Number.isInteger(v)) throw new ApiFail('bad_request', `"${key}" must be a whole number.`);
    }
    const topic = b.topic === undefined || b.topic === null ? undefined : str(b, 'topic');

    const game = await engine.createGame({
      // The clock starts when the request arrives, not when the questions are written.
      startsAt: now() + Math.round(startsInSeconds * 1000),
      entryLamports: solToLamports(entrySol),
      totalQuestions,
      secondsPerQuestion,
      topic,
    });
    return { game: toSummary(game) };
  }

  // ---------- dispatch ----------

  async function route(req: Request, url: URL): Promise<unknown> {
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const key = `${req.method} ${path}`;
    switch (key) {
      case 'GET /time':
        return { now: now() } satisfies TimeResponse;
      case 'GET /health':
        return { ok: true, now: now(), chainMode: chain.mode, game: engine.current()?.game.status ?? null };
      case 'GET /games/current':
        return getCurrent(req);
      case 'POST /tx/join':
        return joinTx(req);
      case 'POST /tx/join/confirm':
        return joinConfirm(req);
      case 'POST /tx/leave':
        return leave(req);
      case 'POST /tx/leave/confirm':
        return leaveConfirm(req);
      case 'GET /refunds':
        return refunds(req);
      case 'POST /tx/refund':
        return refundTx(req);
      case 'POST /push/token':
        return pushToken(req);
      case 'POST /push/token/remove':
        return pushTokenRemove(req);
      case 'POST /answer':
        return answer(req);
      case 'GET /leaderboard':
        return leaderboard(req, url);
      case 'GET /me':
        return me(req);
      case 'POST /admin/games':
        return adminCreate(req);
    }
    const m = /^\/games\/([^/]+)\/result$/.exec(path);
    if (m && req.method === 'GET') return result(req, decodeURIComponent(m[1] as string));
    throw new ApiFail('not_found', `No route for ${key}.`);
  }

  return async (req: Request): Promise<Response> => {
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS });
    try {
      return json(await route(req, new URL(req.url)));
    } catch (e) {
      return errorResponse(e);
    }
  };
}
