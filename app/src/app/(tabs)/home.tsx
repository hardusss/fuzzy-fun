import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useRouter } from 'expo-router';
import ConnectWalletSheet from '@/components/game/ConnectWalletSheet';
import FitMascot from '@/components/mascot/FitMascot';
import Mascot from '@/components/mascot/mascot';
import CustomButton from '@/components/ui/Button';
import Card from '@/components/ui/Card';
import GameInfo from '@/components/ui/GameInfo';
import Header from '@/components/ui/Header';
import Screen from '@/components/ui/Screen';
import Toast, { type ToastVariant } from '@/components/ui/Toast';
import WalletChip from '@/components/ui/WalletChip';
import { claimRefund, errorText, joinGame, leaveGame, type JoinStep } from '@/features/game/actions';
import { api } from '@/lib/api';
import { useGame } from '@/features/game/store';
import { cancelReminder, PENDING, remindMe, remindWhenScheduled } from '@/features/reminders/reminders';
import { copy, t } from '@/lib/copy';
import { ago, atHandle, clock, dayAndTime, sol } from '@/lib/format';
import { syncClock, useServerNow } from '@/lib/time';
import { useSettings } from '@/store/settings';
import { colors, fonts, radius } from '@/theme';
import type { GameSummary, RefundsResponse } from '@/types/protocol';

interface Notice {
  text: string;
  variant: ToastVariant;
}

export default function HomeScreen() {
  const loading = useGame((s) => s.loading);
  const offline = useGame((s) => s.offline);
  const game = useGame((s) => s.game);
  const me = useGame((s) => s.me);
  const wallet = useSettings((s) => s.wallet);
  const [notice, setNotice] = useState<Notice | null>(null);
  // Bumped by pull-to-refresh so the unclaimed-refund card asks the server again.
  const [pulls, setPulls] = useState(0);

  const refresh = useCallback(async () => {
    await syncClock();
    await useGame.getState().refresh();
    setPulls((n) => n + 1);
  }, []);

  const joined = me?.status === 'in';
  // A finished game stays in the store until the next one is scheduled.
  const upcoming = game && (game.status === 'scheduled' || game.status === 'live') ? game : null;

  return (
    // The toast sits outside the scrolling screen, so it stays put at the top.
    <View style={styles.root}>
    <Screen edges={['top']} onRefresh={refresh}>
      <Header position="flex-start" wallet={wallet ? <WalletChip address={wallet.address} /> : undefined} />
      <UnclaimedRefunds gameKey={`${game?.id}:${game?.status}:${pulls}`} onNotice={setNotice} />

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={colors.primary} />
        </View>
      ) : !upcoming ? (
        <NoGame onNotice={setNotice} offline={offline} />
      ) : joined ? (
        <Joined game={upcoming} onNotice={setNotice} />
      ) : (
        <NextGame game={upcoming} onNotice={setNotice} />
      )}

    </Screen>
      <Toast
        message={notice?.text ?? null}
        variant={notice?.variant ?? 'error'}
        onHide={() => setNotice(null)}
      />
    </View>
  );
}

// An entry from a cancelled game that was never collected (the app was closed, the
// session ended...). Shown until it is taken back, so the money is never out of reach.
function UnclaimedRefunds({ gameKey, onNotice }: { gameKey: string; onNotice: (n: Notice) => void }) {
  const [refunds, setRefunds] = useState<RefundsResponse['refunds']>([]);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    api
      .refunds()
      .then((response) => setRefunds(response.refunds))
      .catch(() => {});
  }, []);

  // On open, and again whenever the current game changes or ends.
  useEffect(load, [load, gameKey]);

  const first = refunds[0];
  if (!first) return null;

  const claim = async () => {
    setBusy(true);
    try {
      await claimRefund(first.gameId);
      setRefunds((list) => list.filter((r) => r.gameId !== first.gameId));
      onNotice({ text: copy.results.claimed, variant: 'success' });
    } catch (error) {
      onNotice({ text: errorText(error), variant: 'error' });
    } finally {
      setBusy(false);
      load();
    }
  };

  return (
    <Card style={styles.refund}>
      <Text style={styles.refundText}>{t(copy.results.unclaimed, { entry: sol(first.entryLamports) })}</Text>
      <CustomButton
        label={t(copy.results.claim, { entry: sol(first.entryLamports) })}
        color={colors.primary}
        loading={busy}
        onPress={claim}
      />
    </Card>
  );
}

