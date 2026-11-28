import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Avatar from '@/components/ui/Avatar';
import Card from '@/components/ui/Card';
import Screen, { useRefresh } from '@/components/ui/Screen';
import { api, ApiError } from '@/lib/api';
import { copy } from '@/lib/copy';
import { atHandle, sol } from '@/lib/format';
import { colors, fonts, radius } from '@/theme';
import type { LeaderboardPeriod, LeaderboardResponse, LeaderboardRow } from '@/types/protocol';

const PERIODS: { key: LeaderboardPeriod; label: string }[] = [
  { key: 'week', label: copy.top.week },
  { key: 'all', label: copy.top.allTime },
];

// 13 Top players.
export default function TopScreen() {
  const [period, setPeriod] = useState<LeaderboardPeriod>('week');
  const [data, setData] = useState<LeaderboardResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Only the answer to the latest request counts (the period can change mid-flight).
  const latest = useRef(0);
  const load = useCallback(
    (which: LeaderboardPeriod) => {
      const request = ++latest.current;
      return api
        .leaderboard(which)
        .then((response) => {
          if (request !== latest.current) return;
          setData(response);
          setError(null);
        })
        .catch((e) => {
          if (request !== latest.current) return;
          setError(e instanceof ApiError && e.code === 'offline' ? copy.errors.offline : copy.errors.generic);
        });
    },
    [],
  );

  useEffect(() => {
    setData(null);
    setError(null);
    load(period);
  }, [period, load]);

  const refreshControl = useRefresh(useCallback(() => load(period), [load, period]));

  const rows = data?.rows ?? [];
  // The podium needs all three places; with fewer players everything goes in the list.
  const podium = rows.length >= 3 ? rows.slice(0, 3) : [];
  const list = rows.length >= 3 ? rows.slice(3) : rows;
  const me = data?.me ?? null;
  const meInView = me !== null && rows.some((row) => row.userId === me.userId);

  return (
    <Screen edges={['top']}>
      <Text style={styles.title}>{copy.top.title}</Text>

      <View style={styles.segmented}>
        {PERIODS.map(({ key, label }) => {
          const active = key === period;
          return (
            <Pressable
              key={key}
              onPress={() => setPeriod(key)}
              accessibilityRole="tab"
              accessibilityState={{ selected: active }}
              style={[styles.segment, active && styles.segmentActive]}
            >
              <Text style={[styles.segmentLabel, active && styles.segmentLabelActive]}>{label}</Text>
            </Pressable>
          );
        })}
      </View>

      {error || !data || rows.length === 0 ? (
        // One scroll view for every "nothing to list" state, so it can be pulled to reload too.
        <ScrollView contentContainerStyle={styles.centerScroll} showsVerticalScrollIndicator={false} refreshControl={refreshControl}>
          {error ? (
            <Text style={styles.empty}>{error}</Text>
          ) : !data ? (
            <ActivityIndicator color={colors.primary} />
          ) : (
            <Text style={styles.empty}>{copy.top.empty}</Text>
          )}
        </ScrollView>
      ) : (
        <>
          <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false} refreshControl={refreshControl}>
            {podium.length === 3 ? (
              <View style={styles.podium}>
                <PodiumPlace row={podium[1]} size={58} color={colors.lime} />
                <PodiumPlace row={podium[0]} size={76} color={colors.gold} />
                <PodiumPlace row={podium[2]} size={58} color={colors.lime} />
              </View>
            ) : null}

            <View style={styles.tableHead}>
              <Text style={[styles.headText, styles.headPlayer]}>{copy.top.player.toUpperCase()}</Text>
              <Text style={[styles.headText, styles.colWins]}>{copy.top.wins.toUpperCase()}</Text>
              <Text style={[styles.headText, styles.colWon]}>{copy.top.won.toUpperCase()}</Text>
            </View>

            <View style={styles.rows}>
              {list.map((row) => (
                <Row key={row.userId} row={row} mine={row.userId === me?.userId} />
              ))}
            </View>
          </ScrollView>

          {me && !meInView ? (
            <View style={styles.pinned}>
              <Row row={me} mine />
            </View>
          ) : null}
        </>
      )}
    </Screen>
  );
}

