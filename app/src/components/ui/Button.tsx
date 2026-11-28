import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { colors, fonts, glow } from "@/theme";

interface CustomButtonProps {
    label: string;
    // Fill color of the solid button.
    color?: string;
    // solid: filled. outline: dark card with a border. text: just the label.
    variant?: "solid" | "outline" | "text";
    // Label color; each variant has its own default.
    textColor?: string;
    disabled?: boolean;
    // Shows a spinner in place of the label and ignores taps.
    loading?: boolean;
    onPress: () => void;
};

export default function CustomButton({
    label,
    color = colors.text,
    variant = "solid",
    textColor,
    disabled = false,
    loading = false,
    onPress,
}: CustomButtonProps) {
    const inactive = disabled || loading;
    const labelColor =
        textColor ?? (variant === "solid" ? colors.onPrimary : variant === "outline" ? colors.text : colors.textSecondary);

    return (
        <View>
            <TouchableOpacity
                onPress={onPress}
                disabled={inactive}
                activeOpacity={0.8}
                accessibilityRole="button"
                accessibilityState={{ disabled: inactive, busy: loading }}
                style={[
                    styles.button,
                    variant === "solid" && { backgroundColor: color },
                    variant === "solid" && color === colors.primary && !inactive && glow,
                    variant === "outline" && styles.outline,
                    variant === "text" && styles.text,
                    inactive && styles.inactive,
                ]}
            >
                {loading ? (
                    <ActivityIndicator color={labelColor} />
                ) : (
                    <Text style={[styles.label, variant === "text" && styles.textLabel, { color: labelColor }]}>{label}</Text>
                )}
            </TouchableOpacity>
        </View>
    );
};


const styles = StyleSheet.create({
    button: {
        height: 68,
        borderRadius: 22,
        justifyContent: "center",
        alignItems: "center",
        paddingHorizontal: 16,
    },
    outline: {
        backgroundColor: colors.surface,
        borderWidth: 1.5,
        borderColor: colors.border,
    },
    text: {
        height: 48,
    },
    inactive: {
        opacity: 0.55,
    },
    label: {
        fontFamily: fonts.heading,
        fontSize: 20,
        includeFontPadding: false,
    },
    textLabel: {
        fontFamily: fonts.bodySemiBold,
        fontSize: 16,
    },
})
