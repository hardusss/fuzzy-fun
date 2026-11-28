// In-memory doubles of the storage interfaces, for tests. Not used by the running server.

import type { GameEvent, GameStatus, LeaderboardPeriod } from '../protocol';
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

export class MemoryStore implements Store {
  games = new Map<string, Game>();
  questions = new Map<string, Question[]>();
  players: Player[] = [];
  answers: { gameId: string; n: number; userId: string; choice: number; answeredAt: number }[] = [];
  results: Result[] = [];
  profiles = new Map<string, Profile>();

  async insertGame(game: Game) {
    this.games.set(game.id, { ...game });
  }
  async updateGame(id: string, patch: Partial<Omit<Game, 'id'>>) {
    const g = this.games.get(id);
    if (g) Object.assign(g, patch);
  }
  async getGame(id: string) {
    const g = this.games.get(id);
    return g ? { ...g } : null;
  }
  async listGames(statuses: GameStatus[]) {
    return [...this.games.values()]
      .filter((g) => statuses.includes(g.status))
      .sort((a, b) => a.startsAt - b.startsAt)
      .map((g) => ({ ...g }));
  }
  async insertQuestions(gameId: string, questions: Question[]) {
    this.questions.set(gameId, questions.map((q) => ({ ...q })));
  }
  async getQuestions(gameId: string) {
    return (this.questions.get(gameId) ?? []).map((q) => ({ ...q }));
  }
  async setQuestionAudio(gameId: string, n: number, patch: { audioUrl?: string | null; revealAudioUrl?: string | null }) {
    const q = this.questions.get(gameId)?.find((x) => x.n === n);
    if (q) Object.assign(q, patch);
  }
  async getPlayers(gameId: string) {
    return this.players.filter((p) => p.gameId === gameId).map((p) => ({ ...p }));
  }
  async getPlayer(gameId: string, userId: string) {
    const p = this.players.find((x) => x.gameId === gameId && x.userId === userId);
    return p ? { ...p } : null;
  }
  async upsertPlayer(player: Player) {
    const mine = (p: Player) => p.gameId === player.gameId && p.userId === player.userId;
    for (const p of this.players) {
      if (mine(p)) continue;
      if (p.joinSignature === player.joinSignature) throw new DuplicateError('signature');
      if (player.status !== 'left' && p.gameId === player.gameId && p.wallet === player.wallet && p.status !== 'left') {
        throw new DuplicateError('wallet');
      }
    }
    this.players = this.players.filter((p) => !mine(p));
    this.players.push({ ...player });
  }
  async updatePlayers(gameId: string, userIds: string[], patch: Partial<Pick<Player, 'status' | 'outQuestion' | 'outReason'>>) {
    for (const p of this.players) {
      if (p.gameId === gameId && userIds.includes(p.userId)) Object.assign(p, patch);
    }
  }
  async countPlayers(gameId: string) {
    return this.players.filter((p) => p.gameId === gameId && p.status !== 'left').length;
  }
  async insertAnswer(a: { gameId: string; n: number; userId: string; choice: number; answeredAt: number }) {
    this.answers.push(a);
  }
  async getAnswers(gameId: string, userId: string) {
    const out: Record<number, number> = {};
    for (const a of this.answers) if (a.gameId === gameId && a.userId === userId) out[a.n] = a.choice;
    return out;
  }
  async insertResults(rows: Result[]) {
    this.results.push(...rows);
  }
  async getResult(gameId: string, userId: string) {
    return this.results.find((r) => r.gameId === gameId && r.userId === userId) ?? null;
  }
  async getProfile(userId: string) {
    return this.profiles.get(userId) ?? null;
  }
  async ensureProfile(userId: string) {
    if (!this.profiles.has(userId)) {
      this.profiles.set(userId, { id: userId, handle: `guest_${userId.slice(0, 4)}`, isGuest: true, wallet: null });
    }
  }
  async getProfiles(userIds: string[]) {
    return userIds.map((id) => this.profiles.get(id)).filter((p) => p !== undefined);
  }
  async recentEntries(userId: string, limit: number) {
    return this.players
      .filter((p) => p.userId === userId && p.status !== 'left')
      .sort((a, b) => b.joinedAt - a.joinedAt)
      .slice(0, limit);
  }
  pushTokenOwners = new Map<string, string>();
  async savePushToken(userId: string, token: string) {
    this.pushTokenOwners.set(token, userId);
  }
  async deletePushToken(token: string) {
    this.pushTokenOwners.delete(token);
  }
  async pushTokens(userIds: string[] | null) {
    return [...this.pushTokenOwners].filter(([, owner]) => !userIds || userIds.includes(owner)).map(([token]) => token);
  }
  async setProfileWallet(userId: string, wallet: string) {
    const p = this.profiles.get(userId);
    if (p) p.wallet = wallet;
  }
  async leaderboard(_period: LeaderboardPeriod): Promise<LeaderEntry[]> {
    const by = new Map<string, LeaderEntry>();
    for (const r of this.results) {
      if (r.wonLamports <= 0) continue;
      const e = by.get(r.userId) ?? {
        userId: r.userId,
        handle: this.profiles.get(r.userId)?.handle ?? 'player',
        wins: 0,
        wonLamports: 0,
      };
      e.wins += 1;
      e.wonLamports += r.wonLamports;
      by.set(r.userId, e);
    }
    return [...by.values()].sort((a, b) => b.wins - a.wins || b.wonLamports - a.wonLamports);
  }
  async userStats(userId: string): Promise<UserStats> {
    const stats: UserStats = { games: 0, wins: 0, wonLamports: 0, bestRun: null };
    for (const r of this.results) {
      if (r.userId !== userId) continue;
      stats.games += 1;
      if (r.wonLamports > 0) stats.wins += 1;
      stats.wonLamports += r.wonLamports;
      const total = this.games.get(r.gameId)?.totalQuestions ?? 0;
      if (!stats.bestRun || r.correctCount > stats.bestRun.n) stats.bestRun = { n: r.correctCount, total };
    }
    return stats;
  }
}

// Tokens are "token-<userId>".
export class MemoryAuth implements Auth {
  async userIdFromToken(token: string) {
    return token.startsWith('token-') ? token.slice('token-'.length) : null;
  }
}

export class MemoryBroadcaster implements Broadcaster {
  sent: { gameId: string; event: GameEvent }[] = [];
  async send(gameId: string, event: GameEvent) {
    this.sent.push({ gameId, event });
  }
  types(gameId: string): string[] {
    return this.sent.filter((s) => s.gameId === gameId).map((s) => s.event.type);
  }
  of<T extends GameEvent['type']>(gameId: string, type: T): Extract<GameEvent, { type: T }>[] {
    return this.sent
      .filter((s) => s.gameId === gameId && s.event.type === type)
      .map((s) => s.event as Extract<GameEvent, { type: T }>);
  }
}

export class MemoryAudioStore implements AudioStore {
  files = new Map<string, Uint8Array>();
  async upload(path: string, bytes: Uint8Array) {
    this.files.set(path, bytes);
    return `https://audio.test/${path}`;
  }
}
