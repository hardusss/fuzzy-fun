import { describe, expect, test } from 'bun:test';
import { generateKeyPairSync, createVerify } from 'node:crypto';
import { rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { MemoryStore } from '../db/memory';
import type { Game, Player } from '../db/types';
import type { FinishedEvent } from '../protocol';
import { FcmSender, fcmBody, parseServiceAccount, signedJwt, type PushMessage, type PushSender } from './fcm';
import { JOIN_PUSH_INTERVAL_MS, PushNotifier } from './notifier';

const SOL = 1_000_000_000;

class FakeSender implements PushSender {
  sent: { tokens: string[]; message: PushMessage }[] = [];
  dead: string[] = [];
  async send(tokens: string[], message: PushMessage) {
    this.sent.push({ tokens: [...tokens].sort(), message });
    return this.dead;
  }
}

function game(patch: Partial<Game> = {}): Game {
  return {
    id: 'g1',
    status: 'scheduled',
    startsAt: 10 * 60_000,
    entryLamports: SOL / 20,
    potLamports: 3 * (SOL / 20),
    playersCount: 3,
    totalQuestions: 10,
    secondsPerQuestion: 5,
    chainRef: 'x',
    settleSignature: null,
    winnersCount: 0,
    payoutLamports: 0,
    refunded: false,
    finishedEvent: null,
    introAudioUrl: null,
    ...patch,
  };
}

function finishedEvent(patch: Partial<FinishedEvent> = {}): FinishedEvent {
  return {
    type: 'finished',
    playersCount: 3,
    potLamports: 3 * (SOL / 20),
    winnersCount: 1,
    payoutLamports: 135_000_000,
    refunded: false,
    claimRefund: false,
    signature: 'sig',
    winners: [],
    audioUrl: null,
    nextGameAt: null,
    ...patch,
  };
}

// Three players (a, b, c) with one device each, plus d who is not in the game.
async function world() {
  const store = new MemoryStore();
  const sender = new FakeSender();
  let now = 0;
  for (const id of ['a', 'b', 'c']) {
    await store.upsertPlayer({
      gameId: 'g1',
      userId: id,
      wallet: `w-${id}`,
      joinSignature: `s-${id}`,
      status: 'in',
      outQuestion: null,
      outReason: null,
      joinedAt: 0,
    } as Player);
  }
  for (const id of ['a', 'b', 'c', 'd']) await store.savePushToken(id, `token-${id}-padding-padding`);
  const current = { game: game() };
  const notifier = new PushNotifier(store, sender, () => now, () => current.game);
  const settle = () => new Promise((r) => setTimeout(r, 15));
  return { store, sender, notifier, current, settle, setNow: (t: number) => (now = t) };
}

const short = (tokens: string[]) => tokens.map((t) => t.slice(6, 7));

describe('PushNotifier', () => {
  test('a new game and the 5-minute warning go to every device', async () => {
    const w = await world();
    w.notifier.scheduled(game());
    w.notifier.startingSoon(game());
    await w.settle();
    expect(w.sender.sent.map((s) => short(s.tokens))).toEqual([['a', 'b', 'c', 'd'], ['a', 'b', 'c', 'd']]);
    expect(w.sender.sent[0]!.message.body).toBe('Entry 0.05 SOL. Starts in 10 min.');
    expect(w.sender.sent[1]!.message.body).toBe('The pot is 0.15 SOL. 3 players are in.');
  });

  test('the 1-minute warning goes to players only', async () => {
    const w = await world();
    w.notifier.startingNow(game());
    await w.settle();
    expect(short(w.sender.sent[0]!.tokens)).toEqual(['a', 'b', 'c']);
  });

  test('a join is pushed to the other players, not to the joiner', async () => {
    const w = await world();
    w.notifier.joined(game(), 'c', 'carol');
    await w.settle();
    expect(w.sender.sent).toHaveLength(1);
    expect(short(w.sender.sent[0]!.tokens)).toEqual(['a', 'b']);
    expect(w.sender.sent[0]!.message.title).toBe('0.15 SOL in the pot · 3 players');
    expect(w.sender.sent[0]!.message.body).toBe('@carol joined');
  });

  test('joins inside the interval are rolled into one later push', async () => {
    const w = await world();
    w.notifier.joined(game(), 'a', 'alice');
    await w.settle();
    expect(w.sender.sent).toHaveLength(1);

    // Two more join right after: nothing is sent yet.
    w.setNow(1_000);
    w.notifier.joined(game(), 'b', 'bob');
    w.notifier.joined(game(), 'c', 'carol');
    await w.settle();
    expect(w.sender.sent).toHaveLength(1);
    expect(JOIN_PUSH_INTERVAL_MS).toBeGreaterThan(1_000);
  });

  test('winners are told they won; nobody else is', async () => {
    const w = await world();
    w.notifier.finished(game(), finishedEvent(), ['a']);
    await w.settle();
    expect(w.sender.sent).toHaveLength(1);
    expect(short(w.sender.sent[0]!.tokens)).toEqual(['a']);
    expect(w.sender.sent[0]!.message.title).toBe('You won 0.135 SOL');
  });

  test('a payout that failed is not announced', async () => {
    const w = await world();
    w.notifier.finished(game(), finishedEvent({ signature: null }), ['a']);
    await w.settle();
    expect(w.sender.sent).toHaveLength(0);
  });

  test('a refunded game tells the players how the entry comes back', async () => {
    const w = await world();
    w.notifier.finished(game(), finishedEvent({ refunded: true, winnersCount: 0, payoutLamports: 0 }), []);
    w.notifier.finished(game(), finishedEvent({ refunded: true, claimRefund: true, winnersCount: 0 }), []);
    await w.settle();
    expect(short(w.sender.sent[0]!.tokens)).toEqual(['a', 'b', 'c']);
    expect(w.sender.sent[0]!.message.body).toBe('Your 0.05 SOL is back in your wallet.');
    expect(w.sender.sent[1]!.message.body).toBe('Open fuzzy.fun to take your 0.05 SOL back.');
  });

  test('tokens the service reports as gone are deleted', async () => {
    const w = await world();
    w.sender.dead = ['token-d-padding-padding'];
    w.notifier.startingSoon(game());
    await w.settle();
    expect(await w.store.pushTokens(['d'])).toEqual([]);
    expect(await w.store.pushTokens(['a'])).toHaveLength(1);
  });

  test('a sender that throws does not throw into the game', async () => {
    const w = await world();
    w.sender.send = async () => {
      throw new Error('fcm down');
    };
    w.notifier.startingSoon(game());
    await w.settle();
  });
});

describe('FCM', () => {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const account = {
    project_id: 'demo-project',
    client_email: 'push@demo-project.iam.gserviceaccount.com',
    private_key: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
  };

  test('the service account is read raw or base64', () => {
    const raw = JSON.stringify(account);
    expect(parseServiceAccount(raw).project_id).toBe('demo-project');
    expect(parseServiceAccount(Buffer.from(raw).toString('base64')).client_email).toBe(account.client_email);
    expect(() => parseServiceAccount('{"project_id":"x"}')).toThrow();

    const file = `${tmpdir()}/fuzzy-test-service-account-${process.pid}.json`;
    writeFileSync(file, JSON.stringify(account, null, 2));
    try {
      expect(parseServiceAccount(file).project_id).toBe('demo-project');
    } finally {
      rmSync(file);
    }
  });

  test('the auth request is a valid RS256 JWT for the messaging scope', () => {
    const [header, claims, signature] = signedJwt(account, 1_000).split('.') as [string, string, string];
    expect(JSON.parse(Buffer.from(header, 'base64url').toString())).toEqual({ alg: 'RS256', typ: 'JWT' });
    const body = JSON.parse(Buffer.from(claims, 'base64url').toString());
    expect(body.iss).toBe(account.client_email);
    expect(body.scope).toBe('https://www.googleapis.com/auth/firebase.messaging');
    expect(body.exp - body.iat).toBe(3600);
    const ok = createVerify('RSA-SHA256').update(`${header}.${claims}`).verify(publicKey, Buffer.from(signature, 'base64url'));
    expect(ok).toBe(true);
  });

  test('sends one request per token, reuses the access token, reports dead tokens', async () => {
    const calls: { url: string; body: string }[] = [];
    const fetcher = (async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), body: String(init?.body) });
      if (String(url).includes('oauth2')) return Response.json({ access_token: 'access', expires_in: 3600 });
      return String(init?.body).includes('gone') ? new Response('{}', { status: 404 }) : Response.json({ name: 'ok' });
    }) as typeof fetch;

    const sender = new FcmSender(account, fetcher);
    const message = { title: 't', body: 'b', data: { kind: 'won', gameId: 'g1' }, tag: 'game:g1' };
    expect(await sender.send(['alive-token', 'gone-token'], message)).toEqual(['gone-token']);
    await sender.send(['alive-token'], message);

    expect(calls.filter((c) => c.url.includes('oauth2'))).toHaveLength(1);
    const sends = calls.filter((c) => c.url.includes('fcm.googleapis.com'));
    expect(sends).toHaveLength(3);
    expect(sends[0]!.url).toBe('https://fcm.googleapis.com/v1/projects/demo-project/messages:send');
    expect(fcmBody('tok', message)).toEqual({
      message: {
        token: 'tok',
        notification: { title: 't', body: 'b' },
        data: { kind: 'won', gameId: 'g1' },
        android: { priority: 'HIGH', notification: { channel_id: 'default', tag: 'game:g1' } },
      },
    });
  });
});
