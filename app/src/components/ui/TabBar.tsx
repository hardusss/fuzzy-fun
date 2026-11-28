import { Pressable, StyleSheet, Text, View } from "react-native";
import { usePathname, useRouter } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { copy } from "@/lib/copy";
import { colors, fonts, radius } from "@/theme";

const TABS = [
    { href: "/home", label: copy.tabs.play },
    { href: "/top", label: copy.tabs.top },
    { href: "/profile", label: copy.tabs.profile },
] as const;

// The pill-shaped bar under the three main screens.
export default function TabBar() {
    const pathname = usePathname();
    const router = useRouter();
    const insets = useSafeAreaInsets();

    return (
        <View style={[styles.wrap, { paddingBottom: Math.max(insets.bottom, 12) }]}>
            <View style={styles.bar}>
                {TABS.map((tab) => {
                    const active = pathname === tab.href;
                    return (
                        <Pressable
                            key={tab.href}
                            onPress={() => !active && router.replace(tab.href)}
                            accessibilityRole="tab"
                            accessibilityState={{ selected: active }}
                            style={[styles.tab, active && styles.tabActive]}
                        >
                            <Text style={[styles.label, active && styles.labelActive]}>{tab.label}</Text>
                        </Pressable>
                    );
                })}
            </View>
        </View>
    );
}

const styles = StyleSheet.create({
    wrap: {
        paddingHorizontal: 15,
        paddingTop: 8,
        backgroundColor: colors.bgEdge,
    },
    bar: {
        flexDirection: "row",
        padding: 5,
        borderRadius: radius.pill,
        borderWidth: 1.5,
        borderColor: colors.border,
        backgroundColor: colors.surface,
    },
    tab: {
        flex: 1,
        height: 44,
        borderRadius: radius.pill,
        justifyContent: "center",
        alignItems: "center",
    },
    tabActive: { backgroundColor: colors.primarySoft },
    label: { color: colors.textSecondary, fontFamily: fonts.bodySemiBold, fontSize: 15, includeFontPadding: false },
    labelActive: { color: colors.primary },
});
