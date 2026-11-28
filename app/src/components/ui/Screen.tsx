import type { ReactNode } from "react";
import { Image, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { SafeAreaView, type Edge } from "react-native-safe-area-context";
import { colors } from "@/theme";

interface ScreenProps {
    children: ReactNode;
    style?: StyleProp<ViewStyle>;
    // Tab screens leave the bottom edge to the tab bar.
    edges?: Edge[];
}

// The background every screen shares, plus safe-area padding.
export default function Screen({ children, style, edges = ["top", "bottom"] }: ScreenProps) {
    return (
        <View style={styles.container}>
            <Image
                source={require("@assets/backgrounds/background.webp")}
                style={styles.background}
                resizeMode="cover"
            />
            <SafeAreaView edges={edges} style={[styles.content, style]}>
                {children}
            </SafeAreaView>
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.bg },
    background: { ...StyleSheet.absoluteFill, width: "100%", height: "100%" },
    content: { flex: 1, padding: 15 },
});
