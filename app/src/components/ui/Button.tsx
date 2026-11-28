import { TouchableOpacity, Text, StyleSheet, View } from "react-native";
import { colors, fonts } from "@/theme";

interface CustomButtonProps {
    label: string;
    onPress: () => void;
};

export default function CustomButton({ label, onPress }: CustomButtonProps){
    return (
        <View style={styles.container}>
            <TouchableOpacity onPress={onPress} style={styles.button}>
            <Text style={styles.label}>{label}</Text>
        </TouchableOpacity>
        </View>
        
    );
};


const styles = StyleSheet.create({
    container: { flex: 1, marginTop: 40, marginLeft: "-5%" },
    button: {
        width: "105%",
        height: "28%",
        backgroundColor: colors.text,
        borderRadius: 22,
        justifyContent: "center",
        alignItems: "center",
    },
    label: {
        color: colors.onPrimary,
        fontFamily: fonts.heading,
        fontSize: 20,
    }
})