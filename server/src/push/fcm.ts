// Sends notifications through Firebase Cloud Messaging (HTTP v1), which is the only way
// to reach an Android phone whose app is closed. Needs a Firebase service account:
// FIREBASE_SERVICE_ACCOUNT is the path to its JSON key file, or the JSON, or base64 of it.

import { createSign } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { log } from '../lib/log';

export interface PushMessage {
  title: string;
  body: string;
  // Extra values for the app. `kind` says which notification this is.
  data: Record<string, string>;
  // Notifications with the same tag replace each other on the phone.
  tag?: string;
}

export interface PushSender {
  // Sends to every token. Resolves with the tokens FCM says no longer exist.
  send(tokens: string[], message: PushMessage): Promise<string[]>;
}

export interface ServiceAccount {
  project_id: string;
  client_email: string;
  private_key: string;
}

// Accepts a path to the downloaded key file, the JSON itself on one line, or base64 of it
// (the last is the easiest to put in a host's env settings).
export function parseServiceAccount(raw: string): ServiceAccount {
  const value = raw.trim();
  let text: string;
  if (value.startsWith('{')) text = value;
  else if (value.endsWith('.json') && existsSync(value)) text = readFileSync(value, 'utf8');
  else text = Buffer.from(value, 'base64').toString('utf8');
  const json = JSON.parse(text) as Partial<ServiceAccount>;
  if (!json.project_id || !json.client_email || !json.private_key) {
    throw new Error('missing project_id, client_email or private_key');
  }
  return { project_id: json.project_id, client_email: json.client_email, private_key: json.private_key };
}

const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const SCOPE = 'https://www.googleapis.com/auth/firebase.messaging';
const CONCURRENCY = 20;

const b64url = (input: string | Buffer) => Buffer.from(input).toString('base64url');

// The signed request Google exchanges for a short-lived access token.
export function signedJwt(account: ServiceAccount, nowSeconds: number): string {
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(
    JSON.stringify({
      iss: account.client_email,
      scope: SCOPE,
      aud: TOKEN_URL,
      iat: nowSeconds,
      exp: nowSeconds + 3600,
    }),
  );
  const signature = createSign('RSA-SHA256').update(`${header}.${claims}`).sign(account.private_key);
  return `${header}.${claims}.${b64url(signature)}`;
}

export function fcmBody(token: string, message: PushMessage): unknown {
  return {
    message: {
      token,
      notification: { title: message.title, body: message.body },
      data: message.data,
      android: {
        priority: 'HIGH',
        notification: { channel_id: 'default', ...(message.tag ? { tag: message.tag } : {}) },
      },
    },
  };
}

export class FcmSender implements PushSender {
  private access: { token: string; expiresAt: number } | null = null;

  constructor(
    private readonly account: ServiceAccount,
    private readonly fetcher: typeof fetch = fetch,
  ) {}

  private async accessToken(): Promise<string> {
    const now = Date.now();
    if (this.access && this.access.expiresAt > now + 60_000) return this.access.token;
    const res = await this.fetcher(TOKEN_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
        assertion: signedJwt(this.account, Math.floor(now / 1000)),
      }),
    });
    const json = (await res.json().catch(() => null)) as { access_token?: string; expires_in?: number } | null;
    if (!res.ok || !json?.access_token) throw new Error(`FCM auth failed: HTTP ${res.status}`);
    this.access = { token: json.access_token, expiresAt: now + (json.expires_in ?? 3600) * 1000 };
    return this.access.token;
  }

  async send(tokens: string[], message: PushMessage): Promise<string[]> {
    if (tokens.length === 0) return [];
    const access = await this.accessToken();
    const url = `https://fcm.googleapis.com/v1/projects/${this.account.project_id}/messages:send`;
    const dead: string[] = [];
    let failed = 0;

    const queue = [...tokens];
    const worker = async () => {
      for (let token = queue.pop(); token !== undefined; token = queue.pop()) {
        try {
          const res = await this.fetcher(url, {
            method: 'POST',
            headers: { authorization: `Bearer ${access}`, 'content-type': 'application/json' },
            body: JSON.stringify(fcmBody(token, message)),
          });
          if (res.ok) continue;
          // 404 UNREGISTERED: the app was uninstalled or the token rotated.
          if (res.status === 404) dead.push(token);
          else failed++;
        } catch {
          failed++;
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(CONCURRENCY, tokens.length) }, worker));

    if (failed > 0) log.warn(`push "${message.data.kind}": ${failed} of ${tokens.length} failed`);
    return dead;
  }
}
