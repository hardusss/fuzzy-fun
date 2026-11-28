import type { ReactNode } from "react";
import { useCallback, useState } from "react";
import { Image, RefreshControl, ScrollView, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import { SafeAreaView, type Edge } from "react-native-safe-area-context";
import { colors } from "@/theme";

interface ScreenProps {
    children: ReactNode;
    style?: StyleProp<ViewStyle>;
    // Tab screens leave the bottom edge to the tab bar.
    edges?: Edge[];
    // When set, the screen can be pulled down to reload; the spinner shows until it resolves.
    onRefresh?: () => Promise<unknown>;
}

// The pull-to-refresh spinner in the app's colors. Shared by screens that scroll themselves.
export function useRefresh(onRefresh: () => Promise<unknown>) {
    const [refreshing, setRefreshing] = useState(false);
    const refresh = useCallback(() => {
        setRefreshing(true);
        onRefresh()
            .catch(() => {})
            .finally(() => setRefreshing(false));
    }, [onRefresh]);
    return (
        <RefreshControl
            refreshing={refreshing}
            onRefresh={refresh}
            tintColor={colors.primary}
            colors={[colors.primary]}
            progressBackgroundColor={colors.surfaceRaised}
        />
    );
}

function Refreshable({ children, onRefresh }: { children: ReactNode; onRefresh: () => Promise<unknown> }) {
    const control = useRefresh(onRefresh);
    return (
        // flexGrow keeps the layout as it is without scrolling: the content still fills
        // the screen, and it scrolls only when it is taller than that.
        <ScrollView
            contentContainerStyle={styles.grow}
            showsVerticalScrollIndicator={false}
            refreshControl={control}
        >
            {children}
        </ScrollView>
    );
}

// The background every screen shares, plus safe-area padding.
export default function Screen({ children, style, edges = ["top", "bottom"], onRefresh }: ScreenProps) {
    return (
        <View style={styles.container}>
            <Image
                source={require("@assets/backgrounds/background.webp")}
                style={styles.background}
                resizeMode="cover"
            />
            <SafeAreaView edges={edges} style={[styles.content, style]}>
                {onRefresh ? <Refreshable onRefresh={onRefresh}>{children}</Refreshable> : children}
            </SafeAreaView>
        </View>
    );
}

const styles = StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.bg },
    background: { ...StyleSheet.absoluteFill, width: "100%", height: "100%" },
    content: { flex: 1, padding: 15 },
    grow: { flexGrow: 1 },
});
