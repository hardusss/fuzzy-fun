import * as Notifications from 'expo-notifications';
import { copy, t } from '@/lib/copy';
import { sol } from '@/lib/format';
import { useSettings } from '@/store/settings';
import type { GameSummary } from '@/types/protocol';

const MINUTES_BEFORE = 5;

// How a notification behaves when it arrives while the app is open.
Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    // "@someone joined" is already on screen in the lobby feed; no banner on top of it.
    const quiet = notification.request.content.data?.kind === 'joined';
    return {
      shouldShowBanner: !quiet,
      shouldShowList: !quiet,
      shouldPlaySound: !quiet,
      shouldSetBadge: false,
    };
  },
});

async function ensurePermission(): Promise<boolean> {
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  if (!current.canAskAgain) return false;
  return (await Notifications.requestPermissionsAsync()).granted;
}

async function cancelCurrent(): Promise<void> {
  const { reminderNotificationId, setReminder } = useSettings.getState();
  if (reminderNotificationId) {
    await Notifications.cancelScheduledNotificationAsync(reminderNotificationId).catch(() => {});
  }
  setReminder(null, null);
}

// Schedules a local notification 5 minutes before the game. Returns false when the
// user did not allow notifications.
export async function remindMe(game: GameSummary): Promise<boolean> {
  if (!(await ensurePermission())) return false;
  await cancelCurrent();

  // A registered device gets "starts in 5 minutes" from the server, with the pot and
  // player count of that moment. A local copy would only repeat it with stale numbers.
  if (useSettings.getState().pushToken) {
    useSettings.getState().setReminder(game.id, null);
    return true;
  }

  const fireAt = Math.max(Date.now() + 5_000, game.startsAt - MINUTES_BEFORE * 60_000);
  const id = await Notifications.scheduleNotificationAsync({
    content: {
      title: copy.notifications.soonTitle,
      body: t(copy.notifications.soonBody, { pot: sol(game.potLamports), count: game.playersCount }),
    },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.DATE, date: new Date(fireAt) },
  });
  useSettings.getState().setReminder(game.id, id);
  return true;
}

export async function cancelReminder(): Promise<void> {
  await cancelCurrent();
}

// "Remind me" before any game is scheduled: remember the wish, and schedule the
// notification as soon as a game shows up.
export const PENDING = 'pending';

export async function remindWhenScheduled(): Promise<boolean> {
  if (!(await ensurePermission())) return false;
  await cancelCurrent();
  useSettings.getState().setReminder(PENDING, null);
  return true;
}

export async function fulfilPendingReminder(game: GameSummary | null): Promise<void> {
  const { reminderGameId, reminders } = useSettings.getState();
  if (!game || game.status !== 'scheduled' || !reminders) return;
  if (reminderGameId === PENDING) await remindMe(game);
}
