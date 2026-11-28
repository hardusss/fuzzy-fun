// The game loop. One Engine per process: it keeps every scheduled and live game in memory,
// runs the clock, decides who goes out, pays out and broadcasts the events.
// The rules themselves are in rules.ts; this file is the I/O around them.

import type { ChainAdapter } from '../chain/types';
import type { Broadcaster, Game, Player, Question, Store } from '../db/types';
import { hostLines } from '../agent/lines';
import type { QuestionMaker } from '../agent/questions';
import type { Voice } from '../agent/voice';
import { ApiFail } from '../lib/errors';
import { KeyedLock, mapLimit, systemClock, withTimeout, type Clock } from '../lib/async';
import type { GameTuning } from '../lib/config';
import { log } from '../lib/log';
import type {
  FinishedEvent,
  GameEvent,
  MyPlayer,
  OutReason,
  PlayerStatus,
  QuestionEvent,
  RevealEvent,
  StartingEvent,
} from '../protocol';
import type { GameNotifier } from '../push/notifier';
import { computeReveal, decideEnding, judgeAnswer } from './rules';

// A scheduled game this much past its start when the server boots is not started any more.
const STALE_START_MS = 60_000;
const VOICE_CONCURRENCY = 3;
const FINAL_VOICE_TIMEOUT_MS = 12_000;
const WINNERS_IN_EVENT = 20;

export interface EngineDeps {
  store: Store;
  chain: ChainAdapter;
  broadcaster: Broadcaster;
  questions: QuestionMaker;
  voice: Voice;
  tuning: GameTuning;
  defaultTopic: string;
  clock?: Clock;
  // Told about games so it can send push notifications. Optional.
  notifier?: GameNotifier;
}

export interface NewGame {
  startsAt: number;
  entryLamports: number;
  totalQuestions?: number;
  secondsPerQuestion?: number;
  topic?: string;
}

interface LivePlayer {
  userId: string;
  wallet: string;
  handle: string;
  status: PlayerStatus;
  outQuestion: number | null;
  outReason: OutReason | null;
  correctCount: number;
  answers: Record<number, number>;
}

interface LiveState {
  players: Map<string, LivePlayer>;
  // The question that is open for answers right now.
  current: { n: number; deadline: number; answers: Map<string, number> } | null;
  lastAsked: number;
  lastEvent: GameEvent | null;
}

interface Tracked {
  game: Game;
  live: LiveState | null;
  // Set at the start time, before anything else: no more joins or leaves.
  closed: boolean;
  // Set once a payout or refund was attempted, so a crash never pays twice.
  moneyMoved: boolean;
}

export class Engine {
  private readonly store: Store;
  private readonly chain: ChainAdapter;
  private readonly broadcaster: Broadcaster;
  private readonly questions: QuestionMaker;
  private readonly voice: Voice;
  private readonly tuning: GameTuning;
  private readonly defaultTopic: string;
  private readonly clock: Clock;
  private readonly notifier: GameNotifier | null;

  private readonly tracked = new Map<string, Tracked>();
  private readonly ended = new Set<string>();
  private readonly locks = new KeyedLock();
  private plannedNextAt: number | null = null;
  private stopped = false;

  constructor(deps: EngineDeps) {
    this.store = deps.store;
    this.chain = deps.chain;
    this.broadcaster = deps.broadcaster;
    this.questions = deps.questions;
    this.voice = deps.voice;
    this.tuning = deps.tuning;
    this.defaultTopic = deps.defaultTopic;
    this.clock = deps.clock ?? systemClock;
    this.notifier = deps.notifier ?? null;
  }

  // ---------- boot ----------

  // Picks up where the database says we were.
  async boot(): Promise<void> {
    const games = await this.store.listGames(['scheduled', 'live']);
    for (const game of games) {
      const t: Tracked = { game, live: null, closed: true, moneyMoved: false };
      if (game.status === 'live') {
        log.loud(`game ${game.id} was live when the server stopped: cancelling and refunding`);
        await this.cancel(t, 'the server restarted during the game').catch((e) =>
          log.loud(`game ${game.id}: cancel after restart failed`, e),
        );
      } else if (game.startsAt < this.clock.now() - STALE_START_MS) {
        log.loud(`game ${game.id} missed its start while the server was down: cancelling and refunding`);
        await this.cancel(t, 'the start was missed').catch((e) =>
          log.loud(`game ${game.id}: cancel of a missed game failed`, e),
        );
      } else {
        t.closed = false;
        this.track(t);
        log.info(`game ${game.id} resumed, starts at ${new Date(game.startsAt).toISOString()}`);
      }
    }
    await this.keepOneUpcoming();
  }

