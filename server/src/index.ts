// fuzzy.fun host agent: boots the game engine and serves the HTTP API.

import { createQuestionMaker } from './agent/questions';
import { createVoice } from './agent/voice';
import { createChain } from './chain';
import {
  SupabaseAudioStore,
  SupabaseAuth,
  SupabaseBroadcaster,
  SupabaseStore,
  createSupabase,
} from './db/supabase';
import { Engine } from './game/engine';
import { ConfigError, loadConfig, type Config } from './lib/config';
import { log } from './lib/log';
import { FcmSender, parseServiceAccount } from './push/fcm';
import { PushNotifier, type GameNotifier } from './push/notifier';
import { createRouter } from './routes/router';

let cfg: Config;
try {
  cfg = loadConfig();
} catch (e) {
  if (e instanceof ConfigError) {
    console.error(`fuzzy-fun server: ${e.message}`);
    process.exit(1);
  }
  throw e;
}

const supabase = createSupabase(cfg.supabaseUrl, cfg.supabaseServiceKey);
const store = new SupabaseStore(supabase);
const chain = createChain(cfg);

if (!cfg.llmApiKey) log.warn('LLM_API_KEY is not set: questions come from the built-in bank');
const voiceReady = cfg.elevenLabsApiKey && cfg.elevenLabsVoiceId;
if (!voiceReady) log.warn('ELEVENLABS_API_KEY / ELEVENLABS_VOICE_ID not set: the host is silent');
if (!cfg.adminToken) log.warn('ADMIN_TOKEN is not set: POST /admin/games is disabled');

// Push notifications are optional: without the Firebase key the game runs the same.
let notifier: GameNotifier | undefined;
if (cfg.firebaseServiceAccount) {
  try {
    const sender = new FcmSender(parseServiceAccount(cfg.firebaseServiceAccount));
    notifier = new PushNotifier(store, sender, Date.now, (id) => engine.game(id));
  } catch (e) {
    log.warn('FIREBASE_SERVICE_ACCOUNT is not a valid service account key: no push notifications', e);
  }
} else {
  log.warn('FIREBASE_SERVICE_ACCOUNT is not set: no push notifications');
}

const engine: Engine = new Engine({
  store,
  chain,
  broadcaster: new SupabaseBroadcaster(supabase),
  questions: createQuestionMaker(cfg.llmApiKey ? { apiKey: cfg.llmApiKey, model: cfg.geminiModel } : null),
  voice: createVoice(
    cfg.elevenLabsApiKey && cfg.elevenLabsVoiceId
      ? {
          apiKey: cfg.elevenLabsApiKey,
          voiceId: cfg.elevenLabsVoiceId,
          model: cfg.elevenLabsModel,
          concurrency: cfg.elevenLabsConcurrency,
        }
      : null,
    new SupabaseAudioStore(supabase),
  ),
  tuning: cfg.game,
  defaultTopic: cfg.gameTopic,
  notifier,
});

const handle = createRouter({
  store,
  auth: new SupabaseAuth(supabase),
  chain,
  engine,
  adminToken: cfg.adminToken,
});

const server = Bun.serve({ port: cfg.port, hostname: '0.0.0.0', fetch: handle });
log.info(
  `listening on http://0.0.0.0:${server.port} - chain mode ${cfg.chainMode}, ` +
    `agent ${cfg.agent.publicKey.toBase58()}, treasury ${cfg.treasury.toBase58()}`,
);

engine.boot().catch((e) => {
  log.loud('boot failed: could not read games from the database (is the migration applied?)', e);
});

process.on('unhandledRejection', (e) => log.error('unhandled rejection', e));
