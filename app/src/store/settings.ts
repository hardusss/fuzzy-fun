import AsyncStorage from '@react-native-async-storage/async-storage';
import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';

interface WalletInfo {
  // base58 public key
  address: string;
  // Lets the wallet app skip the approval dialog next time.
  authToken: string;
}

interface SettingsState {
  sound: boolean;
  reminders: boolean;
  wallet: WalletInfo | null;
  // The game a "starts in 5 minutes" notification is scheduled for.
  reminderGameId: string | null;
  reminderNotificationId: string | null;
  // This device's push token as the server knows it. Null = the server does not notify it.
  pushToken: string | null;

  setSound: (on: boolean) => void;
  setReminders: (on: boolean) => void;
  setWallet: (wallet: WalletInfo | null) => void;
  setReminder: (gameId: string | null, notificationId: string | null) => void;
  setPushToken: (token: string | null) => void;
}

// Saved on the phone and restored on the next start.
export const useSettings = create<SettingsState>()(
  persist(
    (set) => ({
      sound: true,
      reminders: true,
      wallet: null,
      reminderGameId: null,
      reminderNotificationId: null,
      pushToken: null,

      setSound: (sound) => set({ sound }),
      setReminders: (reminders) => set({ reminders }),
      setWallet: (wallet) => set({ wallet }),
      setReminder: (reminderGameId, reminderNotificationId) => set({ reminderGameId, reminderNotificationId }),
      setPushToken: (pushToken) => set({ pushToken }),
    }),
    {
      name: 'fuzzy-settings',
      storage: createJSONStorage(() => AsyncStorage),
    },
  ),
);
