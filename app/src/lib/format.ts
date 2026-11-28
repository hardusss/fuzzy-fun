import { LAMPORTS_PER_SOL } from '@/types/protocol';

// 42500000000 -> "42.5", 50000000 -> "0.05", 1820000000 -> "1.82"
export function sol(lamports: number, maxDecimals = 2): string {
  const value = lamports / LAMPORTS_PER_SOL;
  // Small amounts keep more digits so 0.005 does not turn into 0.01.
  const decimals = value !== 0 && Math.abs(value) < 0.1 ? Math.max(maxDecimals, 3) : maxDecimals;
  return Number(value.toFixed(decimals)).toString();
}

// "7xKp...3fQa"
export function shortAddress(address: string): string {
  return address.length <= 10 ? address : `${address.slice(0, 4)}...${address.slice(-4)}`;
}

export function atHandle(handle: string): string {
  return handle.startsWith('@') ? handle : `@${handle}`;
}

// 768000 -> "12:48", 3725000 -> "1:02:05"
export function clock(ms: number): string {
  const total = Math.max(0, Math.ceil(ms / 1000));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n: number) => n.toString().padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

// "Today 20:00", "Tomorrow 20:00", "Mon 20:00" in the phone's time zone.
export function dayAndTime(timestamp: number, now = Date.now()): string {
  const date = new Date(timestamp);
  const time = `${date.getHours().toString().padStart(2, '0')}:${date.getMinutes().toString().padStart(2, '0')}`;
  const startOfDay = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const days = Math.round((startOfDay(date) - startOfDay(new Date(now))) / 86_400_000);
  if (days === 0) return `Today ${time}`;
  if (days === 1) return `Tomorrow ${time}`;
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][date.getDay()];
  return `${weekday} ${time}`;
}

// "now", "8s", "21s", "3m"
export function ago(timestamp: number, now: number): string {
  const seconds = Math.max(0, Math.floor((now - timestamp) / 1000));
  if (seconds < 3) return 'now';
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m`;
}

export function explorerTxUrl(signature: string): string {
  return `https://explorer.solana.com/tx/${signature}?cluster=devnet`;
}