function PodiumPlace({ row, size, color }: { row: LeaderboardRow; size: number; color: string }) {
  return (
    <View style={styles.place}>
      <View>
        <Avatar name={row.handle} size={size} color={color} />
        <View style={styles.rankDot}>
          <Text style={styles.rankDotText}>{row.rank}</Text>
        </View>
      </View>
      <Text style={styles.placeHandle} numberOfLines={1}>{atHandle(row.handle)}</Text>
      <Text style={styles.placeWon}>{sol(row.wonLamports)} SOL</Text>
    </View>
  );
}

function Row({ row, mine }: { row: LeaderboardRow; mine: boolean }) {
  return (
    <Card style={[styles.row, mine && styles.rowMine]}>
      <Text style={styles.rank}>{row.rank}</Text>
      <Avatar name={row.handle} size={28} color={mine ? colors.primary : colors.lime} />
      <Text style={styles.handle} numberOfLines={1}>{mine ? copy.top.you : atHandle(row.handle)}</Text>
      <Text style={[styles.cell, styles.colWins]}>{row.wins}</Text>
      <Text style={[styles.cell, styles.colWon, styles.won]}>{sol(row.wonLamports)}</Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  title: { color: colors.text, fontFamily: fonts.heading, fontSize: 28, marginTop: 4 },
  centerScroll: { flexGrow: 1, justifyContent: 'center', alignItems: 'center' },
  empty: {
    color: colors.textSecondary,
    fontFamily: fonts.body,
    fontSize: 15,
    lineHeight: 22,
    textAlign: 'center',
    paddingHorizontal: 30,
  },
  scroll: { paddingBottom: 12 },

  segmented: {
    flexDirection: 'row',
    padding: 4,
    marginTop: 12,
    borderRadius: radius.pill,
    borderWidth: 1.5,
    borderColor: colors.border,
    backgroundColor: colors.surface,
  },
  segment: { flex: 1, height: 38, borderRadius: radius.pill, justifyContent: 'center', alignItems: 'center' },
  segmentActive: { backgroundColor: colors.primarySoft },
  segmentLabel: { color: colors.textSecondary, fontFamily: fonts.bodySemiBold, fontSize: 14 },
  segmentLabelActive: { color: colors.primary },

  podium: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    alignItems: 'flex-end',
    marginTop: 22,
  },
  place: { alignItems: 'center', width: '31%' },
  rankDot: {
    position: 'absolute',
    right: -4,
    bottom: -4,
    width: 22,
    height: 22,
    borderRadius: 11,
    justifyContent: 'center',
    alignItems: 'center',
    backgroundColor: colors.bg,
    borderWidth: 1.5,
    borderColor: colors.border,
  },
  rankDotText: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: 11, includeFontPadding: false },
  placeHandle: { color: colors.text, fontFamily: fonts.bodyMedium, fontSize: 13, marginTop: 8 },
  placeWon: { color: colors.gold, fontFamily: fonts.bodySemiBold, fontSize: 13, marginTop: 2 },

  tableHead: { flexDirection: 'row', alignItems: 'center', marginTop: 20, paddingHorizontal: 14 },
  headText: { color: colors.textMuted, fontFamily: fonts.bodySemiBold, fontSize: 11, letterSpacing: 0.5 },
  headPlayer: { flex: 1, paddingLeft: 38 },
  colWins: { width: 48, textAlign: 'center' },
  colWon: { width: 56, textAlign: 'right' },

  rows: { gap: 8, marginTop: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 },
  rowMine: { borderColor: colors.primary, backgroundColor: colors.primarySoft },
  rank: { width: 22, color: colors.textSecondary, fontFamily: fonts.bodyMedium, fontSize: 14 },
  handle: { flex: 1, color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: 15 },
  cell: { color: colors.text, fontFamily: fonts.bodyMedium, fontSize: 15 },
  won: { color: colors.gold, fontFamily: fonts.bodySemiBold },
  pinned: { paddingTop: 8, paddingBottom: 4 },
});
