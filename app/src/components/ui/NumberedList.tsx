import { View, StyleSheet, Text, FlatList } from "react-native";
import { colors, fonts } from "@/theme";

interface ListAboutAppProps {
    lines: string[];
};

export default function ListAboutApp({ lines }: ListAboutAppProps) {
    return (
        <View>
            {lines.map((line, index) => (
                <View key={index} style={styles.container}>
                    <View style={styles.badge}>
                        <Text style={styles.num}>{index + 1}</Text>
                    </View>
                    <Text style={styles.text}>{line}</Text>
                </View>
            ))}
        </View>
    );
}

const BADGE_SIZE = 40;

const styles = StyleSheet.create({
    container: {
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        maxWidth: "75%",
        marginVertical: 10,
    },
    badge: {
        width: BADGE_SIZE,
        height: BADGE_SIZE,
        borderRadius: BADGE_SIZE / 2,
        justifyContent: "center",
        alignItems: "center",
        backgroundColor: colors.border,
        borderWidth: 2,
        borderColor: colors.primary,
    },
    num: {
        fontSize: 16,
        color: colors.primary,
        fontFamily: fonts.heading,
        includeFontPadding: false,
    },
    text: {
        flex: 1,
        color: colors.text,
        fontFamily: fonts.bodySemiBold,
        fontSize: 16,
    },
})