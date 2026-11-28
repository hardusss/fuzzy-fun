import Header from "@/components/ui/Header";
import { View, StyleSheet, Image, useWindowDimensions, Text} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Mascot from "@/components/mascot/mascot";
import ListAboutApp from "@/components/ui/NumberedList";
import { colors, fonts } from "@/theme";
import { copy } from "@/lib/copy";
import CustomButton from "@/components/ui/Button";
import useOAuthSignIn from "@/features/auth/useOAuthSignIn";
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

    return (
        <View style={styles.container}>
            <Image
                source={require('@assets/backgrounds/background.webp')}
                style={styles.background}
                resizeMode="cover"
            />
            <SafeAreaView style={styles.content}>
                <Header position="center" />
                <View style={styles.mascotContainer}>
                    <Mascot pose="cheer" size={width * 0.75} />
                </View>
                <Text style={styles.tagline}>{copy.welcome.title}</Text>
                <ListAboutApp lines={LINES_ABOUT}/>

                <CustomButton onPress={signIn} label={copy.welcome.signIn}/>
            </SafeAreaView>
        </View>
    );
}

const styles = StyleSheet.create({
    container: {
        flex: 1,
        alignItems: "center"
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
    mascotContainer: {
        alignItems: 'center',
    },
    tagline: {
        fontSize: 32,
        color: colors.text,
        fontFamily: fonts.heading,
        alignSelf: "center",
        paddingTop: 10
    }
});