  stop(): void {
    this.stopped = true;
  }

  // ---------- reading ----------

  // The running game, or the next scheduled one.
  current(): { game: Game; lastEvent: GameEvent | null } | null {
    let best: Tracked | null = null;
    for (const t of this.tracked.values()) {
      if (!best) best = t;
      else if (t.game.status === 'live' && best.game.status !== 'live') best = t;
      else if (t.game.status === best.game.status && t.game.startsAt < best.game.startsAt) best = t;
    }
    return best ? { game: best.game, lastEvent: best.live?.lastEvent ?? null } : null;
  }

  // Known start of the next game when it has not been created yet.
  nextGameAt(): number | null {
    return this.plannedNextAt;
  }

  // A scheduled or live game by id.
  game(id: string): Game | null {
    return this.tracked.get(id)?.game ?? null;
  }

  joinOpen(id: string): boolean {
    const t = this.tracked.get(id);
    return !!t && !t.closed && t.game.status === 'scheduled' && this.clock.now() < t.game.startsAt;
  }

  // The caller's place in a live game, from memory (the database lags a little).
  livePlayer(gameId: string, userId: string): { me: MyPlayer; answers: Record<number, number> } | null {
    const p = this.tracked.get(gameId)?.live?.players.get(userId);
    if (!p) return null;
    return {
      me: { status: p.status, wallet: p.wallet, outQuestion: p.outQuestion, outReason: p.outReason },
      answers: { ...p.answers },
    };
  }

  isLive(gameId: string): boolean {
    return !!this.tracked.get(gameId)?.live;
  }

  // ---------- creating ----------

  async createGame(input: NewGame): Promise<Game> {
    const total = input.totalQuestions ?? this.tuning.totalQuestions;
    const seconds = input.secondsPerQuestion ?? this.tuning.secondsPerQuestion;
    const chainRef = await this.chain.createGame(input.entryLamports, input.startsAt);
    const { questions, source } = await this.questions.make(total, input.topic ?? this.defaultTopic);

    const game: Game = {
      id: crypto.randomUUID(),
      status: 'scheduled',
      startsAt: input.startsAt,
      entryLamports: input.entryLamports,
      potLamports: 0,
      playersCount: 0,
      totalQuestions: total,
      secondsPerQuestion: seconds,
      chainRef,
      settleSignature: null,
      winnersCount: 0,
      payoutLamports: 0,
      refunded: false,
      finishedEvent: null,
      introAudioUrl: null,
    };
    await this.store.insertGame(game);
    await this.store.insertQuestions(game.id, questions);
    this.track({ game, live: null, closed: false, moneyMoved: false });
    log.info(
      `game ${game.id} created: ${total} questions from ${source}, entry ${game.entryLamports} lamports, ` +
        `starts ${new Date(game.startsAt).toISOString()}`,
    );
    // The voice takes a while; the game is already joinable. Whatever is ready at the
    // start is used, the rest stays silent.
    void this.makeAudio(game, questions).catch((e) => log.warn(`game ${game.id}: audio failed`, e));
    this.notifier?.scheduled(game);
    return game;
  }

  private async makeAudio(game: Game, questions: Question[]): Promise<void> {
    if (!this.voice.enabled) return;
    const jobs: (() => Promise<void>)[] = [
      async () => {
        const url = await this.voice.say(
          hostLines.intro(game.totalQuestions, game.secondsPerQuestion),
          `${game.id}/intro.mp3`,
        );
        if (url) {
          game.introAudioUrl = url;
          await this.store.updateGame(game.id, { introAudioUrl: url });
        }
      },
    ];
    for (const q of questions) {
      jobs.push(async () => {
        const url = await this.voice.say(hostLines.question(q.n, q.text), `${game.id}/q${q.n}.mp3`);
        if (url) await this.store.setQuestionAudio(game.id, q.n, { audioUrl: url });
      });
      jobs.push(async () => {
        const answer = q.options[q.correct] ?? '';
        const url = await this.voice.say(hostLines.reveal(answer), `${game.id}/r${q.n}.mp3`);
        if (url) await this.store.setQuestionAudio(game.id, q.n, { revealAudioUrl: url });
      });
    }
    await mapLimit(jobs, VOICE_CONCURRENCY, (job) =>
      job().catch((e) => log.warn(`game ${game.id}: audio job failed`, e)),
    );
    log.info(`game ${game.id}: audio ready`);
  }

