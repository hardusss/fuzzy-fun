import { TouchableOpacity, Text, StyleSheet, View, StyleProp, TouchableOpacityProps } from "react-native";
import { colors, fonts } from "@/theme";

interface CustomButtonProps {
    label: string;
    color?: string;
    onPress: () => void;
};

export default function CustomButton({ label, color = colors.text, onPress }: CustomButtonProps){
    return (
        <View style={styles.container}>
            <TouchableOpacity onPress={onPress} style={[styles.button, {backgroundColor: color}]}>
            <Text style={styles.label}>{label}</Text>
        </TouchableOpacity>
        </View>
        
    );
};


const styles = StyleSheet.create({
    container: { flex: 1 },
    button: {
        height: 68,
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