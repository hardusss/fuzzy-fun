import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useGame } from '@/features/game/store';
import { serverNow, syncClock } from '@/lib/time';

// How often the app asks the server for the current game. Realtime carries the live
// events; this catches new games and anything missed while the socket was down.
const POLL_IDLE_MS = 20_000;
const POLL_LIVE_MS = 5_000;

// Keeps the game store in step with the server while a signed-in screen is mounted.
export function useGameSync(): void {
  const refresh = useGame((s) => s.refresh);
  const live = useGame((s) => s.game?.status === 'live');

  useEffect(() => {
    syncClock().finally(refresh);
  }, [refresh]);

  useEffect(() => {
    const id = setInterval(refresh, live ? POLL_LIVE_MS : POLL_IDLE_MS);
    return () => clearInterval(id);
  }, [refresh, live]);

  // Ask again right at the start time, in case the "starting" event was missed.
  const startsAt = useGame((s) => (s.game?.status === 'scheduled' ? s.game.startsAt : null));
  useEffect(() => {
    if (startsAt === null) return;
    const delay = startsAt - serverNow() + 700;
    if (delay <= 0 || delay > 6 * 60 * 60 * 1000) return;
    const id = setTimeout(refresh, delay);
    return () => clearTimeout(id);
  }, [startsAt, refresh]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        syncClock().finally(refresh);
      } else {
        useGame.getState().markLeftApp();
      }
    });
    return () => sub.remove();
  }, [refresh]);
}
