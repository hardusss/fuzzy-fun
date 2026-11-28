// Decides who is told what, and when. The engine reports what happened in a game;
// this turns it into notifications. Nothing here may slow the game down or break it:
// every method returns at once and failures are only logged.

import { formatSol } from '../agent/lines';
import type { Game, Store } from '../db/types';
import { log } from '../lib/log';
import type { FinishedEvent } from '../protocol';
import type { PushMessage, PushSender } from './fcm';

export interface GameNotifier {
  // A new game can be joined.
  scheduled(game: Game): void;
  // Five minutes to go.
  startingSoon(game: Game): void;
  // One minute to go.
  startingNow(game: Game): void;
  // `userId` joined; `game` already counts them.
  joined(game: Game, userId: string, handle: string): void;
  // The game ended. `winnerIds` is empty when every entry goes back.
  finished(game: Game, finished: FinishedEvent, winnerIds: string[]): void;
}

// The texts. Also listed in docs/COPY.md under "Notifications".
export const pushTexts = {
  newTitle: 'New game is open',
  newBody: 'Entry {entry} SOL. Starts in {minutes} min.',
  soonTitle: 'Game starts in 5 minutes',
  soonBody: 'The pot is {pot} SOL. {count} players are in.',
  nowTitle: 'Starts in 1 minute',
  nowBody: 'Open fuzzy.fun now. The pot is {pot} SOL.',
  joinedTitle: '{pot} SOL in the pot · {count} players',
  joinedOne: '@{handle} joined',
  joinedMany: '@{handle} and {more} more joined',
  wonTitle: 'You won {amount} SOL',
  wonBody: 'It is already in your wallet.',
  refundTitle: 'Nobody won this one',
  refundSent: 'Your {entry} SOL is back in your wallet.',
  refundClaim: 'Open fuzzy.fun to take your {entry} SOL back.',
} as const;

function fill(text: string, vars: Record<string, string | number>): string {
  return text.replace(/\{(\w+)\}/g, (match, key: string) => (key in vars ? String(vars[key]) : match));
}

// "@a joined" pushes for one game go out at most this often; joins in between are
// rolled into the next one.
export const JOIN_PUSH_INTERVAL_MS = 60_000;

interface JoinBatch {
  // Handles and user ids that joined since the last push.
  handles: string[];
  joiners: Set<string>;
  lastSentAt: number;
  timer: ReturnType<typeof setTimeout> | null;
}

export class PushNotifier implements GameNotifier {
  private readonly joins = new Map<string, JoinBatch>();

  constructor(
    private readonly store: Store,
    private readonly sender: PushSender,
    private readonly now: () => number = Date.now,
    // Returns the freshest copy of a game, so a delayed push shows current numbers.
    private readonly latest: (gameId: string) => Game | null = () => null,
  ) {}

  scheduled(game: Game): void {
    const minutes = Math.max(1, Math.round((game.startsAt - this.now()) / 60_000));
    this.toEveryone({
      title: pushTexts.newTitle,
      body: fill(pushTexts.newBody, { entry: formatSol(game.entryLamports), minutes }),
      data: { kind: 'new_game', gameId: game.id },
      tag: `game:${game.id}`,
    });
  }

  startingSoon(game: Game): void {
    this.toEveryone({
      title: pushTexts.soonTitle,
      body: fill(pushTexts.soonBody, { pot: formatSol(game.potLamports), count: game.playersCount }),
      data: { kind: 'starting_soon', gameId: game.id },
      tag: `game:${game.id}`,
    });
  }

  startingNow(game: Game): void {
    this.toPlayers(game.id, null, {
      title: pushTexts.nowTitle,
      body: fill(pushTexts.nowBody, { pot: formatSol(game.potLamports) }),
      data: { kind: 'starting_now', gameId: game.id },
      tag: `game:${game.id}`,
    });
  }

  joined(game: Game, userId: string, handle: string): void {
    let batch = this.joins.get(game.id);
    if (!batch) {
      batch = { handles: [], joiners: new Set(), lastSentAt: Number.NEGATIVE_INFINITY, timer: null };
      this.joins.set(game.id, batch);
    }
    batch.handles.push(handle);
    batch.joiners.add(userId);
    if (batch.timer) return; // a push is already on its way and will include this one

    const wait = Math.max(0, batch.lastSentAt + JOIN_PUSH_INTERVAL_MS - this.now());
    batch.timer = setTimeout(() => this.flushJoins(game.id, game), wait);
  }

  private flushJoins(gameId: string, fallback: Game): void {
    const batch = this.joins.get(gameId);
    if (!batch) return;
    batch.timer = null;
    const handles = batch.handles.splice(0);
    const joiners = new Set(batch.joiners);
    batch.joiners.clear();
    batch.lastSentAt = this.now();
    if (handles.length === 0) return;

    const game = this.latest(gameId) ?? fallback;
    // Joins stop mattering once the game runs.
    if (game.status !== 'scheduled') return;

    const first = handles[0] as string;
    this.toPlayers(gameId, joiners, {
      title: fill(pushTexts.joinedTitle, { pot: formatSol(game.potLamports), count: game.playersCount }),
      body:
        handles.length === 1
          ? fill(pushTexts.joinedOne, { handle: first })
          : fill(pushTexts.joinedMany, { handle: first, more: handles.length - 1 }),
      data: { kind: 'joined', gameId },
      tag: `joined:${gameId}`,
    });
  }

  finished(game: Game, finished: FinishedEvent, winnerIds: string[]): void {
    const batch = this.joins.get(game.id);
    if (batch?.timer) clearTimeout(batch.timer);
    this.joins.delete(game.id);

    if (finished.refunded) {
      if (finished.playersCount === 0) return;
      const entry = formatSol(game.entryLamports);
      this.toPlayers(game.id, null, {
        title: pushTexts.refundTitle,
        body: fill(finished.claimRefund ? pushTexts.refundClaim : pushTexts.refundSent, { entry }),
        data: { kind: 'refund', gameId: game.id },
        tag: `game:${game.id}`,
      });
      return;
    }
    // A payout that did not go through is not announced as a win.
    if (winnerIds.length === 0 || finished.signature === null) return;
    this.deliver(() => this.store.pushTokens(winnerIds), {
      title: fill(pushTexts.wonTitle, { amount: formatSol(finished.payoutLamports) }),
      body: pushTexts.wonBody,
      data: { kind: 'won', gameId: game.id },
      tag: `game:${game.id}`,
    });
  }

  private toEveryone(message: PushMessage): void {
    this.deliver(() => this.store.pushTokens(null), message);
  }

  // Players still in the game, minus `except`.
  private toPlayers(gameId: string, except: Set<string> | null, message: PushMessage): void {
    this.deliver(async () => {
      const players = (await this.store.getPlayers(gameId)).filter((p) => p.status !== 'left');
      const ids = players.map((p) => p.userId).filter((id) => !except?.has(id));
      return ids.length ? this.store.pushTokens(ids) : [];
    }, message);
  }

  private deliver(tokens: () => Promise<string[]>, message: PushMessage): void {
    void (async () => {
      try {
        const list = await tokens();
        if (list.length === 0) return;
        const dead = await this.sender.send(list, message);
        log.info(`push "${message.data.kind}" sent to ${list.length - dead.length} devices`);
        for (const token of dead) await this.store.deletePushToken(token).catch(() => {});
      } catch (e) {
        log.warn(`push "${message.data.kind}" failed`, e);
      }
    })();
  }
}