  private track(t: Tracked): void {
    this.tracked.set(t.game.id, t);
    void this.clock.sleepUntil(t.game.startsAt).then(() => this.run(t.game.id));
    this.remind(t, 5 * 60_000, (game) => this.notifier?.startingSoon(game));
    this.remind(t, 60_000, (game) => this.notifier?.startingNow(game));
  }

  // Calls `tell` that long before the start, if the game is still waiting then.
  // A game created closer to its start than that simply skips the reminder.
  private remind(t: Tracked, before: number, tell: (game: Game) => void): void {
    if (!this.notifier) return;
    const at = t.game.startsAt - before;
    if (at <= this.clock.now()) return;
    void this.clock.sleepUntil(at).then(() => {
      const still = this.tracked.get(t.game.id);
      if (this.stopped || !still || still.closed || still.game.status !== 'scheduled') return;
      tell(still.game);
    });
  }

  // With AUTO_SCHEDULE_MINUTES set there is always one upcoming game.
  private async keepOneUpcoming(): Promise<void> {
    const minutes = this.tuning.autoScheduleMinutes;
    if (minutes === null || this.stopped) return;
    const hasUpcoming = [...this.tracked.values()].some((t) => t.game.status === 'scheduled' && !t.closed);
    if (hasUpcoming) {
      this.plannedNextAt = null;
      return;
    }
    // After a game: the time already announced in its `finished` event. On boot: from now.
    this.plannedNextAt ??= this.clock.now() + minutes * 60_000;
    const at = Math.max(this.plannedNextAt, this.clock.now() + 5_000);
    try {
      await this.createGame({ startsAt: at, entryLamports: this.tuning.autoEntryLamports });
      this.plannedNextAt = null;
    } catch (e) {
      log.loud('auto-schedule: could not create the next game, trying again in a minute', e);
      void this.clock.sleepUntil(this.clock.now() + 60_000).then(() => this.keepOneUpcoming());
    }
  }

  // ---------- joining and leaving ----------

  // Adds a verified player. Throws game_started when the doors are closed.
  async addPlayer(player: Player, handle: string): Promise<Game> {
    return this.locks.run(player.gameId, async () => {
      const t = this.tracked.get(player.gameId);
      if (!t || !this.joinOpen(player.gameId)) throw new ApiFail('game_started', 'The game has already started.');
      await this.store.upsertPlayer(player);
      await this.recount(t);
      this.lobby(t, { handle, at: player.joinedAt });
      this.notifier?.joined(t.game, player.userId, handle);
      return t.game;
    });
  }

  // Marks a player as gone before the start. Throws game_started when it is too late.
  async removePlayer(gameId: string, userId: string): Promise<Game> {
    return this.locks.run(gameId, async () => {
      const t = this.tracked.get(gameId);
      if (!t || !this.joinOpen(gameId)) throw new ApiFail('game_started', 'The game has already started.');
      await this.store.updatePlayers(gameId, [userId], { status: 'left' });
      await this.recount(t);
      this.lobby(t, null);
      return t.game;
    });
  }

  private async recount(t: Tracked): Promise<void> {
    const count = await this.store.countPlayers(t.game.id);
    t.game.playersCount = count;
    t.game.potLamports = count * t.game.entryLamports;
    await this.store.updateGame(t.game.id, { playersCount: count, potLamports: t.game.potLamports });
  }

  private lobby(t: Tracked, joined: { handle: string; at: number } | null): void {
    void this.broadcaster.send(t.game.id, {
      type: 'lobby',
      playersCount: t.game.playersCount,
      potLamports: t.game.potLamports,
      joined,
    });
  }

  // ---------- answering ----------

