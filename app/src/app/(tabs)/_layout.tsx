import { useEffect, useRef } from 'react';
import { View } from 'react-native';
import { Slot, useRouter } from 'expo-router';
import TabBar from '@/components/ui/TabBar';
import { useGame } from '@/features/game/store';
import { fulfilPendingReminder } from '@/features/reminders/reminders';

// The three main screens share one tab bar. While they are on screen this also
// sends a joined player into the game the moment it starts.
export default function TabsLayout() {
  const router = useRouter();
  const game = useGame((s) => s.game);
  const joined = useGame((s) => s.me?.status === 'in');
  // A cancelled game whose entry the player still has to collect on the results screen.
  const toClaim = useGame((s) => s.finished?.claimRefund === true && s.me !== null);
  const dismissed = useGame((s) => s.dismissedGameId);
  const opened = useRef<string | null>(null);

  useEffect(() => {
    if (!game) return;
    const open = (game.status === 'live' && joined) || toClaim;
    if (!open) return;
    if (dismissed === game.id || opened.current === game.id) return;
    opened.current = game.id;
    router.push(`/game/${game.id}`);
  }, [game, joined, toClaim, dismissed, router]);

  // "Remind me" was tapped before any game existed.
  const scheduledId = game?.status === 'scheduled' ? game.id : null;
  useEffect(() => {
    if (scheduledId) fulfilPendingReminder(useGame.getState().game).catch(() => {});
  }, [scheduledId]);

  return (
    <View style={{ flex: 1 }}>
      <Slot />
      <TabBar />
    </View>
  );
}
