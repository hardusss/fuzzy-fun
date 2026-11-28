import { Pressable, StyleSheet, Text } from "react-native";
import { answer, colors, fonts, radius } from "@/theme";

export type AnswerState = "idle" | "selected" | "correct" | "wrong" | "dimmed";

interface AnswerOptionProps {
    text: string;
    state: AnswerState;
    // Small label on the right: "locked in", "correct", "your pick".
    tag?: string;
    disabled?: boolean;
    onPress?: () => void;
}

const TAG_COLOR: Record<AnswerState, string> = {
    idle: colors.textSecondary,
    selected: colors.lime,
    correct: colors.primary,
    wrong: colors.danger,
    dimmed: colors.textMuted,
};

export default function AnswerOption({ text, state, tag, disabled, onPress }: AnswerOptionProps) {
    const look = state === "dimmed" ? answer.idle : answer[state];
    return (
        <Pressable
            onPress={onPress}
            disabled={disabled}
            accessibilityRole="button"
            accessibilityState={{ selected: state === "selected", disabled }}
            style={({ pressed }) => [
                styles.option,
                { backgroundColor: look.bg, borderColor: look.border },
                state === "dimmed" && styles.dimmed,
                pressed && !disabled && styles.pressed,
            ]}
        >
            <Text style={styles.text}>{text}</Text>
            {tag ? <Text style={[styles.tag, { color: TAG_COLOR[state] }]}>{tag}</Text> : null}
        </Pressable>
    );
}

const styles = StyleSheet.create({
    option: {
        minHeight: 62,
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        paddingVertical: 12,
        paddingHorizontal: 18,
        borderRadius: radius.md,
        borderWidth: 2,
    },
    dimmed: { opacity: 0.55 },
    pressed: { borderColor: colors.lime, backgroundColor: colors.surfaceRaised },
    text: {
        flex: 1,
        color: colors.text,
        fontFamily: fonts.bodySemiBold,
        fontSize: 17,
        lineHeight: 22,
    },
    tag: {
        fontFamily: fonts.bodyMedium,
        fontSize: 13,
        includeFontPadding: false,
    },
});
