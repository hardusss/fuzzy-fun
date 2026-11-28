import { Modal, Pressable, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Mascot from "@/components/mascot/mascot";
import CustomButton from "@/components/ui/Button";
import type { JoinStep } from "@/features/game/actions";
import { copy, t } from "@/lib/copy";
import { sol } from "@/lib/format";
import { colors, fonts } from "@/theme";

interface ConnectWalletSheetProps {
    visible: boolean;
    entryLamports: number;
    // null while idle; otherwise the step the join is on.
    step: JoinStep | null;
    onConnect: () => void;
    onClose: () => void;
}

// Bottom sheet shown when the player taps Join (design 04).
export default function ConnectWalletSheet({ visible, entryLamports, step, onConnect, onClose }: ConnectWalletSheetProps) {
    const insets = useSafeAreaInsets();
    const busy = step !== null;
    const label =
        step === "wallet" ? copy.connect.confirmInWallet : step === "joining" ? copy.connect.joining : copy.connect.connect;

    return (
        <Modal
            visible={visible}
            transparent
            animationType="slide"
            statusBarTranslucent
            navigationBarTranslucent
            onRequestClose={() => { if (!busy) onClose(); }}
        >
            <Pressable style={styles.backdrop} onPress={() => { if (!busy) onClose(); }} />
            <View style={[styles.sheet, { paddingBottom: insets.bottom + 12 }]}>
                <View style={styles.grabber} />

                <View style={styles.top}>
                    <Mascot pose="pointing" size={110} />
                    <Text style={styles.title}>{copy.connect.title}</Text>
                </View>

                <Text style={styles.body}>{t(copy.connect.body, { entry: sol(entryLamports) })}</Text>

                <CustomButton label={label} color={colors.primary} loading={step === "joining"} disabled={busy} onPress={onConnect} />
                <CustomButton label={copy.connect.notNow} variant="text" disabled={busy} onPress={onClose} />
            </View>
        </Modal>
    );
}

const styles = StyleSheet.create({
    backdrop: {
        flex: 1,
        backgroundColor: "rgba(2, 12, 6, 0.7)",
    },
    sheet: {
        backgroundColor: colors.surface,
        borderTopLeftRadius: 28,
        borderTopRightRadius: 28,
        borderWidth: 1.5,
        borderBottomWidth: 0,
        borderColor: colors.border,
        paddingHorizontal: 20,
        paddingTop: 10,
    },
    grabber: {
        alignSelf: "center",
        width: 44,
        height: 4,
        borderRadius: 2,
        backgroundColor: colors.border,
        marginBottom: 12,
    },
    top: {
        flexDirection: "row",
        alignItems: "center",
        gap: 8,
    },
    title: {
        flex: 1,
        color: colors.text,
        fontFamily: fonts.heading,
        fontSize: 22,
        lineHeight: 28,
    },
    body: {
        color: colors.textSecondary,
        fontFamily: fonts.body,
        fontSize: 15,
        lineHeight: 22,
        marginTop: 8,
        marginBottom: 20,
    },
});
