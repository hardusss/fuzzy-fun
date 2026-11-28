import * as Notifications from 'expo-notifications';
import { api } from '@/lib/api';
import { useSettings } from '@/store/settings';

// The server sends to this channel (android.notification.channel_id in server/src/push/fcm.ts).
const CHANNEL_ID = 'default';

async function ensureChannel(): Promise<void> {
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: 'Games',
    importance: Notifications.AndroidImportance.HIGH,
  });
}

async function ensurePermission(): Promise<boolean> {
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  if (!current.canAskAgain) return false;
  return (await Notifications.requestPermissionsAsync()).granted;
}

async function save(token: string): Promise<void> {
  await api.pushToken({ token });
  useSettings.getState().setPushToken(token);
}

// Tells the server which device to notify. Safe to call on every start: it does nothing
// when notifications are switched off in the profile, were not allowed, or the build has
// no Firebase config (google-services.json). Returns true when the device is registered.
export async function registerForPush(): Promise<boolean> {
  if (!useSettings.getState().reminders) return false;
  try {
    await ensureChannel();
    if (!(await ensurePermission())) return false;
    const { data } = await Notifications.getDevicePushTokenAsync();
    if (typeof data !== 'string' || !data) return false;
    await save(data);
    return true;
  } catch (error) {
    if (__DEV__) console.log('[push] not registered:', error instanceof Error ? error.message : error);
    return false;
  }
}

// Stops notifications for this device: on sign-out and when the profile switch goes off.
export async function unregisterPush(): Promise<void> {
  const { pushToken, setPushToken } = useSettings.getState();
  if (!pushToken) return;
  setPushToken(null);
  await api.pushTokenRemove({ token: pushToken }).catch(() => {});
}

// Firebase replaces the token now and then; keep the server's copy current.
export function watchPushToken(): () => void {
  const subscription = Notifications.addPushTokenListener(({ data }) => {
    if (typeof data !== 'string' || !data) return;
    if (!useSettings.getState().reminders) return;
    save(data).catch(() => {});
  });
  return () => subscription.remove();
}
