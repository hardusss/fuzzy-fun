import { describe, expect, test } from 'bun:test';
import { QUESTION_BANK } from './bank';
import { hostLines, formatSol } from './lines';
import {
  createQuestionMaker,
  fromBank,
  shuffleOptions,
  validateBatch,
  validateDraft,
  type DraftQuestion,
} from './questions';
import { createVoice } from './voice';
import { MemoryAudioStore } from '../db/memory';

const good: DraftQuestion = {
  text: 'What is the smallest unit of SOL?',
  options: ['Lamport', 'Satoshi', 'Gwei', 'Wei'],
  correct: 0,
  topic: 'SOL basics',
  explanation: 'One SOL is one billion lamports.',
};

function geminiReply(payload: unknown, status = 200): Response {
  const body = { candidates: [{ content: { parts: [{ text: 'thinking', thought: true }, { text: JSON.stringify(payload) }] } }] };
  return new Response(JSON.stringify(body), { status });
}

function many(n: number): DraftQuestion[] {
  return Array.from({ length: n }, (_, i) => ({ ...good, text: `Question number ${i}?` }));
}

describe('validateDraft', () => {
  test('accepts a well-formed question', () => {
    expect(validateDraft(good)).toEqual(good);
  });
  test('rejects bad shapes', () => {
    expect(validateDraft(null)).toBeNull();
    expect(validateDraft({ ...good, options: ['a', 'b', 'c'] })).toBeNull();
    expect(validateDraft({ ...good, options: ['a', 'b', 'c', ' '] })).toBeNull();
    expect(validateDraft({ ...good, options: ['Same', 'same ', 'c', 'd'] })).toBeNull();
    expect(validateDraft({ ...good, correct: 4 })).toBeNull();
    expect(validateDraft({ ...good, correct: 1.5 })).toBeNull();
    expect(validateDraft({ ...good, correct: '0' })).toBeNull();
    expect(validateDraft({ ...good, text: '' })).toBeNull();
    expect(validateDraft({ ...good, text: 'x'.repeat(200) })).toBeNull();
    expect(validateDraft({ ...good, explanation: '' })).toBeNull();
    expect(validateDraft({ ...good, topic: 7 })).toBeNull();
  });
});

describe('validateBatch', () => {
  test('drops invalid and duplicate questions', () => {
    const batch = { questions: [good, { ...good, text: ' what is the smallest unit of sol? ' }, { ...good, correct: 9 }, { ...good, text: 'Another one?' }] };
    expect(validateBatch(batch).map((q) => q.text)).toEqual([good.text, 'Another one?']);
  });
  test('garbage gives an empty list', () => {
    expect(validateBatch('nope')).toEqual([]);
    expect(validateBatch({ questions: 'nope' })).toEqual([]);
  });
});

describe('shuffleOptions', () => {
  test('the right answer follows its text, and lands everywhere equally often', () => {
    const counts = [0, 0, 0, 0];
    for (let i = 0; i < 4000; i++) {
      const s = shuffleOptions(good);
      expect(s.options[s.correct]).toBe('Lamport');
      expect([...s.options].sort()).toEqual([...good.options].sort());
      counts[s.correct] = (counts[s.correct] ?? 0) + 1;
    }
    for (const c of counts) expect(c).toBeGreaterThan(850);
  });
});

describe('the built-in bank', () => {
  test('holds at least 20 valid, distinct questions', () => {
    expect(QUESTION_BANK.length).toBeGreaterThanOrEqual(20);
    expect(validateBatch(QUESTION_BANK).length).toBe(QUESTION_BANK.length);
  });
  test('fromBank picks distinct questions', () => {
    const picked = fromBank(10);
    expect(new Set(picked.map((q) => q.text)).size).toBe(10);
  });
});

