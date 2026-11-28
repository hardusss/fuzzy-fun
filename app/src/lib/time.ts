import { useEffect, useState } from 'react';
import { api } from '@/lib/api';

// The server owns the clock. Every deadline is in server time, so the app measures
// how far its own clock is off once and applies that everywhere.
let offsetMs = 0;
let synced = false;

export async function syncClock(): Promise<void> {
  // Three samples, keep the one with the shortest round trip: it has the least error.
  let best = Infinity;
  for (let i = 0; i < 3; i++) {
    try {
      const sentAt = Date.now();
      const { now } = await api.time();
      const receivedAt = Date.now();
      const roundTrip = receivedAt - sentAt;
      if (roundTrip < best) {
        best = roundTrip;
        offsetMs = now - (sentAt + roundTrip / 2);
        synced = true;
      }
    } catch {
      // Keep the previous offset.
    }
  }
}

export function isClockSynced(): boolean {
  return synced;
}

export function serverNow(): number {
  return Date.now() + offsetMs;
}

// Re-renders the caller on an interval and returns the current server time.
export function useServerNow(intervalMs = 250): number {
  const [now, setNow] = useState(serverNow);
  useEffect(() => {
    const id = setInterval(() => setNow(serverNow()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}