// 02 Home: a game is coming and the player is not in it yet.
function NextGame({ game, onNotice }: { game: GameSummary; onNotice: (n: Notice) => void }) {
  const { width } = useWindowDimensions();
  const router = useRouter();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [step, setStep] = useState<JoinStep | null>(null);
  const walletConnected = useSettings((s) => s.wallet !== null);
  const live = game.status === 'live';

  const join = async () => {
    try {
      await joinGame(setStep);
      setSheetOpen(false);
    } catch (error) {
      setSheetOpen(false);
      onNotice({ text: errorText(error, game.entryLamports), variant: 'error' });
    } finally {
      setStep(null);
    }
  };

  return (
    <>
      <View style={styles.gameInfoCon}>
        <GameInfo
          startsAt={live ? 'live now' : dayAndTime(game.startsAt)}
          pot={Number(sol(game.potLamports))}
          potToken="SOL"
          playersCount={game.playersCount}
        />
      </View>

      <FitMascot pose="curious" max={width * 0.75} />

      <View style={styles.bottom}>
        {live ? (
          <CustomButton label={copy.out.watch} variant="outline" onPress={() => router.push(`/game/${game.id}`)} />
        ) : (
          <>
            <CustomButton
              label={
                // With a wallet already connected there is nothing to explain: go straight
                // to the signature and show the progress on the button itself.
                sheetOpen || step === null
                  ? t(copy.home.join, { entry: sol(game.entryLamports) })
                  : step === 'wallet'
                    ? copy.connect.confirmInWallet
                    : copy.connect.joining
              }
              color={colors.primary}
              loading={!sheetOpen && step === 'joining'}
              disabled={step !== null}
              onPress={() => (walletConnected ? join() : setSheetOpen(true))}
            />
            <Text style={styles.note}>{copy.home.leaveNote}</Text>
          </>
        )}
      </View>

      <ConnectWalletSheet
        visible={sheetOpen}
        entryLamports={game.entryLamports}
        step={step}
        onConnect={join}
        onClose={() => setSheetOpen(false)}
      />
    </>
  );
}

// 05 You are in: countdown, who else joined, and the way out.
function Joined({ game, onNotice }: { game: GameSummary; onNotice: (n: Notice) => void }) {
  const { width } = useWindowDimensions();
  const now = useServerNow(500);
  const feed = useGame((s) => s.feed);
  const [leaving, setLeaving] = useState(false);
  const entry = sol(game.entryLamports);
  const started = game.status === 'live' || now >= game.startsAt;

  const leave = async () => {
    setLeaving(true);
    try {
      await leaveGame();
      onNotice({ text: t(copy.joined.leftToast, { entry }), variant: 'success' });
    } catch (error) {
      onNotice({ text: errorText(error, game.entryLamports), variant: 'error' });
    } finally {
      setLeaving(false);
    }
  };

  return (
    <>
      <View style={styles.joinedTop}>
        <View style={styles.badge}>
          <Text style={styles.badgeText}>{copy.joined.badge.toUpperCase()}</Text>
        </View>
        <Text style={styles.startsIn}>{copy.joined.startsIn}</Text>
        <Text style={styles.countdown}>{clock(game.startsAt - now)}</Text>
        <Text style={styles.potLine}>
          {sol(game.potLamports)} SOL {copy.home.inThePot} {'•'} {t(copy.home.players, { count: game.playersCount })}
        </Text>
      </View>

      <FitMascot pose="happy" max={width * 0.5} />

      <View style={styles.bottom}>
        {feed.length > 0 ? (
          <Card style={styles.feed}>
            {feed.map((item) => (
              <View key={item.handle} style={styles.feedRow}>
                <Text style={styles.feedText} numberOfLines={1}>
                  {t(copy.joined.joinedFeed, { handle: atHandle(item.handle) })}
                </Text>
                <Text style={styles.feedAgo}>{ago(item.at, now)}</Text>
              </View>
            ))}
          </Card>
        ) : null}

        <Text style={styles.tip}>{copy.joined.tip}</Text>

        {started ? null : (
          <CustomButton
            label={t(copy.joined.leave, { entry })}
            variant="outline"
            textColor={colors.textSecondary}
            loading={leaving}
            onPress={leave}
          />
        )}
      </View>
    </>
  );
}

