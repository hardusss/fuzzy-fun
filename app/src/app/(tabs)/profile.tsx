import { useCallback, useEffect, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import Avatar from '@/components/ui/Avatar';
import Card from '@/components/ui/Card';
import Screen, { useRefresh } from '@/components/ui/Screen';
import Toast from '@/components/ui/Toast';
import { useSession } from '@/features/auth/session';
import { signOut } from '@/features/auth/signIn';
import { errorText } from '@/features/game/actions';
import { registerForPush, unregisterPush } from '@/features/push/push';
import { cancelReminder } from '@/features/reminders/reminders';
import { connectWallet, disconnectWallet } from '@/features/wallet/mwa';
import { api } from '@/lib/api';
import { copy, t } from '@/lib/copy';
import { atHandle, shortAddress, sol } from '@/lib/format';
import { useSettings } from '@/store/settings';
import { colors, fonts } from '@/theme';
import type { MeResponse } from '@/types/protocol';

// 14 Profile.
export default function ProfileScreen() {
  const { user, isGuest } = useSession();
  const { sound, reminders, wallet, setSound, setReminders } = useSettings();
  const [me, setMe] = useState<MeResponse | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(
    () =>
      api
        .me()
        .then(setMe)
        .catch(() => {}),
    [],
  );
  useEffect(() => {
    load();
  }, [load]);
  const refreshControl = useRefresh(load);

  // Before the server answers, fall back to what the session already knows.
  const meta = user?.user_metadata as
    | { user_name?: string; preferred_username?: string; avatar_url?: string; picture?: string }
    | undefined;
  // X hands out a 48px thumbnail ("..._normal.jpg"); the same picture exists at 400px.
  const avatarUrl = (meta?.avatar_url ?? meta?.picture)?.replace(/_normal(\.\w+)$/, '_400x400$1') ?? null;
  const handle = me?.handle ?? meta?.user_name ?? meta?.preferred_username ?? (isGuest ? 'guest' : 'player');

  const connect = async () => {
    setBusy(true);
    try {
      await connectWallet();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  const toggleReminders = (on: boolean) => {
    setReminders(on);
    if (on) {
      registerForPush();
    } else {
      cancelReminder().catch(() => {});
      unregisterPush();
    }
  };

  return (
    <Screen edges={['top']}>
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false} refreshControl={refreshControl}>
        <Text style={styles.title}>{copy.profile.title}</Text>

        <View style={styles.identity}>
          <Avatar name={handle} size={64} uri={avatarUrl} />
          <View style={styles.identityText}>
            <Text style={styles.handle} numberOfLines={1}>{atHandle(handle)}</Text>
            <Text style={styles.muted}>{isGuest ? copy.profile.guest : copy.profile.signedInWithX}</Text>
          </View>
        </View>

        <Card style={styles.walletCard}>
          <View style={styles.flex}>
            <Text style={styles.label}>{copy.profile.wallet}</Text>
            <Text style={styles.value}>{wallet ? shortAddress(wallet.address) : copy.profile.noWallet}</Text>
          </View>
          <Pressable
            hitSlop={12}
            disabled={busy}
            onPress={wallet ? disconnectWallet : connect}
            accessibilityRole="button"
            style={({ pressed }) => ({ opacity: pressed || busy ? 0.5 : 1 })}
          >
            <Text style={[styles.action, !wallet && styles.actionPrimary]}>
              {wallet ? copy.profile.disconnect : copy.profile.connect}
            </Text>
          </Pressable>
        </Card>

        <View style={styles.grid}>
          <Stat label={copy.profile.games} value={me ? String(me.games) : '-'} />
          <Stat label={copy.profile.wins} value={me ? String(me.wins) : '-'} />
        </View>
        <View style={styles.grid}>
          <Stat label={copy.profile.won} value={me ? `${sol(me.wonLamports)} SOL` : '-'} gold />
          <Stat
            label={copy.profile.bestRun}
            value={me?.bestRun ? t(copy.profile.bestRunValue, { n: me.bestRun.n, total: me.bestRun.total }) : '-'}
          />
        </View>

        <Card style={styles.toggles}>
          <Toggle label={copy.profile.sound} value={sound} onChange={setSound} />
          <View style={styles.divider} />
          <Toggle label={copy.profile.reminders} value={reminders} onChange={toggleReminders} />
        </Card>

        <Pressable
          hitSlop={12}
          onPress={() =>
            // While still signed in: the server needs the session to drop this device.
            unregisterPush()
              .then(signOut)
              .catch(() => setError(copy.errors.generic))
          }
          accessibilityRole="button"
          style={({ pressed }) => [styles.signOut, { opacity: pressed ? 0.5 : 1 }]}
        >
          <Text style={styles.signOutText}>{copy.profile.signOut}</Text>
        </Pressable>
      </ScrollView>

      <Toast message={error} onHide={() => setError(null)} />
    </Screen>
  );
}

function Stat({ label, value, gold }: { label: string; value: string; gold?: boolean }) {
  return (
    <Card style={styles.stat}>
      <Text style={styles.label}>{label}</Text>
      <Text style={[styles.statValue, gold && { color: colors.gold }]}>{value}</Text>
    </Card>
  );
}

function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (on: boolean) => void }) {
  return (
    <View style={styles.toggleRow}>
      <Text style={styles.toggleLabel}>{label}</Text>
      <Switch
        value={value}
        onValueChange={onChange}
        trackColor={{ false: colors.surfaceRaised, true: colors.primaryPressed }}
        thumbColor={value ? colors.text : colors.textMuted}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  scroll: { paddingBottom: 16 },
  flex: { flex: 1 },
  title: { color: colors.text, fontFamily: fonts.heading, fontSize: 28, marginTop: 4 },

  identity: { flexDirection: 'row', alignItems: 'center', gap: 14, marginTop: 16 },
  identityText: { flex: 1 },
  handle: { color: colors.text, fontFamily: fonts.heading, fontSize: 22 },
  muted: { color: colors.textSecondary, fontFamily: fonts.body, fontSize: 14, marginTop: 2 },

  walletCard: { flexDirection: 'row', alignItems: 'center', marginTop: 18 },
  label: { color: colors.textSecondary, fontFamily: fonts.body, fontSize: 13 },
  value: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: 16, marginTop: 3 },
  action: { color: colors.textSecondary, fontFamily: fonts.bodySemiBold, fontSize: 14 },
  actionPrimary: { color: colors.primary },

  grid: { flexDirection: 'row', gap: 10, marginTop: 10 },
  stat: { flex: 1 },
  statValue: { color: colors.text, fontFamily: fonts.heading, fontSize: 20, marginTop: 4 },

  toggles: { marginTop: 18, paddingVertical: 6 },
  toggleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 48 },
  toggleLabel: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: 16 },
  divider: { height: 1, backgroundColor: colors.border },

  signOut: { alignSelf: 'center', marginTop: 28, padding: 8 },
  signOutText: { color: colors.danger, fontFamily: fonts.bodySemiBold, fontSize: 16 },
});
