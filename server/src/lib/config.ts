import { Keypair, PublicKey } from '@solana/web3.js';
import bs58 from 'bs58';
import { LAMPORTS_PER_SOL } from '../protocol';

export class ConfigError extends Error {}

export type ChainMode = 'transfer' | 'program';

export interface Config {
  port: number;
  supabaseUrl: string;
  supabaseServiceKey: string;
  solanaRpc: string;
  chainMode: ChainMode;
  programId: PublicKey | null;
  // program mode: seconds after the start before players may refund an unsettled game.
  refundDelaySeconds: number;
  agent: Keypair;
  treasury: PublicKey;
  adminToken: string | null;
  // Firebase service account JSON (raw or base64). Null = no push notifications.
  firebaseServiceAccount: string | null;
  llmApiKey: string | null;
  geminiModel: string;
  gameTopic: string;
  elevenLabsApiKey: string | null;
  // Requests to ElevenLabs at the same time; the free plan allows 2.
  elevenLabsConcurrency: number;
  elevenLabsVoiceId: string | null;
  elevenLabsModel: string;
  game: GameTuning;
}

export interface GameTuning {
  minPlayers: number;
  introMs: number;
  revealMs: number;
  answerGraceMs: number;
  // null = no auto-scheduling.
  autoScheduleMinutes: number | null;
  autoEntryLamports: number;
  totalQuestions: number;
  secondsPerQuestion: number;
}

type Env = Record<string, string | undefined>;

function opt(env: Env, name: string): string | null {
  const v = env[name]?.trim();
  return v ? v : null;
}

function req(env: Env, name: string): string {
  const v = opt(env, name);
  if (!v) throw new ConfigError(`Missing required env var ${name}`);
  return v;
}

function num(env: Env, name: string, def: number, min: number): number {
  const raw = opt(env, name);
  if (raw === null) return def;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < min) {
    throw new ConfigError(`Env var ${name} must be a number >= ${min}, got "${raw}"`);
  }
  return n;
}

function pubkey(name: string, value: string): PublicKey {
  try {
    return new PublicKey(value);
  } catch {
    throw new ConfigError(`Env var ${name} is not a valid Solana public key`);
  }
}

export function solToLamports(sol: number): number {
  return Math.round(sol * LAMPORTS_PER_SOL);
}

export function loadConfig(env: Env = process.env): Config {
  const supabaseUrl = req(env, 'SUPABASE_URL');
  const supabaseServiceKey = req(env, 'SUPABASE_SERVICE_KEY');

  const secret = req(env, 'AGENT_SECRET_KEY');
  let agent: Keypair;
  try {
    // Two common shapes: base58 (what wallets export) and the JSON byte array that
    // solana-keygen writes to id.json: [125,254,...].
    const bytes = secret.startsWith('[') ? Uint8Array.from(JSON.parse(secret) as number[]) : bs58.decode(secret);
    agent = Keypair.fromSecretKey(bytes);
  } catch {
    throw new ConfigError(
      'Env var AGENT_SECRET_KEY is not a valid secret key (base58, or a JSON array of 64 bytes)',
    );
  }

  const mode = opt(env, 'CHAIN_MODE') ?? 'transfer';
  if (mode !== 'transfer' && mode !== 'program') {
    throw new ConfigError(`Env var CHAIN_MODE must be "transfer" or "program", got "${mode}"`);
  }

  const treasuryRaw = opt(env, 'TREASURY_PUBKEY');
  const programRaw = mode === 'program' ? req(env, 'PROGRAM_ID') : opt(env, 'PROGRAM_ID');
  const auto = opt(env, 'AUTO_SCHEDULE_MINUTES');

  return {
    port: num(env, 'PORT', 8787, 1),
    supabaseUrl,
    supabaseServiceKey,
    solanaRpc: opt(env, 'SOLANA_RPC') ?? 'https://api.devnet.solana.com',
    chainMode: mode,
    programId: programRaw ? pubkey('PROGRAM_ID', programRaw) : null,
    refundDelaySeconds: Math.floor(num(env, 'REFUND_DELAY_SECONDS', 86_400, 0)),
    agent,
    // Without a treasury the 10% simply stays in the agent wallet.
    treasury: treasuryRaw ? pubkey('TREASURY_PUBKEY', treasuryRaw) : agent.publicKey,
    adminToken: opt(env, 'ADMIN_TOKEN'),
    firebaseServiceAccount: opt(env, 'FIREBASE_SERVICE_ACCOUNT'),
    llmApiKey: opt(env, 'LLM_API_KEY'),
    geminiModel: opt(env, 'GEMINI_MODEL') ?? 'gemini-3.8-flash,gemini-flash-lite-latest',
    gameTopic: opt(env, 'GAME_TOPIC') ?? 'Solana and crypto basics',
    elevenLabsApiKey: opt(env, 'ELEVENLABS_API_KEY'),
    elevenLabsConcurrency: Math.floor(num(env, 'ELEVENLABS_CONCURRENCY', 1, 1)),
    elevenLabsVoiceId: opt(env, 'ELEVENLABS_VOICE_ID'),
    elevenLabsModel: opt(env, 'ELEVENLABS_MODEL') ?? 'eleven_flash_v2_5',
    game: {
      minPlayers: Math.floor(num(env, 'MIN_PLAYERS', 1, 1)),
      introMs: num(env, 'INTRO_SECONDS', 8, 0) * 1000,
      revealMs: num(env, 'REVEAL_SECONDS', 6, 0) * 1000,
      answerGraceMs: num(env, 'ANSWER_GRACE_MS', 400, 0),
      autoScheduleMinutes: auto === null ? null : num(env, 'AUTO_SCHEDULE_MINUTES', 0, 0.1),
      autoEntryLamports: solToLamports(num(env, 'AUTO_ENTRY_SOL', 0.05, 0.000001)),
      totalQuestions: Math.floor(num(env, 'TOTAL_QUESTIONS', 10, 1)),
      secondsPerQuestion: Math.floor(num(env, 'SECONDS_PER_QUESTION', 10, 1)),
    },
  };
}
