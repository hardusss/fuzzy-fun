import { View, Text, StyleSheet } from "react-native";
import { colors, fonts } from "@/theme";
import { ReactNode } from "react";

interface HeaderProps {
    position: "flex-start" | "center" | "flex-end";
    wallet?: ReactNode
}

export default function Header({ position, wallet }: HeaderProps) {

    return (
        <View>
            <View style={[styles.container, { justifyContent: position }]}>
                <Text style={[styles.title, { color: colors.text }]}>fuzzy</Text>
                <Text style={[styles.title, { color: colors.primary }]}>.fun</Text>
            </View>
        </View>
    )
};

const styles = StyleSheet.create({
    container: {
        width: "100%",
        flexDirection: "row",
        alignItems: 'baseline',
    },
    title: {
        fontSize: 28,
        fontFamily: fonts.heading,
    },
});