import { Image } from "react-native";
import { mascot, MascotPose } from "@assets/mascot";

interface MascotProps {
    size: number;
    pose: MascotPose;
}

export default function Mascot({ size, pose }: MascotProps) {
    return <Image source={mascot[pose]} 
                  style={{ width: size, height: size }}
                  resizeMode="contain" />;
};