import { Image, ImageBackground, StyleSheet, Text } from 'react-native';

import { mascot } from '@assets/mascot';
import { colors } from '@/theme';

// Placeholder screen: proves that the background, mascot and theme are wired up.
// Replace it with the welcome screen (see docs/design/screens.png).
export default function Index() {
  return (
    <ImageBackground
      source={require('../../assets/backgrounds/background.webp')}
      resizeMode="cover"
      style={styles.screen}
    >
      <Image source={mascot.idle} resizeMode="contain" style={styles.mascot} />
      <Text style={styles.title}>
        fuzzy<Text style={styles.accent}>.fun</Text>
      </Text>
      <Text style={styles.note}>Scaffold is ready. Start building.</Text>
    </ImageBackground>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg },
  mascot: { width: 280, height: 280 },
  title: { marginTop: 8, fontSize: 40, fontWeight: '800', color: colors.text },
  accent: { color: colors.primary },
  note: { marginTop: 8, fontSize: 16, color: colors.textSecondary },
});
