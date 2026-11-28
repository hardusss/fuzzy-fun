import '@/lib/polyfills';
import { useEffect } from 'react';
import { Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { useFonts } from 'expo-font';
import { Poppins_700Bold } from '@expo-google-fonts/poppins';
import {
  Inter_400Regular,
  Inter_500Medium,
  Inter_600SemiBold,
} from '@expo-google-fonts/inter';
import { colors } from '@/theme';
import { SessionProvider, useSession } from '@/features/auth/session';
import { useGame } from '@/features/game/store';
import { useGameSync } from '@/features/game/useGameSync';
import { registerForPush, watchPushToken } from '@/features/push/push';

SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  return (
    <SessionProvider>
      <RootNavigator />
    </SessionProvider>
  );
}

function RootNavigator() {
  const [fontsLoaded, fontsError] = useFonts({
    Poppins_700Bold,
    Inter_400Regular,
    Inter_500Medium,
    Inter_600SemiBold,
  });
  const { session, loading } = useSession();

  // The splash stays up until both the fonts and the saved session are known,
  // so the welcome screen never flashes for a signed-in user.
  const ready = (fontsLoaded || !!fontsError) && !loading;

  useEffect(() => {
    if (ready) SplashScreen.hideAsync();
  }, [ready]);

  if (!ready) return null;

  const signedIn = !!session;

  return (
    <>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.bg },
        }}
      >
        <Stack.Screen name="index" />

        {/* A screen whose guard is false cannot be opened. When the guard flips
            (sign-in or sign-out) the router leaves it and index redirects again. */}
        <Stack.Protected guard={!signedIn}>
          <Stack.Screen name="(auth)/welcome" />
        </Stack.Protected>

        <Stack.Protected guard={signedIn}>
          <Stack.Screen name="(tabs)" />
          <Stack.Screen name="game/[id]" options={{ animation: 'fade', gestureEnabled: false }} />
        </Stack.Protected>
      </Stack>
      {signedIn ? <GameSync key={session.user.id} /> : null}
    </>
  );
}

// Keeps the game store in step with the server for as long as someone is signed in.
// Keyed by user, so signing in as someone else starts from a clean store.
function GameSync() {
  useGameSync();
  useEffect(() => () => useGame.getState().reset(), []);
  // Register this device for push notifications under the signed-in user.
  useEffect(() => {
    registerForPush();
    return watchPushToken();
  }, []);
  return null;
}
