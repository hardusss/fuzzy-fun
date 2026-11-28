import { useState } from "react";
import { Image, StyleSheet, Text, View } from "react-native";
import { colors, fonts } from "@/theme";

interface AvatarProps {
    // The first letter is shown.
    name: string;
    size?: number;
    // Fill color; the letter is always dark.
    color?: string;
    // Picture to show in place of the letter. The letter stays as the fallback.
    uri?: string | null;
}

export default function Avatar({ name, size = 32, color = colors.lime, uri }: AvatarProps) {
    const [failed, setFailed] = useState(false);
    const letter = name.replace(/^@/, "").charAt(0).toUpperCase() || "?";

    if (uri && !failed) {
        return (
            <Image
                source={{ uri }}
                onError={() => setFailed(true)}
                accessibilityLabel={name}
                style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: colors.surfaceRaised }}
            />
        );
    }

    return (
        <View style={[styles.circle, { width: size, height: size, borderRadius: size / 2, backgroundColor: color }]}>
            <Text style={[styles.letter, { fontSize: size * 0.45 }]}>{letter}</Text>
        </View>
    );
}

const styles = StyleSheet.create({
    circle: { justifyContent: "center", alignItems: "center" },
    letter: { color: colors.onPrimary, fontFamily: fonts.heading, includeFontPadding: false },
});
