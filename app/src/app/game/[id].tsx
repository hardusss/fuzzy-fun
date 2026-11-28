import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, BackHandler, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { useKeepAwake } from 'expo-keep-awake';
import { GetReady, OutView, ResultsView, WinnerView } from '@/components/game/EndViews';
import QuestionView from '@/components/game/QuestionView';
import CustomButton from '@/components/ui/Button';
import Screen from '@/components/ui/Screen';
import Toast from '@/components/ui/Toast';
import { useSession } from '@/features/auth/session';
import { playVoice, stopVoice } from '@/features/game/audio';
import { claimRefund, errorText } from '@/features/game/actions';
import { useGame } from '@/features/game/store';
import { cancelReminder, PENDING, remindWhenScheduled } from '@/features/reminders/reminders';
import { api } from '@/lib/api';
import { copy } from '@/lib/copy';
import { useSettings } from '@/store/settings';
import { colors, fonts } from '@/theme';
import type { FinishedEvent, GameSummary, MyPlayer } from '@/types/protocol';

// What is needed to keep showing the result after the store has moved on to the next game.
interface Ended {
  game: GameSummary;
  me: MyPlayer | null;
  finished: FinishedEvent;
}

export default function GameScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const { user } = useSession();
  useKeepAwake();

  const store = useGame();
  const current = store.game?.id === id;

  // The player tapped "Watch the rest" (or the result) on the "You are out" screen.
  const [seenOut, setSeenOut] = useState(false);
  const [ended, setEnded] = useState<Ended | null>(null);
  const [missing, setMissing] = useState(false);
  const [claimState, setClaimState] = useState<'idle' | 'busy' | 'done'>('idle');
  const [error, setError] = useState<string | null>(null);
  const reminderOn = useSettings((s) => s.reminderGameId === PENDING);
  const walletAddress = useSettings((s) => s.wallet?.address ?? null);

  // Freeze the result while this game is still the store's game.
  useEffect(() => {
    if (current && store.game && store.finished) {
      setEnded({ game: store.game, me: store.me, finished: store.finished });
    }
  }, [current, store.game, store.me, store.finished]);

  // Opened for a game the store does not hold (an old one, or after a restart).
  useEffect(() => {
    if (current || ended || store.loading) return;
    let cancelled = false;
    api
      .result(id)
      .then((result) => {
        if (!cancelled) setEnded({ game: result.game, me: result.me, finished: result.finished });
      })
      .catch(() => {
        if (!cancelled) setMissing(true);
      });
    return () => {
      cancelled = true;
    };
  }, [current, ended, store.loading, id]);

  // The host's voice follows the events.
  const { starting, question, reveal, finished } = store;
  useEffect(() => {
    if (current) playVoice(starting?.introAudioUrl);
  }, [current, starting?.introAudioUrl]);
  useEffect(() => {
    if (current) playVoice(question?.audioUrl);
  }, [current, question?.audioUrl]);
  useEffect(() => {
    if (current) playVoice(reveal?.audioUrl);
  }, [current, reveal?.audioUrl]);
  useEffect(() => {
    if (current) playVoice(finished?.audioUrl);
  }, [current, finished?.audioUrl]);
  useEffect(() => stopVoice, []);

  // A buzz for the reveal: good news or bad news.
  const buzzed = useRef(0);
  useEffect(() => {
    if (!current || !reveal || buzzed.current === reveal.n) return;
    buzzed.current = reveal.n;
    const pick = store.answers[reveal.n];
    if (pick === undefined && store.me?.outQuestion !== reveal.n) return;
    Haptics.notificationAsync(
      pick === reveal.correct ? Haptics.NotificationFeedbackType.Success : Haptics.NotificationFeedbackType.Error,
    ).catch(() => {});
  }, [current, reveal, store.answers, store.me]);

  const goHome = () => {
    useGame.getState().dismiss(id);
    stopVoice();
    if (router.canGoBack()) router.back();
    else router.replace('/home');
  };

  // The Android back button leaves the game like "Back to home" does.
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      goHome();
      return true;
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const toggleReminder = async () => {
    if (reminderOn) await cancelReminder();
    else await remindWhenScheduled();
  };

  const claim = async () => {
    setClaimState('busy');
    try {
      await claimRefund(id);
      setClaimState('done');
    } catch (e) {
      setClaimState('idle');
      setError(errorText(e));
    }
  };

  // ---------- which view ----------

  const result = current && store.finished && store.game
    ? { game: store.game, me: store.me, finished: store.finished }
    : ended;

  const me = current ? store.me : ended?.me ?? null;
  // A player can win after going out: when nobody is left standing, the ones who lasted
  // longest take the pot. The list of winners says so before the app's own status does.
  const iWon =
    result !== null &&
    result.finished.payoutLamports > 0 &&
    (result.me?.status === 'winner' || result.finished.winners.some((w) => w.userId === user?.id));
  const showOut = current && me?.status === 'out' && store.outAt !== null && !seenOut && !iWon;

  let body: React.ReactNode;

  if (showOut && me && store.outAt && store.game) {
    const others = Math.max(1, store.game.playersCount - 1);
    body = (
      <OutView
        me={me}
        total={store.game.totalQuestions}
        question={store.outAt.question}
        reveal={store.outAt.reveal}
        leftApp={store.leftAppDuring === me.outQuestion}
        outlastedPercent={store.outBeforeMe === null ? null : Math.round((store.outBeforeMe / others) * 100)}
        gameOver={store.phase === 'finished'}
        onWatch={() => setSeenOut(true)}
        onHome={goHome}
      />
    );
  } else if (result) {
    body =
      iWon ? (
        <WinnerView finished={result.finished} wallet={result.me?.wallet ?? walletAddress} onDone={goHome} />
      ) : (
        <ResultsView
          finished={result.finished}
          myUserId={user?.id ?? null}
          reminderOn={reminderOn}
          onRemind={toggleReminder}
          onHome={goHome}
          claim={
            result.finished.claimRefund && result.me
              ? { entryLamports: result.game.entryLamports, state: claimState, onClaim: claim }
              : undefined
          }
        />
      );
  } else if (current && store.game && (store.phase === 'question' || store.phase === 'reveal') && question) {
    body = (
      <QuestionView
        question={question}
        reveal={reveal?.n === question.n ? reveal : null}
        pick={store.answers[question.n]}
        canAnswer={me?.status === 'in'}
        onAnswer={store.answer}
      />
    );
  } else if (current && store.game && store.game.status !== 'cancelled') {
    // Lobby or intro: count down to the first question (or to the start, if opened early).
    body = <GetReady game={store.game} until={starting?.firstQuestionAt ?? store.game.startsAt} />;
  } else if (missing || (current && store.game?.status === 'cancelled')) {
    body = (
      <View style={styles.center}>
        <Text style={styles.message}>{copy.errors.generic}</Text>
        <CustomButton label={copy.out.home} variant="text" onPress={goHome} />
      </View>
    );
  } else {
    body = (
      <View style={styles.center}>
        <ActivityIndicator color={colors.primary} />
      </View>
    );
  }

  return (
    <Screen>
      {body}
      <Toast message={error} onHide={() => setError(null)} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, justifyContent: 'center', alignItems: 'center', gap: 12 },
  message: {
    color: colors.textSecondary,
    fontFamily: fonts.body,
    fontSize: 15,
    textAlign: 'center',
    paddingHorizontal: 30,
  },
});
