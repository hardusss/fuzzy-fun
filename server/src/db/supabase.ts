// The real storage: Postgres, Auth, Realtime and Storage through the Supabase service key.

import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';
import { gameChannel, type GameEvent, type GameStatus, type LeaderboardPeriod } from '../protocol';
import { log } from '../lib/log';
import {
  DuplicateError,
  type AudioStore,
  type Auth,
  type Broadcaster,
  type Game,
  type LeaderEntry,
  type Player,
  type Profile,
  type Question,
  type Result,
  type Store,
  type UserStats,
} from './types';

export const AUDIO_BUCKET = 'audio';

/* eslint-disable @typescript-eslint/no-explicit-any */
type Row = Record<string, any>;

export function createSupabase(url: string, serviceKey: string): SupabaseClient {
  return createClient(url, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

const ms = (iso: string): number => new Date(iso).getTime();
const iso = (t: number): string => new Date(t).toISOString();

function fail(what: string, error: { message: string; code?: string }): never {
  throw new Error(`db ${what}: ${error.message}${error.code ? ` (${error.code})` : ''}`);
}

function toGame(r: Row): Game {
  return {
    id: r.id,
    status: r.status,
    startsAt: ms(r.starts_at),
    entryLamports: Number(r.entry_lamports),
    potLamports: Number(r.pot_lamports),
    playersCount: r.players_count,
    totalQuestions: r.total_questions,
    secondsPerQuestion: r.seconds_per_question,
    chainRef: r.chain_ref,
    settleSignature: r.settle_signature,
    winnersCount: r.winners_count,
    payoutLamports: Number(r.payout_lamports),
    refunded: r.refunded,
    finishedEvent: r.finished_event ?? null,
    introAudioUrl: r.intro_audio_url ?? null,
  };
}

function fromGame(g: Partial<Game>): Row {
  const r: Row = {};
  if (g.id !== undefined) r.id = g.id;
  if (g.status !== undefined) r.status = g.status;
  if (g.startsAt !== undefined) r.starts_at = iso(g.startsAt);
  if (g.entryLamports !== undefined) r.entry_lamports = g.entryLamports;
  if (g.potLamports !== undefined) r.pot_lamports = g.potLamports;
  if (g.playersCount !== undefined) r.players_count = g.playersCount;
  if (g.totalQuestions !== undefined) r.total_questions = g.totalQuestions;
  if (g.secondsPerQuestion !== undefined) r.seconds_per_question = g.secondsPerQuestion;
  if (g.chainRef !== undefined) r.chain_ref = g.chainRef;
  if (g.settleSignature !== undefined) r.settle_signature = g.settleSignature;
  if (g.winnersCount !== undefined) r.winners_count = g.winnersCount;
  if (g.payoutLamports !== undefined) r.payout_lamports = g.payoutLamports;
  if (g.refunded !== undefined) r.refunded = g.refunded;
  if (g.finishedEvent !== undefined) r.finished_event = g.finishedEvent;
  if (g.introAudioUrl !== undefined) r.intro_audio_url = g.introAudioUrl;
  return r;
}

function toPlayer(r: Row): Player {
  return {
    gameId: r.game_id,
    userId: r.user_id,
    wallet: r.wallet,
    joinSignature: r.join_signature,
    priorSignatures: r.prior_signatures ?? [],
    status: r.status,
    outQuestion: r.out_question,
    outReason: r.out_reason,
    joinedAt: ms(r.joined_at),
  };
}

function toQuestion(r: Row): Question {
  return {
    n: r.n,
    text: r.text,
    options: r.options,
    correct: r.correct,
    topic: r.topic,
    explanation: r.explanation,
    audioUrl: r.audio_url,
    revealAudioUrl: r.reveal_audio_url,
  };
}

function toProfile(r: Row): Profile {
  return { id: r.id, handle: r.handle, isGuest: r.is_guest, wallet: r.wallet };
}

export class SupabaseStore implements Store {
  constructor(private readonly db: SupabaseClient) {}

  async insertGame(game: Game): Promise<void> {
    const { error } = await this.db.from('games').insert(fromGame(game));
    if (error) fail('insertGame', error);
  }

  async updateGame(id: string, patch: Partial<Omit<Game, 'id'>>): Promise<void> {
    const { error } = await this.db.from('games').update(fromGame(patch)).eq('id', id);
    if (error) fail('updateGame', error);
  }

  async getGame(id: string): Promise<Game | null> {
    const { data, error } = await this.db.from('games').select('*').eq('id', id).maybeSingle();
    if (error) {
      if (error.code === '22P02') return null; // not a uuid
      fail('getGame', error);
    }
    return data ? toGame(data) : null;
  }

  async listGames(statuses: GameStatus[]): Promise<Game[]> {
    const { data, error } = await this.db
      .from('games')
      .select('*')
      .in('status', statuses)
      .order('starts_at', { ascending: true });
    if (error) fail('listGames', error);
    return (data ?? []).map(toGame);
  }

  async insertQuestions(gameId: string, questions: Question[]): Promise<void> {
    const rows = questions.map((q) => ({
      game_id: gameId,
      n: q.n,
      text: q.text,
      options: q.options,
      correct: q.correct,
      topic: q.topic,
      explanation: q.explanation,
      audio_url: q.audioUrl,
      reveal_audio_url: q.revealAudioUrl,
    }));
    const { error } = await this.db.from('questions').insert(rows);
    if (error) fail('insertQuestions', error);
  }

  async getQuestions(gameId: string): Promise<Question[]> {
    const { data, error } = await this.db
      .from('questions')
      .select('*')
      .eq('game_id', gameId)
      .order('n', { ascending: true });
    if (error) fail('getQuestions', error);
    return (data ?? []).map(toQuestion);
  }

  async setQuestionAudio(
    gameId: string,
    n: number,
    patch: { audioUrl?: string | null; revealAudioUrl?: string | null },
  ): Promise<void> {
    const row: Row = {};
    if (patch.audioUrl !== undefined) row.audio_url = patch.audioUrl;
    if (patch.revealAudioUrl !== undefined) row.reveal_audio_url = patch.revealAudioUrl;
    const { error } = await this.db.from('questions').update(row).eq('game_id', gameId).eq('n', n);
    if (error) fail('setQuestionAudio', error);
  }

  async getPlayers(gameId: string): Promise<Player[]> {
    const { data, error } = await this.db.from('players').select('*').eq('game_id', gameId);
    if (error) fail('getPlayers', error);
    return (data ?? []).map(toPlayer);
  }

  async getPlayer(gameId: string, userId: string): Promise<Player | null> {
    const { data, error } = await this.db
      .from('players')
      .select('*')
      .eq('game_id', gameId)
      .eq('user_id', userId)
      .maybeSingle();
    if (error) {
      if (error.code === '22P02') return null;
      fail('getPlayer', error);
    }
    return data ? toPlayer(data) : null;
  }

  async upsertPlayer(p: Player): Promise<void> {
    const { error } = await this.db.from('players').upsert(
      {
        game_id: p.gameId,
        user_id: p.userId,
        wallet: p.wallet,
        join_signature: p.joinSignature,
        prior_signatures: p.priorSignatures,
        status: p.status,
        out_question: p.outQuestion,
        out_reason: p.outReason,
        joined_at: iso(p.joinedAt),
      },
      { onConflict: 'game_id,user_id' },
    );
    if (!error) return;
    if (error.code === '23505') {
      const text = `${error.message} ${error.details ?? ''}`;
      if (text.includes('players_game_wallet')) throw new DuplicateError('wallet');
      if (text.includes('join_signature')) throw new DuplicateError('signature');
      throw new DuplicateError('other');
    }
    fail('upsertPlayer', error);
  }

  async updatePlayers(
    gameId: string,
    userIds: string[],
    patch: Partial<Pick<Player, 'status' | 'outQuestion' | 'outReason'>>,
  ): Promise<void> {
    if (userIds.length === 0) return;
    const row: Row = {};
    if (patch.status !== undefined) row.status = patch.status;
    if (patch.outQuestion !== undefined) row.out_question = patch.outQuestion;
    if (patch.outReason !== undefined) row.out_reason = patch.outReason;
    // Keep the URL short: ids go in the query string.
    for (let i = 0; i < userIds.length; i += 100) {
      const { error } = await this.db
        .from('players')
        .update(row)
        .eq('game_id', gameId)
        .in('user_id', userIds.slice(i, i + 100));
      if (error) fail('updatePlayers', error);
    }
  }

  async countPlayers(gameId: string): Promise<number> {
    const { count, error } = await this.db
      .from('players')
      .select('user_id', { count: 'exact', head: true })
      .eq('game_id', gameId)
      .neq('status', 'left');
    if (error) fail('countPlayers', error);
    return count ?? 0;
  }

  async insertAnswer(a: {
    gameId: string;
    n: number;
    userId: string;
    choice: number;
    answeredAt: number;
  }): Promise<void> {
    const { error } = await this.db.from('answers').insert({
      game_id: a.gameId,
      n: a.n,
      user_id: a.userId,
      choice: a.choice,
      answered_at: iso(a.answeredAt),
    });
    if (error && error.code !== '23505') fail('insertAnswer', error);
  }

  async getAnswers(gameId: string, userId: string): Promise<Record<number, number>> {
    const { data, error } = await this.db
      .from('answers')
      .select('n, choice')
      .eq('game_id', gameId)
      .eq('user_id', userId);
    if (error) fail('getAnswers', error);
    const out: Record<number, number> = {};
    for (const r of data ?? []) out[r.n] = r.choice;
    return out;
  }

  async insertResults(rows: Result[]): Promise<void> {
    if (rows.length === 0) return;
    const { error } = await this.db.from('results').upsert(
      rows.map((r) => ({
        game_id: r.gameId,
        user_id: r.userId,
        won_lamports: r.wonLamports,
        correct_count: r.correctCount,
      })),
      { onConflict: 'game_id,user_id' },
    );
    if (error) fail('insertResults', error);
  }

  async getResult(gameId: string, userId: string): Promise<Result | null> {
    const { data, error } = await this.db
      .from('results')
      .select('*')
      .eq('game_id', gameId)
      .eq('user_id', userId)
      .maybeSingle();
    if (error) fail('getResult', error);
    if (!data) return null;
    return {
      gameId: data.game_id,
      userId: data.user_id,
      wonLamports: Number(data.won_lamports),
      correctCount: data.correct_count,
    };
  }

  async getProfile(userId: string): Promise<Profile | null> {
    const { data, error } = await this.db.from('profiles').select('*').eq('id', userId).maybeSingle();
    if (error) fail('getProfile', error);
    return data ? toProfile(data) : null;
  }

  async ensureProfile(userId: string): Promise<void> {
    const { data: existing, error } = await this.db.from('profiles').select('id').eq('id', userId).maybeSingle();
    if (error) fail('ensureProfile', error);
    if (existing) return;

    // Same rule as the profile_handle() function in the migration: the X handle, or guest_xxxx.
    const { data } = await this.db.auth.admin.getUserById(userId);
    const meta = (data?.user?.user_metadata ?? {}) as { user_name?: unknown; preferred_username?: unknown };
    const fromX = [meta.user_name, meta.preferred_username].find((v) => typeof v === 'string' && v.trim() !== '');
    const handle =
      typeof fromX === 'string'
        ? fromX.trim().replace(/^@+/, '')
        : `guest_${Math.random().toString(16).slice(2, 6)}`;

    const { error: insertError } = await this.db
      .from('profiles')
      .upsert({ id: userId, handle, is_guest: data?.user?.is_anonymous ?? false }, { onConflict: 'id', ignoreDuplicates: true });
    if (insertError) fail('ensureProfile', insertError);
    log.info(`profile created for ${userId} as ${handle}`);
  }

  async getProfiles(userIds: string[]): Promise<Profile[]> {
    const out: Profile[] = [];
    for (let i = 0; i < userIds.length; i += 100) {
      const { data, error } = await this.db
        .from('profiles')
        .select('*')
        .in('id', userIds.slice(i, i + 100));
      if (error) fail('getProfiles', error);
      out.push(...(data ?? []).map(toProfile));
    }
    return out;
  }

  async setProfileWallet(userId: string, wallet: string): Promise<void> {
    const { error } = await this.db.from('profiles').update({ wallet }).eq('id', userId);
    if (error) fail('setProfileWallet', error);
  }

  async recentEntries(userId: string, limit: number): Promise<Player[]> {
    const { data, error } = await this.db
      .from('players')
      .select('*')
      .eq('user_id', userId)
      .neq('status', 'left')
      .order('joined_at', { ascending: false })
      .limit(limit);
    if (error) fail('recentEntries', error);
    return (data ?? []).map(toPlayer);
  }

  async savePushToken(userId: string, token: string): Promise<void> {
    const { error } = await this.db
      .from('push_tokens')
      .upsert({ token, user_id: userId, platform: 'android', updated_at: new Date().toISOString() }, { onConflict: 'token' });
    if (error) fail('savePushToken', error);
  }

  async deletePushToken(token: string): Promise<void> {
    const { error } = await this.db.from('push_tokens').delete().eq('token', token);
    if (error) fail('deletePushToken', error);
  }

  async pushTokens(userIds: string[] | null): Promise<string[]> {
    const out: string[] = [];
    if (userIds === null) {
      // Paged: the API returns at most 1000 rows per request.
      for (let from = 0; ; from += 1000) {
        const { data, error } = await this.db.from('push_tokens').select('token').order('token').range(from, from + 999);
        if (error) fail('pushTokens', error);
        out.push(...(data ?? []).map((r: { token: string }) => r.token));
        if (!data || data.length < 1000) break;
      }
      return out;
    }
    for (let i = 0; i < userIds.length; i += 100) {
      const { data, error } = await this.db.from('push_tokens').select('token').in('user_id', userIds.slice(i, i + 100));
      if (error) fail('pushTokens', error);
      out.push(...(data ?? []).map((r: { token: string }) => r.token));
    }
    return out;
  }

  async leaderboard(period: LeaderboardPeriod): Promise<LeaderEntry[]> {
    const wins = period === 'week' ? 'wins_week' : 'wins_all';
    const won = period === 'week' ? 'won_lamports_week' : 'won_lamports_all';
    const { data, error } = await this.db
      .from('leaderboard')
      .select(`user_id, handle, ${wins}, ${won}`)
      .gt(wins, 0)
      .order(wins, { ascending: false })
      .order(won, { ascending: false })
      .order('user_id', { ascending: true })
      .limit(1000);
    if (error) fail('leaderboard', error);
    return ((data ?? []) as Row[]).map((r) => ({
      userId: r.user_id,
      handle: r.handle,
      wins: r[wins],
      wonLamports: Number(r[won]),
    }));
  }

  async userStats(userId: string): Promise<UserStats> {
    const { data, error } = await this.db
      .from('results')
      .select('won_lamports, correct_count, games(total_questions)')
      .eq('user_id', userId);
    if (error) fail('userStats', error);
    const stats: UserStats = { games: 0, wins: 0, wonLamports: 0, bestRun: null };
    for (const r of (data ?? []) as Row[]) {
      const won = Number(r.won_lamports);
      stats.games += 1;
      if (won > 0) stats.wins += 1;
      stats.wonLamports += won;
      const game = Array.isArray(r.games) ? r.games[0] : r.games;
      const total: number = game?.total_questions ?? 0;
      if (!stats.bestRun || r.correct_count > stats.bestRun.n) {
        stats.bestRun = { n: r.correct_count, total };
      }
    }
    return stats;
  }
}

// Verifies access tokens with Supabase Auth and remembers good ones for a minute,
// so /answer does not wait on a round trip.
// When the access token itself stops being valid (its `exp` claim), in ms. Null if unreadable.
export function tokenExpiry(token: string): number | null {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as { exp?: unknown };
    return typeof payload.exp === 'number' ? payload.exp * 1000 : null;
  } catch {
    return null;
  }
}

export class SupabaseAuth implements Auth {
  private cache = new Map<string, { userId: string; until: number }>();
  constructor(
    private readonly db: SupabaseClient,
    // Upper bound on how long a checked token is trusted without asking again.
    private readonly maxTtlMs = 55 * 60_000,
  ) {}

  // The user behind an access token, or null when Supabase says the token is not valid.
  // Throws when Supabase could not be asked at all: that is not the user's fault and
  // must not be reported to them as "your session has expired".
  async userIdFromToken(token: string): Promise<string | null> {
    const now = Date.now();
    const hit = this.cache.get(token);
    if (hit && hit.until > now) return hit.userId;

    let lastError: { message: string; status?: number } | null = null;
    for (let attempt = 1; attempt <= 2; attempt++) {
      const { data, error } = await this.db.auth.getUser(token);
      if (!error && data.user) {
        if (this.cache.size > 5000) {
          for (const [k, v] of this.cache) if (v.until <= now) this.cache.delete(k);
          if (this.cache.size > 5000) this.cache.clear();
        }
        // A token that checked out stays good until it expires. Asking again every
        // minute only adds a way for a live game to fail on a slow or limited request.
        const until = Math.min(tokenExpiry(token) ?? now + 60_000, now + this.maxTtlMs);
        this.cache.set(token, { userId: data.user.id, until });
        return data.user.id;
      }
      lastError = error ?? { message: 'no user in the answer' };
      const status = error?.status ?? 0;
      // 4xx other than "too many requests": Supabase really rejects this token.
      if (status >= 400 && status < 500 && status !== 429) {
        this.cache.delete(token);
        log.warn(`auth: token rejected (${status}): ${lastError.message}`);
        return null;
      }
    }
    throw new Error(`auth check failed: ${lastError?.message ?? 'unknown'} (${lastError?.status ?? 'no status'})`);
  }
}

// Realtime broadcast over HTTP: no socket to keep alive on the server.
export class SupabaseBroadcaster implements Broadcaster {
  private channels = new Map<string, RealtimeChannel>();
  constructor(private readonly db: SupabaseClient) {}

  async send(gameId: string, event: GameEvent): Promise<void> {
    let channel = this.channels.get(gameId);
    if (!channel) {
      channel = this.db.channel(gameChannel(gameId));
      this.channels.set(gameId, channel);
      if (this.channels.size > 20) {
        const oldest = this.channels.keys().next().value;
        if (oldest !== undefined) this.channels.delete(oldest);
      }
    }
    try {
      const res = await channel.httpSend(event.type, event, { timeout: 5000 });
      if (!res.success) log.error(`broadcast ${event.type} failed`, `${res.status} ${res.error}`);
    } catch (e) {
      log.error(`broadcast ${event.type} failed`, e);
    }
  }
}

export class SupabaseAudioStore implements AudioStore {
  constructor(private readonly db: SupabaseClient) {}

  async upload(path: string, bytes: Uint8Array): Promise<string> {
    const { error } = await this.db.storage
      .from(AUDIO_BUCKET)
      .upload(path, bytes, { contentType: 'audio/mpeg', upsert: true, cacheControl: '3600' });
    if (error) throw new Error(`audio upload ${path}: ${error.message}`);
    return this.db.storage.from(AUDIO_BUCKET).getPublicUrl(path).data.publicUrl;
  }
}
