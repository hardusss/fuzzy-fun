import { StyleSheet, Text, View } from "react-native";
import { shortAddress } from "@/lib/format";
import { colors, fonts, radius } from "@/theme";

// "7xKp...3fQa" pill for the header.
export default function WalletChip({ address }: { address: string }) {
    return (
        <View style={styles.chip}>
            <Text style={styles.text}>{shortAddress(address)}</Text>
        </View>
    );
}

const styles = StyleSheet.create({
    chip: {
        paddingVertical: 7,
        paddingHorizontal: 12,
        borderRadius: radius.pill,
        borderWidth: 1.5,
        borderColor: colors.border,
        backgroundColor: colors.surface,
    },
    text: { color: colors.textSecondary, fontFamily: fonts.bodyMedium, fontSize: 13, includeFontPadding: false },
});