  // Synchronous on purpose: the check is against memory and the database write does not
  // hold the player up.
  submitAnswer(gameId: string, userId: string, n: number, choice: number): void {
    const t = this.tracked.get(gameId);
    if (!t) {
      if (this.ended.has(gameId)) throw new ApiFail('too_late', 'The game is over.');
      throw new ApiFail('not_found', 'No such game.');
    }
    const live = t.live;
    if (!live) throw new ApiFail('bad_request', 'The game has not started yet.');
    const player = live.players.get(userId);
    const now = this.clock.now();
    const verdict = judgeAnswer({
      playerStatus: player?.status ?? null,
      current: live.current,
      lastAsked: live.lastAsked,
      total: t.game.totalQuestions,
      n,
      choice,
      now,
      graceMs: this.tuning.answerGraceMs,
      alreadyAnswered: live.current?.answers.has(userId) ?? false,
    });
    switch (verdict) {
      case 'ok':
        break;
      case 'bad_request':
        throw new ApiFail('bad_request', 'n must be a question that was asked and choice 0-3.');
      case 'not_joined':
        throw new ApiFail('not_joined', 'You are not in this game.');
      case 'out':
        throw new ApiFail('out', 'You are out of this game.');
      case 'too_late':
        throw new ApiFail('too_late', 'Time is up for this question.');
      case 'already_answered':
        throw new ApiFail('already_answered', 'You already answered this question.');
    }
    live.current?.answers.set(userId, choice);
    if (player) player.answers[n] = choice;
    void this.store
      .insertAnswer({ gameId, n, userId, choice, answeredAt: now })
      .catch((e) => log.error(`game ${gameId}: saving an answer failed`, e));
  }

  // ---------- the loop ----------

  private async run(id: string): Promise<void> {
    const t = this.tracked.get(id);
    if (!t || this.stopped || t.closed || t.game.status !== 'scheduled') return;
    t.closed = true; // synchronously, before any await: joins stop here
    try {
      await this.play(t);
    } catch (e) {
      log.loud(`game ${id} crashed`, e);
      if (t.moneyMoved) {
        log.loud(`game ${id}: money already moved before the crash, NOT refunding - check it by hand`);
        await this.store
          .updateGame(id, { status: t.game.finishedEvent ? 'finished' : 'cancelled' })
          .catch((e2) => log.error(`game ${id}: could not close it`, e2));
      } else {
        await this.cancel(t, 'the game crashed').catch((e2) => log.loud(`game ${id}: cancel failed`, e2));
      }
    } finally {
      this.tracked.delete(id);
      this.ended.add(id);
    }
    await this.keepOneUpcoming();
  }

  private emit(t: Tracked, event: GameEvent): void {
    if (t.live) t.live.lastEvent = event;
    void this.broadcaster.send(t.game.id, event);
  }

