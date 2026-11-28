import { StyleSheet, Text, View } from "react-native";
import Svg, { Circle, Path } from "react-native-svg";
import { useServerNow } from "@/lib/time";
import { colors, fonts } from "@/theme";

interface CountdownRingProps {
    // Server times in ms. The ring empties from `from` to `until`.
    from: number;
    until: number;
    size?: number;
    // Replaces the countdown with a check mark (reveal, correct answer).
    done?: "correct" | "wrong" | null;
}

const STROKE = 7;

// The question timer: a gold ring that runs down, with the seconds left inside.
export default function CountdownRing({ from, until, size = 96, done = null }: CountdownRingProps) {
    // Its own fast timer, so the rest of the question screen does not re-render with it.
    const now = useServerNow(done ? 1000 : 50);
    const r = (size - STROKE) / 2;
    const circumference = 2 * Math.PI * r;
    const total = Math.max(1, until - from);
    const left = Math.min(total, Math.max(0, until - now));
    const seconds = Math.ceil(left / 1000);

    const accent = done === "correct" ? colors.primary : done === "wrong" ? colors.danger : colors.gold;
    const progress = done ? 1 : left / total;

    return (
        <View style={{ width: size, height: size, justifyContent: "center", alignItems: "center" }}>
            <Svg width={size} height={size} style={StyleSheet.absoluteFill}>
                <Circle cx={size / 2} cy={size / 2} r={r} stroke={colors.surfaceRaised} strokeWidth={STROKE} fill={colors.surface} />
                <Circle
                    cx={size / 2}
                    cy={size / 2}
                    r={r}
                    stroke={accent}
                    strokeWidth={STROKE}
                    strokeLinecap="round"
                    fill="none"
                    strokeDasharray={`${circumference} ${circumference}`}
                    strokeDashoffset={circumference * (1 - progress)}
                    // Start at 12 o'clock.
                    transform={`rotate(-90 ${size / 2} ${size / 2})`}
                />
                {done === "correct" ? (
                    <Path
                        d={`M ${size * 0.3} ${size * 0.52} L ${size * 0.44} ${size * 0.66} L ${size * 0.71} ${size * 0.36}`}
                        stroke={accent}
                        strokeWidth={STROKE}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                        fill="none"
                    />
                ) : null}
                {done === "wrong" ? (
                    <Path
                        d={`M ${size * 0.34} ${size * 0.34} L ${size * 0.66} ${size * 0.66} M ${size * 0.66} ${size * 0.34} L ${size * 0.34} ${size * 0.66}`}
                        stroke={accent}
                        strokeWidth={STROKE}
                        strokeLinecap="round"
                        fill="none"
                    />
                ) : null}
            </Svg>
            {done ? null : <Text style={[styles.number, { fontSize: size * 0.4 }]}>{seconds}</Text>}
        </View>
    );
}

const styles = StyleSheet.create({
    number: {
        color: colors.text,
        fontFamily: fonts.heading,
        includeFontPadding: false,
        fontVariant: ["tabular-nums"],
    },
});
