import { ScrollView, StyleSheet, Text, View, useWindowDimensions } from "react-native";
import * as Haptics from "expo-haptics";
import AnswerOption, { type AnswerState } from "@/components/game/AnswerOption";
import CountdownRing from "@/components/game/CountdownRing";
import Mascot from "@/components/mascot/mascot";
import { copy, t } from "@/lib/copy";
import { sol } from "@/lib/format";
import { useServerNow } from "@/lib/time";
import { colors, fonts, radius } from "@/theme";
import type { QuestionEvent, RevealEvent } from "@/types/protocol";

interface QuestionViewProps {
    question: QuestionEvent;
    // Set once the answer is revealed.
    reveal: RevealEvent | null;
    // The player's pick for this question, if any.
    pick: number | undefined;
    // False for players who are out and for spectators.
    canAnswer: boolean;
    onAnswer: (choice: number) => void;
}

// Screens 07 (question), 08 (locked in) and 09 (reveal) are one layout in three states.
export default function QuestionView({ question, reveal, pick, canAnswer, onAnswer }: QuestionViewProps) {
    const now = useServerNow(reveal ? 250 : 100);
    // Four answers have to be reachable on a short phone too: everything above them shrinks.
    const { height } = useWindowDimensions();
    const compact = height < 760;
    const closed = now >= question.deadline;
    const locked = pick !== undefined;
    const playersLeft = reveal ? reveal.playersLeft : question.playersLeft;
    const pickedRight = reveal !== null && pick === reveal.correct;

    const stateOf = (index: number): AnswerState => {
        if (reveal) {
            if (index === reveal.correct) return "correct";
            if (index === pick) return "wrong";
            return "dimmed";
        }
        if (index === pick) return "selected";
        return locked || closed || !canAnswer ? "dimmed" : "idle";
    };

    const tagOf = (index: number): string | undefined => {
        if (reveal) {
            if (index === pick) return copy.reveal.yourPick;
            if (index === reveal.correct) return copy.reveal.correct;
            return undefined;
        }
        return index === pick ? copy.question.lockedIn : undefined;
    };

    const choose = (index: number) => {
        Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
        onAnswer(index);
    };

    return (
        // If a long question still does not fit, the screen scrolls instead of cutting it off.
        <ScrollView contentContainerStyle={styles.container} showsVerticalScrollIndicator={false} bounces={false}>
            <View style={styles.topRow}>
                <Text style={styles.counter}>
                    {t(copy.question.counter, { n: question.n, total: question.total }).toUpperCase()}
                </Text>
                <Text style={styles.left}>{t(copy.question.left, { count: playersLeft })}</Text>
            </View>
            <View style={styles.track}>
                <View style={[styles.fill, { width: `${(question.n / question.total) * 100}%` }]} />
            </View>

            <View style={styles.stage}>
                <Mascot pose={reveal ? (pickedRight ? "happy" : "curious") : "thinking"} size={compact ? 104 : 150} />
                <CountdownRing
                    size={compact ? 76 : 96}
                    from={question.askedAt}
                    until={question.deadline}
                    done={reveal ? (pick === undefined || pickedRight ? "correct" : "wrong") : null}
                />
            </View>

            <Text style={[styles.question, compact && styles.questionCompact]}>{question.text}</Text>

            <View style={[styles.options, compact && styles.optionsCompact]}>
                {question.options.map((option, index) => (
                    <AnswerOption
                        key={index}
                        text={option}
                        state={stateOf(index)}
                        tag={tagOf(index)}
                        disabled={!canAnswer || locked || closed || reveal !== null}
                        onPress={() => choose(index)}
                    />
                ))}
            </View>

            <View style={styles.footer}>
                {reveal ? (
                    <>
                        {canAnswer && pickedRight ? (
                            <View style={styles.status}>
                                <Text style={styles.statusTitle}>{copy.reveal.stillIn}</Text>
                                <Text style={styles.statusBody}>
                                    {t(copy.reveal.wentOut, { out: reveal.wentOut, left: reveal.playersLeft })}
                                </Text>
                            </View>
                        ) : (
                            <Text style={styles.wentOut}>
                                {t(copy.reveal.wentOut, { out: reveal.wentOut, left: reveal.playersLeft })}
                            </Text>
                        )}
                        {reveal.nextAt ? (
                            <Text style={styles.nextIn}>
                                {t(copy.reveal.nextIn, { seconds: Math.max(0, Math.ceil((reveal.nextAt - now) / 1000)) })}
                            </Text>
                        ) : null}
                    </>
                ) : (
                    <Text style={styles.pot}>{t(copy.question.pot, { pot: sol(question.potLamports) })}</Text>
                )}
            </View>
        </ScrollView>
    );
}

const styles = StyleSheet.create({
    container: { flexGrow: 1 },
    questionCompact: { fontSize: 19, lineHeight: 25, marginBottom: 10 },
    optionsCompact: { gap: 7 },
    topRow: {
        flexDirection: "row",
        justifyContent: "space-between",
        alignItems: "center",
        marginTop: 6,
    },
    counter: { color: colors.textSecondary, fontFamily: fonts.bodySemiBold, fontSize: 13, letterSpacing: 0.5 },
    left: { color: colors.lime, fontFamily: fonts.bodySemiBold, fontSize: 13 },
    track: {
        height: 8,
        borderRadius: 4,
        backgroundColor: colors.surfaceRaised,
        marginTop: 10,
        overflow: "hidden",
    },
    fill: { height: "100%", borderRadius: 4, backgroundColor: colors.primary },
    stage: {
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "space-around",
        marginTop: 8,
    },
    question: {
        color: colors.text,
        fontFamily: fonts.heading,
        fontSize: 22,
        lineHeight: 29,
        marginTop: 6,
        marginBottom: 14,
    },
    options: { gap: 10 },
    footer: {
        flexGrow: 1,
        justifyContent: "flex-end",
        gap: 10,
        paddingTop: 12,
        paddingBottom: 8,
    },
    pot: { color: colors.gold, fontFamily: fonts.bodySemiBold, fontSize: 15, textAlign: "center" },
    status: {
        padding: 14,
        borderRadius: radius.md,
        borderWidth: 2,
        borderColor: colors.primary,
        backgroundColor: colors.primarySoft,
        gap: 4,
    },
    statusTitle: { color: colors.text, fontFamily: fonts.heading, fontSize: 16 },
    statusBody: { color: colors.textSecondary, fontFamily: fonts.body, fontSize: 14 },
    wentOut: { color: colors.textSecondary, fontFamily: fonts.bodyMedium, fontSize: 14, textAlign: "center" },
    nextIn: { color: colors.textSecondary, fontFamily: fonts.body, fontSize: 14, textAlign: "center" },
});