  private async play(t: Tracked): Promise<void> {
    const { store, clock, tuning } = this;
    const g = t.game;

    // Behind the lock, so a join that was half-way through is either in or refused.
    const players = await this.locks.run(g.id, async () =>
      (await store.getPlayers(g.id)).filter((p) => p.status === 'in'),
    );
    const [fresh, questions] = await Promise.all([store.getGame(g.id), store.getQuestions(g.id)]);
    if (fresh) g.introAudioUrl = fresh.introAudioUrl;
    g.playersCount = players.length;
    g.potLamports = players.length * g.entryLamports;

    if (players.length < tuning.minPlayers) {
      log.info(`game ${g.id}: ${players.length} players, need ${tuning.minPlayers} - cancelled`);
      return this.cancel(t, 'not enough players', players);
    }
    if (questions.length < g.totalQuestions) {
      log.loud(`game ${g.id}: only ${questions.length} of ${g.totalQuestions} questions stored - cancelled`);
      return this.cancel(t, 'questions are missing', players);
    }

    const handles = new Map<string, string>();
    try {
      for (const p of await store.getProfiles(players.map((p) => p.userId))) handles.set(p.id, p.handle);
    } catch (e) {
      log.warn(`game ${g.id}: could not load handles`, e);
    }

    const live: LiveState = { players: new Map(), current: null, lastAsked: 0, lastEvent: null };
    for (const p of players) {
      live.players.set(p.userId, {
        userId: p.userId,
        wallet: p.wallet,
        handle: handles.get(p.userId) ?? 'player',
        status: 'in',
        outQuestion: null,
        outReason: null,
        correctCount: 0,
        answers: {},
      });
    }
    t.live = live;
    g.status = 'live';
    await store.updateGame(g.id, {
      status: 'live',
      playersCount: g.playersCount,
      potLamports: g.potLamports,
    });

    const firstQuestionAt = clock.now() + tuning.introMs;
    const starting: StartingEvent = {
      type: 'starting',
      firstQuestionAt,
      introAudioUrl: g.introAudioUrl,
      playersCount: g.playersCount,
      potLamports: g.potLamports,
    };
    this.emit(t, starting);
    log.info(`game ${g.id}: live with ${g.playersCount} players, pot ${g.potLamports}`);
    await clock.sleepUntil(firstQuestionAt);

    let inIds = players.map((p) => p.userId);
    const total = g.totalQuestions;
    for (let n = 1; n <= total; n++) {
      const q = questions[n - 1] as Question;
      const askedAt = clock.now();
      const deadline = askedAt + g.secondsPerQuestion * 1000;
      const open = { n, deadline, answers: new Map<string, number>() };
      live.current = open;
      live.lastAsked = n;
      const question: QuestionEvent = {
        type: 'question',
        n,
        total,
        text: q.text,
        options: q.options,
        audioUrl: q.audioUrl,
        askedAt,
        deadline,
        playersLeft: inIds.length,
        potLamports: g.potLamports,
      };
      this.emit(t, question);

      await clock.sleepUntil(deadline + tuning.answerGraceMs);
      live.current = null; // closed: nothing gets in after this line

      const outcome = computeReveal(inIds, open.answers, q.correct);
      for (const o of outcome.out) {
        const p = live.players.get(o.userId);
        if (p) Object.assign(p, { status: 'out', outQuestion: n, outReason: o.reason });
      }
      for (const id of outcome.survivors) {
        const p = live.players.get(id);
        if (p) p.correctCount += 1;
      }
      inIds = outcome.survivors;

      const last = n === total || inIds.length === 0;
      const nextAt = last ? null : clock.now() + tuning.revealMs;
      const reveal: RevealEvent = {
        type: 'reveal',
        n,
        total,
        correct: q.correct,
        explanation: q.explanation,
        topic: q.topic,
        audioUrl: q.revealAudioUrl,
        wentOut: outcome.out.length,
        playersLeft: inIds.length,
        nextAt,
      };
      this.emit(t, reveal);

      // After the broadcast: the players should not wait on the database.
      for (const reason of ['wrong', 'slow'] as const) {
        const ids = outcome.out.filter((o) => o.reason === reason).map((o) => o.userId);
        await store
          .updatePlayers(g.id, ids, { status: 'out', outQuestion: n, outReason: reason })
          .catch((e) => log.error(`game ${g.id}: saving who went out on ${n} failed`, e));
      }

      if (nextAt === null) break;
      await clock.sleepUntil(nextAt);
    }

    await this.finish(t, live, inIds);
  }

