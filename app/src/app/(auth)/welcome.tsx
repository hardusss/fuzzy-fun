import Header from "@/components/ui/Header";
import { View, StyleSheet, Image, useWindowDimensions, Text, Pressable } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import FitMascot from "@/components/mascot/FitMascot";
import NumberedList from "@/components/ui/NumberedList";
import { colors, fonts } from "@/theme";
import { copy } from "@/lib/copy";
import CustomButton from "@/components/ui/Button";
import Toast from "@/components/ui/Toast";
import useOAuthSignIn from "@/features/auth/useOAuthSignIn";
import useGuestSignIn from "@/features/auth/useGuestSignIn";
import type { Provider } from "@supabase/supabase-js";

const LINES_ABOUT = [
    copy.welcome.step1,
    copy.welcome.step2,
    copy.welcome.step3,
];

const AUTH_PROVIDER: Provider = "x";


export default function WelcomeScreen() {
    const { width } = useWindowDimensions();
    const { loading, error, signIn } = useOAuthSignIn(AUTH_PROVIDER);
    const guest = useGuestSignIn();

    // One sign-in at a time: while either is running, both controls ignore taps.
    const busy = loading || guest.loading;
    const toastMessage = error
        ? copy.errors.signInFailed
        : guest.error
            ? copy.errors.generic
            : null;

    return (
        <View style={styles.container}>
            <Image
                source={require('@assets/backgrounds/background.webp')}
                style={styles.background}
                resizeMode="cover"
            />
            <SafeAreaView style={styles.content}>
                <Header position="center" />
                {/* Takes the room that is left: a short phone gets a smaller mascot and the
                    buttons below stay on screen. */}
                <FitMascot pose="cheer" max={width * 0.75} />
                <Text style={styles.tagline}>{copy.welcome.title}</Text>
                <NumberedList lines={LINES_ABOUT} style={styles.steps}/>

                <View style={styles.button}>
                    <CustomButton onPress={busy ? () => {} : signIn} label={loading ? "Loading..." : copy.welcome.signIn}/>
                </View>
                

                <Text style={styles.walletNote}>{copy.welcome.walletNote}</Text>

                <Pressable
                    onPress={guest.signIn}
                    disabled={busy}
                    hitSlop={12}
                    accessibilityRole="button"
                    style={({ pressed }) => [styles.guest, { opacity: pressed || busy ? 0.5 : 1 }]}
                >
                    <Text style={styles.guestLabel}>
                        {guest.loading ? "Loading..." : copy.welcome.guest}
                    </Text>
                </Pressable>
            </SafeAreaView>
            <Toast variant="error" message={toastMessage} />
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
    },
    background: {
        ...StyleSheet.absoluteFill,
        width: '100%',
        height: '100%',
    },
    content: {
        flex: 1,
        padding: 15,
    },
    tagline: {
        fontSize: 32,
        color: colors.text,
        fontFamily: fonts.heading,
        alignSelf: "center",
        paddingTop: 10
    },
    steps: { paddingLeft: 20, paddingRight: 85 },
    walletNote: {
        color: colors.textSecondary,
        fontFamily: fonts.bodyMedium,
        marginTop: 14,
        textAlign: "center",
        paddingHorizontal: 15,
        includeFontPadding: false,
        fontSize: 16
    },
    button: {
        marginTop: 24
    },
    guest: {
        alignSelf: "center",
        marginTop: 12,
        marginBottom: 8,
        paddingVertical: 6,
        paddingHorizontal: 12,
    },
    guestLabel: {
        color: colors.textSecondary,
        fontFamily: fonts.bodySemiBold,
        fontSize: 16,
        includeFontPadding: false,
    }
});