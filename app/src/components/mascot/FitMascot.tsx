import { useState } from "react";
import { View, type StyleProp, type ViewStyle } from "react-native";
import type { MascotPose } from "@assets/mascot";
import Mascot from "@/components/mascot/mascot";

interface FitMascotProps {
    pose: MascotPose;
    // The size on a tall screen. On a short one the mascot shrinks to the room there is.
    max: number;
    style?: StyleProp<ViewStyle>;
}

// Takes the free space between the blocks above and below it and draws the mascot as
// large as fits, so a short phone gets a smaller mascot and not an overlapping one.
export default function FitMascot({ pose, max, style }: FitMascotProps) {
    const [room, setRoom] = useState<number | null>(null);
    return (
        <View
            style={[{ flex: 1, alignItems: "center", justifyContent: "center", overflow: "hidden" }, style]}
            onLayout={(event) => setRoom(event.nativeEvent.layout.height)}
        >
            {room !== null && room >= 48 ? <Mascot pose={pose} size={Math.min(max, room)} /> : null}
        </View>
    );
}