describe('createQuestionMaker', () => {
  test('without a key it uses the bank', async () => {
    const { questions, source } = await createQuestionMaker(null).make(10, 'anything');
    expect(source).toBe('bank');
    expect(questions.map((q) => q.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  test('uses Gemini output, with the documented request shape', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchFn = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return geminiReply({ questions: many(8) });
    }) as unknown as typeof fetch;
    const maker = createQuestionMaker({ apiKey: 'k', model: 'some-flash', fetchFn });
    const { questions, source } = await maker.make(5, 'Solana');
    expect(source).toBe('gemini');
    expect(questions.length).toBe(5);
    expect(questions.every((q) => q.options[q.correct] === 'Lamport')).toBe(true);
    expect(calls.length).toBe(1);
    expect(calls[0]?.url).toBe('https://generativelanguage.googleapis.com/v1beta/models/some-flash:generateContent');
    expect((calls[0]?.init.headers as Record<string, string>)['x-goog-api-key']).toBe('k');
    const sent = JSON.parse(calls[0]?.init.body as string);
    expect(sent.generationConfig.responseMimeType).toBe('application/json');
    expect(sent.generationConfig.responseJsonSchema.type).toBe('object');
  });

  test('retries once on bad output, then succeeds', async () => {
    let n = 0;
    const fetchFn = (async () => (++n === 1 ? geminiReply({ questions: many(2) }) : geminiReply({ questions: many(8) }))) as unknown as typeof fetch;
    const { source } = await createQuestionMaker({ apiKey: 'k', model: 'm', fetchFn }).make(5, 't');
    expect(n).toBe(2);
    expect(source).toBe('gemini');
  });

  test('falls back to the bank after two failures', async () => {
    let n = 0;
    const fetchFn = (async () => {
      n++;
      return new Response('boom', { status: 500 });
    }) as unknown as typeof fetch;
    const { questions, source } = await createQuestionMaker({ apiKey: 'k', model: 'm', fetchFn }).make(5, 't');
    expect(n).toBe(2);
    expect(source).toBe('bank');
    expect(questions.length).toBe(5);
  });
});

describe('voice', () => {
  test('without a key the host is silent', async () => {
    const voice = createVoice(null, new MemoryAudioStore());
    expect(voice.enabled).toBe(false);
    expect(await voice.say('hi', 'g/intro.mp3')).toBeNull();
  });

  test('calls ElevenLabs and uploads the mp3', async () => {
    const storage = new MemoryAudioStore();
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchFn = (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response(new Uint8Array([1, 2, 3]));
    }) as unknown as typeof fetch;
    const voice = createVoice({ apiKey: 'k', voiceId: 'v1', model: 'm1', fetchFn }, storage);
    expect(await voice.say('Question 1. Hello?', 'g/q1.mp3')).toBe('https://audio.test/g/q1.mp3');
    expect(storage.files.get('g/q1.mp3')?.length).toBe(3);
    expect(calls[0]?.url).toBe('https://api.elevenlabs.io/v1/text-to-speech/v1?output_format=mp3_44100_128');
    expect((calls[0]?.init.headers as Record<string, string>)['xi-api-key']).toBe('k');
    expect(JSON.parse(calls[0]?.init.body as string)).toEqual({ text: 'Question 1. Hello?', model_id: 'm1' });
  });

  test('a failed call gives null instead of throwing', async () => {
    const fetchFn = (async () => new Response('no credits', { status: 401 })) as unknown as typeof fetch;
    const voice = createVoice({ apiKey: 'k', voiceId: 'v', model: 'm', fetchFn }, new MemoryAudioStore());
    expect(await voice.say('hi', 'g/x.mp3')).toBeNull();
  });

  test('never runs more requests at once than the plan allows', async () => {
    let running = 0;
    let peak = 0;
    const fetchFn = (async () => {
      running++;
      peak = Math.max(peak, running);
      await new Promise((r) => setTimeout(r, 5));
      running--;
      return new Response(new Uint8Array([1]));
    }) as unknown as typeof fetch;
    const voice = createVoice({ apiKey: 'k', voiceId: 'v', model: 'm', fetchFn, concurrency: 2 }, new MemoryAudioStore());
    const urls = await Promise.all(Array.from({ length: 9 }, (_, i) => voice.say('hi', `g/${i}.mp3`)));
    expect(urls.every((u) => u !== null)).toBe(true);
    expect(peak).toBe(2);
  });

  test('a rate-limited request is tried again', async () => {
    let calls = 0;
    const fetchFn = (async () => {
      calls++;
      return calls < 3 ? new Response('slow down', { status: 429 }) : new Response(new Uint8Array([1]));
    }) as unknown as typeof fetch;
    const voice = createVoice({ apiKey: 'k', voiceId: 'v', model: 'm', fetchFn, retryDelayMs: 1 }, new MemoryAudioStore());
    expect(await voice.say('hi', 'g/x.mp3')).toBe('https://audio.test/g/x.mp3');
    expect(calls).toBe(3);
  });

  test('after the service refuses the account, the rest of the batch is not sent', async () => {
    let calls = 0;
    const fetchFn = (async () => {
      calls++;
      return new Response('free tier disabled', { status: 401 });
    }) as unknown as typeof fetch;
    const voice = createVoice({ apiKey: 'k', voiceId: 'v', model: 'm', fetchFn }, new MemoryAudioStore());
    const urls = await Promise.all(Array.from({ length: 20 }, (_, i) => voice.say('hi', `g/${i}.mp3`)));
    expect(urls.every((u) => u === null)).toBe(true);
    expect(calls).toBe(1);
  });
});

describe('host lines', () => {
  test('match the copy', () => {
    expect(hostLines.intro(10, 5)).toBe(
      "Welcome to fuzzy dot fun. Ten questions, five seconds each. One wrong answer and you are out. Let's play.",
    );
    expect(hostLines.question(3, 'Who made Bitcoin?')).toBe('Question 3. Who made Bitcoin?');
    expect(hostLines.reveal('Rust')).toBe('The answer is Rust.');
    expect(hostLines.winners(3, 1_500_000_000)).toBe("That's the game. 3 winners split 1.5 SOL. Paying out now.");
    expect(hostLines.noWinners()).toBe('Nobody made it. Everyone gets their entry back.');
  });
  test('formatSol', () => {
    expect(formatSol(450_000_000)).toBe('0.45');
    expect(formatSol(2_000_000_000)).toBe('2');
    expect(formatSol(50_000_000)).toBe('0.05');
    expect(formatSol(0)).toBe('0');
  });
});
