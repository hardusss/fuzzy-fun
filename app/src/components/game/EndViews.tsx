import { Linking, Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import Mascot from "@/components/mascot/mascot";
import Avatar from "@/components/ui/Avatar";
import CustomButton from "@/components/ui/Button";
import Card from "@/components/ui/Card";
import { copy, t } from "@/lib/copy";
import { atHandle, dayAndTime, explorerTxUrl, shortAddress, sol } from "@/lib/format";
import { useServerNow } from "@/lib/time";
import { colors, fonts } from "@/theme";
import type { FinishedEvent, GameSummary, MyPlayer, QuestionEvent, RevealEvent } from "@/types/protocol";

// ---------- 06 Get ready ----------

interface GetReadyProps {
    game: GameSummary;
    // When the first question is asked (server time).
    until: number;
}

export function GetReady({ game, until }: GetReadyProps) {
    const { width, height } = useWindowDimensions();
    const now = useServerNow(100);
    const seconds = Math.max(0, Math.ceil((until - now) / 1000));
    // A short screen gets a smaller mascot and number, so the hint below still fits.
    const short = height < 720;

    return (
        <View style={styles.centered}>
            <Mascot pose="pointing" size={Math.min(width * 0.6, height * 0.3)} />
            <Text style={[styles.bigCount, short && styles.bigCountShort]}>{seconds > 0 ? seconds : ""}</Text>
            <Text style={styles.title}>{copy.getReady.title}</Text>
            <Text style={styles.sub}>
                {t(copy.getReady.sub, { total: game.totalQuestions, seconds: game.secondsPerQuestion })}
            </Text>
            <Text style={styles.hint}>{copy.getReady.soundHint}</Text>
        </View>
    );
}

// ---------- 10 You are out ----------

interface OutViewProps {
    me: MyPlayer;
    total: number;
    question: QuestionEvent | null;
    reveal: RevealEvent;
    leftApp: boolean;
    // 0-100, or null when unknown.
    outlastedPercent: number | null;
    gameOver: boolean;
    onWatch: () => void;
    onHome: () => void;
}

export function OutView({ me, total, question, reveal, leftApp, outlastedPercent, gameOver, onWatch, onHome }: OutViewProps) {
    const { width, height } = useWindowDimensions();
    const n = me.outQuestion ?? reveal.n;
    const reason = leftApp
        ? t(copy.out.leftApp, { n })
        : me.outReason === "slow"
            ? t(copy.out.tooSlow, { n, total })
            : t(copy.out.wrongOn, { n, total });
    const answerText = question?.options[reveal.correct];

    return (
        <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
            <View style={styles.alignCenter}>
                <Mascot pose="sad" size={Math.min(width * 0.5, height * 0.24)} />
                <Text style={styles.title}>{copy.out.title}</Text>
                <Text style={styles.sub}>{reason}</Text>
            </View>

            {answerText ? (
                <Card style={styles.block}>
                    <Text style={styles.cardLabel}>{copy.out.answerWas}</Text>
                    <Text style={styles.answer}>{answerText}</Text>
                </Card>
            ) : null}

            {reveal.explanation ? (
                <Card style={styles.block}>
                    <Text style={styles.fuzzySays}>{copy.out.fuzzySays.toUpperCase()}</Text>
                    <Text style={styles.explanation}>{reveal.explanation}</Text>
                </Card>
            ) : null}

            {outlastedPercent !== null && outlastedPercent > 0 ? (
                <Text style={styles.outlasted}>{t(copy.out.outlasted, { percent: outlastedPercent })}</Text>
            ) : null}

            <View style={styles.actions}>
                <CustomButton label={gameOver ? copy.results.title : copy.out.watch} variant="outline" onPress={onWatch} />
                <CustomButton label={copy.out.home} variant="text" onPress={onHome} />
            </View>
        </ScrollView>
    );
}

// ---------- 11 Winner ----------

interface WinnerViewProps {
    finished: FinishedEvent;
    wallet: string | null;
    onDone: () => void;
}

export function WinnerView({ finished, wallet, onDone }: WinnerViewProps) {
    const { width, height } = useWindowDimensions();
    const amount = sol(finished.payoutLamports);
    const pot = sol(finished.potLamports);

    const share = () => {
        const text = t(copy.winner.shareText, {
            amount,
            winners: finished.winnersCount,
            players: finished.playersCount,
        });
        Linking.openURL(`https://twitter.com/intent/tweet?text=${encodeURIComponent(text)}`).catch(() => {});
    };

    return (
        <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
            <View style={styles.alignCenter}>
                <Mascot pose="win" size={Math.min(width * 0.7, height * 0.32)} />
                <Text style={styles.title}>{copy.winner.title}</Text>
                <Text style={styles.wonAmount}>+{amount} SOL</Text>
                <Text style={styles.sub}>{t(copy.winner.split, { winners: finished.winnersCount, pot })}</Text>
            </View>

            <Card style={styles.block}>
                {wallet ? (
                    <View style={styles.infoRow}>
                        <Text style={styles.infoLabel}>{copy.winner.paidTo}</Text>
                        <Text style={styles.infoValue}>{shortAddress(wallet)}</Text>
                    </View>
                ) : null}
                {finished.signature ? (
                    <View style={styles.infoRow}>
                        <Text style={styles.infoLabel}>{copy.winner.transaction}</Text>
                        <Pressable hitSlop={12} onPress={() => Linking.openURL(explorerTxUrl(finished.signature!)).catch(() => {})}>
                            <Text style={styles.link}>{copy.winner.view}</Text>
                        </Pressable>
                    </View>
                ) : null}
            </Card>

            <View style={styles.actions}>
                <CustomButton label={copy.winner.share} onPress={share} />
                <CustomButton label={copy.winner.done} variant="text" onPress={onDone} />
            </View>
        </ScrollView>
    );
}

// ---------- 12 Game over ----------

interface ResultsViewProps {
    finished: FinishedEvent;
    myUserId: string | null;
    reminderOn: boolean;
    onRemind: () => void;
    onHome: () => void;
    // Set when this player has an entry to take back from a cancelled game.
    claim?: { entryLamports: number; state: "idle" | "busy" | "done"; onClaim: () => void };
}

export function ResultsView({ finished, myUserId, reminderOn, onRemind, onHome, claim }: ResultsViewProps) {
    const now = useServerNow(30_000);
    const { width, height } = useWindowDimensions();
    const pot = sol(finished.potLamports);
    const more = finished.winnersCount - finished.winners.length;
    const nobody = finished.refunded || finished.winnersCount === 0;

    return (
        <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
            <Text style={[styles.title, styles.left]}>{copy.results.title}</Text>
            <Text style={styles.split}>
                {nobody ? copy.results.noWinners : t(copy.results.split, { winners: finished.winnersCount, pot })}
            </Text>

            {nobody ? null : (
                <View style={styles.winners}>
                    {finished.winners.map((winner) => (
                        <Card key={winner.userId} style={[styles.winnerRow, winner.userId === myUserId && styles.winnerMe]}>
                            <Avatar name={winner.handle} size={30} />
                            <Text style={styles.winnerHandle} numberOfLines={1}>{atHandle(winner.handle)}</Text>
                            <Text style={styles.winnerAmount}>+{sol(finished.payoutLamports)}</Text>
                        </Card>
                    ))}
                    {more > 0 ? <Text style={styles.more}>{t(copy.results.more, { count: more })}</Text> : null}
                </View>
            )}

            {finished.nextGameAt ? (
                <View style={styles.nextRow}>
                    <Mascot pose={nobody ? "curious" : "cheer"} size={96} />
                    <Card style={styles.nextCard}>
                        <Text style={styles.cardLabel}>{copy.results.nextGame}</Text>
                        <Text style={styles.nextTime}>{dayAndTime(finished.nextGameAt, now)}</Text>
                    </Card>
                </View>
            ) : (
                // No next game to announce: the mascot takes the middle of the screen.
                <View style={styles.loneMascot}>
                    <Mascot pose={nobody ? "curious" : "cheer"} size={Math.min(width * 0.5, height * 0.26)} />
                </View>
            )}

            <View style={styles.actions}>
                {claim ? (
                    claim.state === "done" ? (
                        <Text style={styles.claimed}>{copy.results.claimed}</Text>
                    ) : (
                        <CustomButton
                            label={t(copy.results.claim, { entry: sol(claim.entryLamports) })}
                            color={colors.primary}
                            loading={claim.state === "busy"}
                            onPress={claim.onClaim}
                        />
                    )
                ) : null}
                {finished.nextGameAt ? (
                    <CustomButton
                        label={reminderOn ? copy.homeEmpty.reminderOn : copy.results.remind}
                        color={claim ? colors.text : colors.primary}
                        variant={claim ? "outline" : "solid"}
                        onPress={onRemind}
                    />
                ) : null}
                <CustomButton label={copy.results.home} variant="text" onPress={onHome} />
            </View>
        </ScrollView>
    );
}

const styles = StyleSheet.create({
    centered: { flex: 1, alignItems: "center", justifyContent: "center" },
    scroll: { flexGrow: 1, paddingBottom: 8 },
    alignCenter: { alignItems: "center" },
    left: { alignSelf: "flex-start", marginTop: 12 },

    bigCount: {
        color: colors.gold,
        fontFamily: fonts.heading,
        fontSize: 120,
        lineHeight: 130,
        height: 130,
        includeFontPadding: false,
        fontVariant: ["tabular-nums"],
    },
    bigCountShort: { fontSize: 84, lineHeight: 92, height: 92 },
    title: { color: colors.text, fontFamily: fonts.heading, fontSize: 30, textAlign: "center" },
    sub: { color: colors.textSecondary, fontFamily: fonts.body, fontSize: 15, textAlign: "center", marginTop: 4 },
    hint: {
        color: colors.textMuted,
        fontFamily: fonts.body,
        fontSize: 14,
        textAlign: "center",
        marginTop: 28,
        paddingHorizontal: 40,
    },

    block: { marginTop: 14 },
    cardLabel: { color: colors.textSecondary, fontFamily: fonts.body, fontSize: 13 },
    answer: { color: colors.primary, fontFamily: fonts.heading, fontSize: 18, marginTop: 4 },
    fuzzySays: { color: colors.gold, fontFamily: fonts.bodySemiBold, fontSize: 12, letterSpacing: 0.5 },
    explanation: { color: colors.text, fontFamily: fonts.body, fontSize: 15, lineHeight: 22, marginTop: 6 },
    outlasted: { color: colors.gold, fontFamily: fonts.bodySemiBold, fontSize: 15, textAlign: "center", marginTop: 18 },

    actions: { flex: 1, justifyContent: "flex-end", gap: 6, marginTop: 20 },

    wonAmount: { color: colors.gold, fontFamily: fonts.heading, fontSize: 48, includeFontPadding: false },
    infoRow: {
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "center",
        paddingVertical: 8,
    },
    infoLabel: { color: colors.textSecondary, fontFamily: fonts.body, fontSize: 15 },
    infoValue: { color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: 15 },
    link: { color: colors.primary, fontFamily: fonts.bodySemiBold, fontSize: 15 },

    split: { color: colors.gold, fontFamily: fonts.bodySemiBold, fontSize: 15, marginTop: 4, lineHeight: 22 },
    winners: { gap: 8, marginTop: 16 },
    winnerRow: { flexDirection: "row", alignItems: "center", gap: 12, paddingVertical: 10 },
    winnerMe: { borderColor: colors.primary },
    winnerHandle: { flex: 1, color: colors.text, fontFamily: fonts.bodySemiBold, fontSize: 16 },
    winnerAmount: { color: colors.gold, fontFamily: fonts.bodySemiBold, fontSize: 16 },
    claimed: { color: colors.primary, fontFamily: fonts.bodySemiBold, fontSize: 15, textAlign: "center", paddingVertical: 12 },
    more: { color: colors.textMuted, fontFamily: fonts.body, fontSize: 14, textAlign: "center", marginTop: 4 },
    nextRow: { flexDirection: "row", alignItems: "center", gap: 10, marginTop: 20 },
    nextCard: { flex: 1 },
    loneMascot: { alignItems: "center", marginTop: 28 },
    nextTime: { color: colors.text, fontFamily: fonts.heading, fontSize: 20, marginTop: 2 },
});
