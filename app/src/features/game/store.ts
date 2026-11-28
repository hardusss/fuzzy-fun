import type { RealtimeChannel } from '@supabase/supabase-js';
import { create } from 'zustand';
import { api, ApiError } from '@/lib/api';
import { supabase } from '@/lib/supabase';
import { serverNow } from '@/lib/time';
import {
  gameChannel,
  type CurrentGameResponse,
  type FinishedEvent,
  type GameEvent,
  type GameEventType,
  type GameSummary,
  type MyPlayer,
  type QuestionEvent,
  type RevealEvent,
  type StartingEvent,
} from '@/types/protocol';

export type Phase = 'none' | 'lobby' | 'starting' | 'question' | 'reveal' | 'finished';

export interface FeedItem {
  handle: string;
  at: number;
}

interface GameState {
  // True until the first answer from the server.
  loading: boolean;
  offline: boolean;

  game: GameSummary | null;
  me: MyPlayer | null;
  nextGameAt: number | null;

  phase: Phase;
  starting: StartingEvent | null;
  question: QuestionEvent | null;
  reveal: RevealEvent | null;
  finished: FinishedEvent | null;

  // The caller's picks by question number.
  answers: Record<number, number>;
  // True when the app went to the background while a question was open.
  leftAppDuring: number | null;
  // How many players were out before the caller, for "you outlasted N%".
  outBeforeMe: number | null;
  // The question and reveal the caller went out on, for the "You are out" screen.
  outAt: { question: QuestionEvent | null; reveal: RevealEvent } | null;
  // Last players who joined, newest first.
  feed: FeedItem[];
  // The user closed this game's screen; do not push them back into it.
  dismissedGameId: string | null;

  refresh: () => Promise<void>;
  applySnapshot: (snapshot: Pick<CurrentGameResponse, 'game' | 'me'>) => void;
  applyEvent: (event: GameEvent) => void;
  answer: (choice: number) => Promise<void>;
  markLeftApp: () => void;
  dismiss: (gameId: string) => void;
  reset: () => void;
}

const EVENT_TYPES: GameEventType[] = ['lobby', 'starting', 'question', 'reveal', 'finished'];
const FEED_SIZE = 3;

const emptyLive = {
  phase: 'none' as Phase,
  starting: null,
  question: null,
  reveal: null,
  finished: null,
  answers: {},
  leftAppDuring: null,
  outBeforeMe: null,
  outAt: null,
  feed: [],
};

let channel: RealtimeChannel | null = null;
let channelGameId: string | null = null;

function phaseOf(game: GameSummary | null): Phase {
  if (!game) return 'none';
  if (game.status === 'finished' || game.status === 'cancelled') return 'finished';
  return 'lobby';
}

