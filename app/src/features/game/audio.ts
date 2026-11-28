import { createAudioPlayer, setAudioModeAsync, type AudioPlayer } from 'expo-audio';
import { useSettings } from '@/store/settings';

// One player for the host's voice. A new line replaces the one that is playing.
let player: AudioPlayer | null = null;
let lastUrl: string | null = null;
let modeSet = false;

export function playVoice(url: string | null | undefined): void {
  if (!url || !useSettings.getState().sound) return;
  // The same event can arrive twice (Realtime and the catch-up poll).
  if (url === lastUrl) return;
  lastUrl = url;

  try {
    if (!modeSet) {
      modeSet = true;
      setAudioModeAsync({ playsInSilentMode: true }).catch(() => {});
    }
    if (!player) {
      player = createAudioPlayer({ uri: url });
    } else {
      player.replace({ uri: url });
    }
    player.play();
  } catch {
    // Sound is a nice-to-have; the game goes on without it.
  }
}

export function stopVoice(): void {
  try {
    player?.pause();
  } catch {
    // ignore
  }
  lastUrl = null;
}