// 03 Home, no game.
function NoGame({ onNotice, offline }: { onNotice: (n: Notice) => void; offline: boolean }) {
  const { width, height } = useWindowDimensions();
  const reminderOn = useSettings((s) => s.reminderGameId === PENDING);
  const nextGameAt = useGame((s) => s.nextGameAt);

  const toggle = async () => {
    if (reminderOn) {
      await cancelReminder();
      return;
    }
    const allowed = await remindWhenScheduled();
    if (!allowed) onNotice({ text: 'Allow notifications for fuzzy.fun in the phone settings.', variant: 'warning' });
  };

  return (
    <>
      <View style={styles.center}>
        <Mascot pose="sleepy" size={Math.min(width * 0.65, height * 0.3)} />
        <Text style={styles.emptyTitle}>{copy.homeEmpty.title}</Text>
        <Text style={styles.emptyBody}>{offline ? copy.errors.offline : copy.homeEmpty.body}</Text>
        {nextGameAt ? (
          <Text style={styles.nextAt}>
            {copy.home.nextGame} {'•'} {dayAndTime(nextGameAt)}
          </Text>
        ) : null}
      </View>

      <View style={styles.bottom}>
        <CustomButton
          label={reminderOn ? copy.homeEmpty.reminderOn : copy.homeEmpty.remind}
          variant="outline"
          textColor={reminderOn ? colors.primary : colors.text}
          onPress={toggle}
        />
      </View>
    </>
  );
}

// Used by the results screen as well.
export async function toggleGameReminder(game: GameSummary): Promise<boolean> {
  if (useSettings.getState().reminderGameId === game.id) {
    await cancelReminder();
    return true;
  }
  return remindMe(game);
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  center: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  gameInfoCon: {
    marginTop: 15,
  },
  bottom: {
    paddingBottom: 12,
    gap: 12,
  },
  refund: {
    marginTop: 12,
    gap: 12,
    borderColor: colors.gold,
  },
  refundText: {
    color: colors.text,
    fontFamily: fonts.bodyMedium,
    fontSize: 15,
    lineHeight: 21,
  },
  note: {
    color: colors.textMuted,
    fontFamily: fonts.body,
    fontSize: 14,
    textAlign: 'center',
  },

  joinedTop: {
    alignItems: 'center',
    marginTop: 12,
  },
  badge: {
    paddingVertical: 5,
    paddingHorizontal: 14,
    borderRadius: radius.pill,
    borderWidth: 1.5,
    borderColor: colors.primary,
    backgroundColor: colors.primarySoft,
  },
  badgeText: {
    color: colors.primary,
    fontFamily: fonts.bodySemiBold,
    fontSize: 12,
    letterSpacing: 0.5,
    includeFontPadding: false,
  },
  startsIn: {
    color: colors.textSecondary,
    fontFamily: fonts.body,
    fontSize: 15,
    marginTop: 14,
  },
  countdown: {
    color: colors.text,
    fontFamily: fonts.heading,
    fontSize: 56,
    includeFontPadding: false,
    fontVariant: ['tabular-nums'],
  },
  potLine: {
    color: colors.gold,
    fontFamily: fonts.bodyMedium,
    fontSize: 15,
  },
  feed: {
    paddingVertical: 8,
    gap: 2,
  },
  feedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 5,
    gap: 10,
  },
  feedText: {
    flex: 1,
    color: colors.text,
    fontFamily: fonts.bodyMedium,
    fontSize: 15,
  },
  feedAgo: {
    color: colors.textMuted,
    fontFamily: fonts.body,
    fontSize: 13,
  },
  tip: {
    color: colors.textSecondary,
    fontFamily: fonts.body,
    fontSize: 14,
    lineHeight: 20,
    textAlign: 'center',
    paddingHorizontal: 10,
  },

  emptyTitle: {
    color: colors.text,
    fontFamily: fonts.heading,
    fontSize: 26,
    marginTop: 4,
  },
  emptyBody: {
    color: colors.textSecondary,
    fontFamily: fonts.body,
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
    paddingHorizontal: 12,
    marginTop: 10,
  },
  nextAt: {
    color: colors.gold,
    fontFamily: fonts.bodyMedium,
    fontSize: 14,
    marginTop: 14,
  },
});