  private async finish(t: Tracked, live: LiveState, survivors: string[]): Promise<void> {
    const { store, clock, chain } = this;
    const g = t.game;
    const everyone = [...live.players.values()];
    const fallen = everyone
      .filter((p) => p.status === 'out' && p.outQuestion !== null)
      .map((p) => ({ userId: p.userId, outQuestion: p.outQuestion as number }));
    const ending = decideEnding(survivors, g.potLamports, fallen);
    // Leave the last reveal on screen while the money moves.
    const showUntil = clock.now() + this.tuning.revealMs;

    t.moneyMoved = true;
    let signature: string | null = null;
    const pay = (async () => {
      try {
        if (ending.kind === 'refund') {
          signature = await chain.refundAll(g, everyone.map((p) => p.wallet));
        } else {
          const wallets = ending.winners.map((id) => live.players.get(id)?.wallet).filter((w) => w !== undefined);
          signature = await chain.settle(g, wallets);
        }
      } catch (e) {
        log.loud(
          `game ${g.id}: ${ending.kind === 'refund' ? 'REFUND' : 'PAYOUT'} FAILED - pay by hand. ` +
            `pot ${g.potLamports}, ${ending.kind === 'settle' ? `winners ${ending.winners.join(',')}` : 'refund everyone'}`,
          e,
        );
      }
    })();
    const line =
      ending.kind === 'refund' ? hostLines.noWinners() : hostLines.winners(ending.winners.length, g.potLamports);
    const audio = withTimeout(this.voice.say(line, `${g.id}/final.mp3`), FINAL_VOICE_TIMEOUT_MS, null);
    const [, audioUrl] = await Promise.all([pay, audio, clock.sleepUntil(showUntil)]);

    const winners = ending.kind === 'settle' ? ending.winners : [];
    const perWinner = ending.kind === 'settle' ? ending.payout.perWinner : 0;
    for (const id of winners) {
      const p = live.players.get(id);
      if (p) p.status = 'winner';
    }
    g.status = 'finished';
    g.settleSignature = signature;
    g.winnersCount = winners.length;
    g.payoutLamports = perWinner;
    g.refunded = ending.kind === 'refund';

    const finished: FinishedEvent = {
      type: 'finished',
      playersCount: g.playersCount,
      potLamports: g.potLamports,
      winnersCount: winners.length,
      payoutLamports: perWinner,
      refunded: g.refunded,
      claimRefund: g.refunded && this.chain.playersClaimRefunds && g.playersCount > 0,
      signature,
      winners: winners.slice(0, WINNERS_IN_EVENT).map((id) => ({
        userId: id,
        handle: live.players.get(id)?.handle ?? 'player',
      })),
      audioUrl,
      nextGameAt: this.planNext(g.id),
    };
    g.finishedEvent = finished;

    // Saved before the broadcast so GET /games/:id/result answers as soon as the app asks.
    const saves: [string, Promise<void>][] = [
      ['winners', store.updatePlayers(g.id, winners, { status: 'winner' })],
      [
        'results',
        store.insertResults(
          everyone.map((p) => ({
            gameId: g.id,
            userId: p.userId,
            wonLamports: p.status === 'winner' ? perWinner : 0,
            correctCount: p.correctCount,
          })),
        ),
      ],
      [
        'game',
        store.updateGame(g.id, {
          status: 'finished',
          settleSignature: signature,
          winnersCount: g.winnersCount,
          payoutLamports: g.payoutLamports,
          refunded: g.refunded,
          finishedEvent: finished,
        }),
      ],
    ];
    for (const [what, p] of saves) {
      await p.catch((e) => log.loud(`game ${g.id}: saving ${what} failed`, e));
    }

    this.emit(t, finished);
    this.notifier?.finished(g, finished, winners);
    log.info(
      `game ${g.id}: finished, ${winners.length} winners, ${perWinner} lamports each, ` +
        `refunded=${g.refunded}, signature=${signature}`,
    );
  }

  // Cancels a game that did not (or could not) run and gives every entry back.
  private async cancel(t: Tracked, reason: string, known?: Player[]): Promise<void> {
    const g = t.game;
    const players = known ?? (await this.store.getPlayers(g.id)).filter((p) => p.status !== 'left');
    t.moneyMoved = true;
    let signature: string | null = null;
    try {
      signature = await this.chain.refundAll(g, players.map((p) => p.wallet));
    } catch (e) {
      log.loud(
        `game ${g.id}: REFUND FAILED after cancel (${reason}) - refund by hand: ` +
          players.map((p) => p.wallet).join(','),
        e,
      );
    }
    g.status = 'cancelled';
    g.refunded = true;
    g.settleSignature = signature;
    g.playersCount = players.length;
    g.potLamports = players.length * g.entryLamports;
    const finished: FinishedEvent = {
      type: 'finished',
      playersCount: g.playersCount,
      potLamports: g.potLamports,
      winnersCount: 0,
      payoutLamports: 0,
      refunded: true,
      claimRefund: this.chain.playersClaimRefunds && g.playersCount > 0,
      signature,
      winners: [],
      audioUrl: null,
      nextGameAt: this.planNext(g.id),
    };
    g.finishedEvent = finished;
    await this.store.updateGame(g.id, {
      status: 'cancelled',
      refunded: true,
      settleSignature: signature,
      playersCount: g.playersCount,
      potLamports: g.potLamports,
      finishedEvent: finished,
    });
    this.emit(t, finished);
    this.notifier?.finished(g, finished, []);
    log.info(`game ${g.id}: cancelled (${reason}), ${players.length} refunds, signature=${signature}`);
  }

  // When the game after `endingId` starts, if that is known.
  private planNext(endingId: string): number | null {
    let soonest: number | null = null;
    for (const t of this.tracked.values()) {
      if (t.game.id === endingId || t.game.status !== 'scheduled' || t.closed) continue;
      if (soonest === null || t.game.startsAt < soonest) soonest = t.game.startsAt;
    }
    if (soonest !== null) return soonest;
    const minutes = this.tuning.autoScheduleMinutes;
    if (minutes === null) return null;
    this.plannedNextAt = this.clock.now() + minutes * 60_000;
    return this.plannedNextAt;
  }
}
