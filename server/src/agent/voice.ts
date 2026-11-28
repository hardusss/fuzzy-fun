// The host's voice: ElevenLabs text-to-speech, mp3 uploaded to the public `audio` bucket.
// Everything here is best effort - no key or a failed call means a null URL and a silent game.

import type { AudioStore } from '../db/types';
import { log } from '../lib/log';

export interface Voice {
  readonly enabled: boolean;
  // Speaks `text`, stores it at `path` and returns the public URL, or null.
  say(text: string, path: string): Promise<string | null>;
}

export interface ElevenLabsOptions {
  apiKey: string;
  voiceId: string;
  model: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  // How many requests may run at once. ElevenLabs caps this per plan (2 on the free one).
  concurrency?: number;
  // Waits between retries of a rate-limited request; tests pass a short one.
  retryDelayMs?: number;
}

export class ElevenLabsError extends Error {
  constructor(
    readonly status: number,
    body: string,
  ) {
    super(`ElevenLabs ${status}: ${body.slice(0, 300)}`);
    this.name = 'ElevenLabsError';
  }
}

// Too many at once (429) or the voice is busy (409): worth another try a moment later.
const RETRYABLE = new Set([409, 429]);
const MAX_RETRIES = 3;
// Not allowed with this key or plan (401, 402, 403): asking again only makes it worse.
const REFUSED = new Set([401, 402, 403]);
const REFUSED_PAUSE_MS = 10 * 60_000;

export async function textToSpeech(opts: ElevenLabsOptions, text: string): Promise<Uint8Array> {
  const fetchFn = opts.fetchFn ?? fetch;
  const url =
    `https://api.elevenlabs.io/v1/text-to-speech/${encodeURIComponent(opts.voiceId)}` +
    `?output_format=mp3_44100_128`;
  const res = await fetchFn(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'xi-api-key': opts.apiKey, accept: 'audio/mpeg' },
    body: JSON.stringify({ text, model_id: opts.model }),
    signal: AbortSignal.timeout(opts.timeoutMs ?? 30_000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new ElevenLabsError(res.status, body);
  }
  const bytes = new Uint8Array(await res.arrayBuffer());
  if (bytes.length === 0) throw new Error('ElevenLabs returned no audio');
  return bytes;
}

export const silentVoice: Voice = {
  enabled: false,
  async say() {
    return null;
  },
};

export function createVoice(eleven: ElevenLabsOptions | null, storage: AudioStore): Voice {
  if (!eleven) return silentVoice;

  // Every line of every game goes through this one queue, so the account's limit on
  // parallel requests holds no matter how many callers there are.
  const limit = Math.max(1, eleven.concurrency ?? 1);
  let running = 0;
  const waiting: (() => void)[] = [];
  const acquire = async () => {
    if (running >= limit) await new Promise<void>((resolve) => waiting.push(resolve));
    running++;
  };
  const release = () => {
    running--;
    waiting.shift()?.();
  };

  // After the service refuses the key or the plan, stay quiet for a while.
  let refusedUntil = 0;
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

  async function speak(text: string): Promise<Uint8Array> {
    for (let attempt = 0; ; attempt++) {
      try {
        return await textToSpeech(eleven!, text);
      } catch (e) {
        const status = e instanceof ElevenLabsError ? e.status : 0;
        if (!RETRYABLE.has(status) || attempt >= MAX_RETRIES) throw e;
        await sleep((eleven!.retryDelayMs ?? 1_500) * 2 ** attempt);
      }
    }
  }

  return {
    enabled: true,
    async say(text, path) {
      if (Date.now() < refusedUntil) return null;
      await acquire();
      try {
        if (Date.now() < refusedUntil) return null;
        const mp3 = await speak(text);
        return await storage.upload(path, mp3);
      } catch (e) {
        if (e instanceof ElevenLabsError && REFUSED.has(e.status)) {
          refusedUntil = Date.now() + REFUSED_PAUSE_MS;
          log.warn(`voice: ElevenLabs refused the request, the host stays silent for 10 minutes. ${e.message}`);
        } else {
          log.warn(`voice: ${path} failed, going on without it: ${e instanceof Error ? e.message : String(e)}`);
        }
        return null;
      } finally {
        release();
      }
    },
  };
}
