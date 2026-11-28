import { View, Text, StyleSheet } from "react-native";
import { colors, fonts } from "@/theme";
import { ReactNode } from "react";

interface HeaderProps {
    position: "flex-start" | "center" | "flex-end";
    // Shown on the right, for example the wallet chip.
    wallet?: ReactNode
}

export default function Header({ position, wallet }: HeaderProps) {

    return (
        <View style={styles.row}>
            <View style={[styles.container, { justifyContent: position }]}>
                <Text style={[styles.title, { color: colors.text }]}>fuzzy</Text>
                <Text style={[styles.title, { color: colors.primary }]}>.fun</Text>
            </View>
            {wallet ? <View style={styles.wallet}>{wallet}</View> : null}
        </View>
    )
};

const styles = StyleSheet.create({
    row: {
        flexDirection: "row",
        alignItems: "center",
        minHeight: 40,
    },
    container: {
        flex: 1,
        flexDirection: "row",
        alignItems: 'baseline',
    },
    wallet: {
        marginLeft: 12,
    },
    title: {
        fontSize: 28,
        fontFamily: fonts.heading,
    },
});
