import { useEffect, useRef, useState } from "react";
import { Animated, Easing, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { colors, fonts, radius } from "@/theme";

export type ToastVariant = "error" | "success" | "warning" | "info";

interface ToastProps {
    // The toast is shown while this is a non-empty string and hides when it becomes null.
    message: string | null | undefined;
    variant?: ToastVariant;
    // Optional bold line above the message.
    title?: string;
    // Milliseconds before it hides on its own. 0 keeps it until the user taps it.
    duration?: number;
    // Optional button on the right, for example "Retry".
    actionLabel?: string;
    onAction?: () => void;
    // Called after the toast has slid away. Clear your error state here.
    onHide?: () => void;
}

// Same recipe as the answer cards: a dark tint of the accent as fill, the accent as border.
const VARIANTS: Record<ToastVariant, { accent: string; bg: string; glyph: string }> = {
    error: { accent: colors.danger, bg: "#2A1414", glyph: "!" },
    success: { accent: colors.primary, bg: colors.primarySoft, glyph: "✓" },
    warning: { accent: colors.gold, bg: "#2B2410", glyph: "!" },
    info: { accent: colors.lime, bg: colors.surfaceRaised, glyph: "i" },
};

const SLIDE_FROM = -24;

export default function Toast({
    message,
    variant = "error",
    title,
    duration = 4000,
    actionLabel,
    onAction,
    onHide,
}: ToastProps) {
    const insets = useSafeAreaInsets();
    const progress = useRef(new Animated.Value(0)).current;
    const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
    const onHideRef = useRef(onHide);
    onHideRef.current = onHide;

    // Keeps the last content on screen while the toast slides away.
    const [shown, setShown] = useState<{ message: string; title?: string; variant: ToastVariant } | null>(null);

    const clearTimer = () => {
        if (timer.current) clearTimeout(timer.current);
        timer.current = null;
    };

    const hide = () => {
        clearTimer();
        Animated.timing(progress, {
            toValue: 0,
            duration: 180,
            easing: Easing.in(Easing.quad),
            useNativeDriver: true,
        }).start(({ finished }) => {
            if (!finished) return;
            setShown(null);
            onHideRef.current?.();
        });
    };

    useEffect(() => {
        if (!message) {
            if (shown) hide();
            return;
        }

        setShown({ message, title, variant });
        Animated.spring(progress, {
            toValue: 1,
            damping: 16,
            stiffness: 220,
            mass: 0.8,
            useNativeDriver: true,
        }).start();

        clearTimer();
        if (duration > 0) timer.current = setTimeout(hide, duration);
        return clearTimer;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [message, title, variant, duration]);

    if (!shown) return null;

    const { accent, bg, glyph } = VARIANTS[shown.variant];

    return (
        <Animated.View
            pointerEvents="box-none"
            style={[
                styles.wrap,
                {
                    top: insets.top + 8,
                    opacity: progress,
                    transform: [
                        { translateY: progress.interpolate({ inputRange: [0, 1], outputRange: [SLIDE_FROM, 0] }) },
                        { scale: progress.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] }) },
                    ],
                },
            ]}
        >
            <Pressable
                onPress={hide}
                accessibilityRole="alert"
                accessibilityLiveRegion={shown.variant === "error" ? "assertive" : "polite"}
                accessibilityHint="Tap to dismiss"
                style={[
                    styles.card,
                    {
                        backgroundColor: bg,
                        borderColor: accent,
                        boxShadow: `0 8px 24px rgba(0, 0, 0, 0.45), 0 0 16px ${accent}40`,
                    },
                ]}
            >
                <View style={[styles.badge, { borderColor: accent }]}>
                    <Text style={[styles.glyph, { color: accent }]}>{glyph}</Text>
                </View>

                <View style={styles.body}>
                    {shown.title ? <Text style={styles.title}>{shown.title}</Text> : null}
                    <Text style={styles.message}>{shown.message}</Text>
                </View>

                {actionLabel && onAction ? (
                    <Pressable
                        onPress={() => {
                            hide();
                            onAction();
                        }}
                        hitSlop={10}
                        accessibilityRole="button"
                        style={({ pressed }) => [styles.action, { borderColor: accent, opacity: pressed ? 0.6 : 1 }]}
                    >
                        <Text style={[styles.actionLabel, { color: accent }]}>{actionLabel}</Text>
                    </Pressable>
                ) : null}
            </Pressable>
        </Animated.View>
    );
}

const BADGE_SIZE = 32;

const styles = StyleSheet.create({
    wrap: {
        position: "absolute",
        left: 15,
        right: 15,
        zIndex: 100,
        elevation: 100,
    },
    card: {
        flexDirection: "row",
        alignItems: "center",
        gap: 12,
        paddingVertical: 14,
        paddingHorizontal: 14,
        borderRadius: radius.md,
        borderWidth: 2,
    },
    badge: {
        width: BADGE_SIZE,
        height: BADGE_SIZE,
        borderRadius: BADGE_SIZE / 2,
        borderWidth: 2,
        justifyContent: "center",
        alignItems: "center",
    },
    glyph: {
        fontSize: 16,
        fontFamily: fonts.heading,
        includeFontPadding: false,
    },
    body: {
        flex: 1,
        gap: 2,
    },
    title: {
        color: colors.text,
        fontFamily: fonts.heading,
        fontSize: 16,
        includeFontPadding: false,
    },
    message: {
        color: colors.text,
        fontFamily: fonts.bodyMedium,
        fontSize: 15,
        lineHeight: 20,
    },
    action: {
        paddingVertical: 8,
        paddingHorizontal: 14,
        borderRadius: radius.pill,
        borderWidth: 1.5,
    },
    actionLabel: {
        fontFamily: fonts.bodySemiBold,
        fontSize: 14,
        includeFontPadding: false,
    },
});