export const useGame = create<GameState>((set, get) => {
  // One Realtime channel per game; switching games replaces it.
  function subscribe(gameId: string | null) {
    if (gameId === channelGameId) return;
    if (channel) supabase.removeChannel(channel);
    channel = null;
    channelGameId = gameId;
    if (!gameId) return;

    let next = supabase.channel(gameChannel(gameId));
    for (const type of EVENT_TYPES) {
      next = next.on('broadcast', { event: type }, ({ payload }) => {
        get().applyEvent({ ...(payload as GameEvent), type } as GameEvent);
      });
    }
    channel = next.subscribe((status) => {
      // After a reconnect something may have been missed.
      if (status === 'SUBSCRIBED' && get().game?.status === 'live') get().refresh();
    });
  }

  return {
    loading: true,
    offline: false,
    game: null,
    me: null,
    nextGameAt: null,
    dismissedGameId: null,
    ...emptyLive,

    refresh: async () => {
      try {
        const data = await api.currentGame();
        const previous = get();
        const sameGame = data.game?.id === previous.game?.id;

        // The app marks the player out the moment a reveal arrives; a response that was
        // already on its way must not put them back in.
        const keepOut = sameGame && previous.me?.status === 'out' && data.me?.status === 'in';

        set({
          loading: false,
          offline: false,
          game: data.game,
          me: keepOut ? previous.me : data.me,
          nextGameAt: data.nextGameAt,
          ...(sameGame ? {} : emptyLive),
          ...(sameGame ? {} : { phase: phaseOf(data.game) }),
          answers: { ...(sameGame ? previous.answers : {}), ...data.myAnswers },
        });

        subscribe(data.game?.id ?? null);
        if (data.lastEvent) get().applyEvent(data.lastEvent);
        else if (sameGame && data.game && previous.phase === 'none') set({ phase: phaseOf(data.game) });
      } catch (error) {
        set({ loading: false, offline: error instanceof ApiError && error.code === 'offline' });
      }
    },

    applySnapshot: ({ game, me }) => {
      set({ game, me, phase: get().phase === 'none' ? phaseOf(game) : get().phase });
      subscribe(game?.id ?? null);
    },

    applyEvent: (event) => {
      const state = get();
      const game = state.game;
      if (!game) return;

      switch (event.type) {
        case 'lobby': {
          const feed = event.joined
            ? [event.joined, ...state.feed.filter((f) => f.handle !== event.joined!.handle)].slice(0, FEED_SIZE)
            : state.feed;
          set({
            game: { ...game, playersCount: event.playersCount, potLamports: event.potLamports },
            feed,
          });
          break;
        }

        case 'starting':
          set({
            phase: 'starting',
            starting: event,
            game: { ...game, status: 'live', playersCount: event.playersCount, potLamports: event.potLamports },
          });
          break;

        case 'question':
          // A repeated or older event must not reopen a question that was revealed.
          if (state.reveal && state.reveal.n >= event.n) break;
          set({
            phase: 'question',
            question: event,
            reveal: null,
            game: { ...game, status: 'live', potLamports: event.potLamports },
          });
          break;

        case 'reveal': {
          if (state.reveal?.n === event.n) break;
          let me = state.me;
          let outBeforeMe = state.outBeforeMe;
          let outAt = state.outAt;
          if (me?.status === 'in') {
            const pick = state.answers[event.n];
            if (pick !== event.correct) {
              me = {
                ...me,
                status: 'out',
                outQuestion: event.n,
                outReason: pick === undefined ? 'slow' : 'wrong',
              };
              // Everyone who was already gone when this question was asked.
              outBeforeMe = Math.max(0, game.playersCount - (event.playersLeft + event.wentOut));
              outAt = { question: state.question?.n === event.n ? state.question : null, reveal: event };
            }
          }
          set({ phase: 'reveal', reveal: event, me, outBeforeMe, outAt, game: { ...game, status: 'live' } });
          break;
        }

        case 'finished': {
          let me = state.me;
          if (me?.status === 'in' && !event.refunded && event.winnersCount > 0) {
            me = { ...me, status: 'winner' };
          }
          set({
            phase: 'finished',
            finished: event,
            me,
            nextGameAt: event.nextGameAt ?? state.nextGameAt,
            game: {
              ...game,
              status: 'finished',
              playersCount: event.playersCount,
              potLamports: event.potLamports,
            },
          });
          break;
        }
      }
    },

    answer: async (choice) => {
      const { game, question, answers, me } = get();
      if (!game || !question || me?.status !== 'in') return;
      if (answers[question.n] !== undefined) return;
      if (serverNow() >= question.deadline) return;

      // Lock the pick in at once; the server gets it in the background.
      set({ answers: { ...answers, [question.n]: choice } });
      try {
        await api.answer({ gameId: game.id, n: question.n, choice });
      } catch (error) {
        // "already_answered" means an earlier try got through.
        if (error instanceof ApiError && error.code === 'already_answered') return;
        // One more try while the question is still open.
        if (serverNow() < question.deadline - 300) {
          try {
            await api.answer({ gameId: game.id, n: question.n, choice });
            return;
          } catch {
            // Falls through: the reveal will show what the server counted.
          }
        }
      }
    },

    markLeftApp: () => {
      const { phase, question, answers, me } = get();
      if (phase === 'question' && question && me?.status === 'in' && answers[question.n] === undefined) {
        set({ leftAppDuring: question.n });
      }
    },

    dismiss: (gameId) => set({ dismissedGameId: gameId }),

    reset: () => {
      subscribe(null);
      set({ loading: true, offline: false, game: null, me: null, nextGameAt: null, dismissedGameId: null, ...emptyLive });
    },
  };
});
