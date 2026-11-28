import { View, StyleSheet, Text } from "react-native";
import { colors, fonts } from "@/theme";
import { copy } from "@/lib/copy";

interface GameInfoProps {
    startsAt: string;
    pot: number;
    potToken: string;
    playersCount: number;
};

export default function GameInfo({ startsAt, pot, potToken, playersCount }: GameInfoProps){
    return (
        <View style={styles.container}>
            <Text style={styles.nextGame}>{copy.home.nextGame.toUpperCase()} {'\u2022'} {startsAt.toUpperCase()}</Text>
            <Text style={styles.pot}>{pot} {potToken}</Text>
            <Text style={styles.players}>{copy.home.inThePot} {'\u2022'} {copy.home.players.replace("{count}", playersCount.toString())}</Text>
        </View>
    )
};


const styles = StyleSheet.create({
    container: {
        alignItems: "center"
    },
    nextGame: {
        color: colors.textSecondary,
        fontSize: 14,
        fontFamily: fonts.body,
        includeFontPadding: false
    },
    pot: {
        color: colors.text,
        fontSize: 52,
        fontFamily: fonts.heading,
        includeFontPadding: false
    },
    players: {
        color: colors.textSecondary,
        fontSize: 16,
        fontFamily: fonts.body,
        includeFontPadding: false
    }
})