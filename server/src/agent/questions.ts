// Question writing: Gemini Flash over REST with a JSON schema, strict validation, and the
// built-in bank as the fallback.

import type { Question } from '../db/types';
import { log } from '../lib/log';
import { QUESTION_BANK } from './bank';

export interface DraftQuestion {
  text: string;
  options: [string, string, string, string];
  correct: number;
  topic: string;
  explanation: string;
}

export const MAX_QUESTION_CHARS = 140; // about four seconds read aloud
export const MAX_OPTION_CHARS = 40;
export const MAX_EXPLANATION_CHARS = 320;
// Ask for a few more than needed so one bad item does not fail the whole batch.
const SPARE = 3;

const norm = (s: string): string => s.trim().toLowerCase().replace(/\s+/g, ' ');

// Returns the question if it is well-formed, otherwise null.
export function validateDraft(raw: unknown): DraftQuestion | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const { text, options, correct, topic, explanation } = r;
  if (typeof text !== 'string' || typeof topic !== 'string' || typeof explanation !== 'string') return null;
  if (!text.trim() || text.trim().length > MAX_QUESTION_CHARS) return null;
  if (!topic.trim() || !explanation.trim() || explanation.trim().length > MAX_EXPLANATION_CHARS) return null;
  if (!Array.isArray(options) || options.length !== 4) return null;
  const opts: string[] = [];
  for (const o of options) {
    if (typeof o !== 'string' || !o.trim() || o.trim().length > MAX_OPTION_CHARS) return null;
    opts.push(o.trim());
  }
  if (new Set(opts.map(norm)).size !== 4) return null;
  if (typeof correct !== 'number' || !Number.isInteger(correct) || correct < 0 || correct > 3) return null;
  return {
    text: text.trim(),
    options: opts as [string, string, string, string],
    correct,
    topic: topic.trim(),
    explanation: explanation.trim(),
  };
}

// Keeps the valid, non-duplicate questions, in order.
export function validateBatch(raw: unknown): DraftQuestion[] {
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === 'object' && raw !== null && Array.isArray((raw as { questions?: unknown }).questions)
      ? (raw as { questions: unknown[] }).questions
      : [];
  const seen = new Set<string>();
  const out: DraftQuestion[] = [];
  for (const item of list) {
    const q = validateDraft(item);
    if (!q) continue;
    const key = norm(q.text);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(q);
  }
  return out;
}

export function shuffle<T>(items: readonly T[], random: () => number = Math.random): T[] {
  const a = [...items];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [a[i], a[j]] = [a[j] as T, a[i] as T];
  }
  return a;
}

// Moves the options around so the right answer lands on a uniformly random position,
// whatever position the model (or the bank) favours.
export function shuffleOptions(q: DraftQuestion, random: () => number = Math.random): DraftQuestion {
  const order = shuffle([0, 1, 2, 3], random);
  const options = order.map((i) => q.options[i]) as [string, string, string, string];
  return { ...q, options, correct: order.indexOf(q.correct) };
}

export function fromBank(total: number, random: () => number = Math.random): DraftQuestion[] {
  const picked = shuffle(QUESTION_BANK, random);
  const out: DraftQuestion[] = [];
  // More questions than the bank holds: go round again rather than fail.
  for (let i = 0; i < total; i++) out.push(picked[i % picked.length] as DraftQuestion);
  return out;
}

const RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    questions: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          text: { type: 'string', description: 'The question, at most 20 words.' },
          options: {
            type: 'array',
            items: { type: 'string' },
            minItems: 4,
            maxItems: 4,
            description: 'Four different short answers.',
          },
          correct: { type: 'integer', minimum: 0, maximum: 3, description: 'Index of the right option.' },
          topic: { type: 'string', description: 'Two or three words naming the subject.' },
          explanation: { type: 'string', description: 'One or two sentences on why the answer is right.' },
        },
        required: ['text', 'options', 'correct', 'topic', 'explanation'],
      },
    },
  },
  required: ['questions'],
} as const;

function prompt(count: number, topic: string): string {
  return [
    `Write ${count} multiple-choice quiz questions about: ${topic}.`,
    'They are for a live game show where the host reads each question aloud and players have a few seconds to pick.',
    'Rules:',
    `- The question is one sentence of at most 20 words and ${MAX_QUESTION_CHARS} characters, easy to read aloud in four seconds.`,
    `- Exactly four options, each at most five words and ${MAX_OPTION_CHARS} characters, all different.`,
    '- Exactly one option is correct beyond dispute. No trick questions, no "all of the above", nothing that depends on the current date or price.',
    '- "correct" is the zero-based index of the right option.',
    '- "topic" is two or three words. "explanation" is one or two plain sentences on why the answer is right.',
    '- Start easy and get harder. No two questions about the same fact.',
  ].join('\n');
}

export interface GeminiOptions {
  apiKey: string;
  // One model, or several separated by commas: each try moves on to the next one, so a
  // model that is overloaded (503) or slow does not cost the game its questions.
  model: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

// One call to Gemini generateContent with JSON output. Returns the parsed JSON.
export async function askGemini(opts: GeminiOptions, count: number, topic: string): Promise<unknown> {
  const fetchFn = opts.fetchFn ?? fetch;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(opts.model)}:generateContent`;
  const res = await fetchFn(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-goog-api-key': opts.apiKey },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt(count, topic) }] }],
      generationConfig: {
        temperature: 0.9,
        responseMimeType: 'application/json',
        responseJsonSchema: RESPONSE_SCHEMA,
      },
    }),
    signal: AbortSignal.timeout(opts.timeoutMs ?? 25_000),
  });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Gemini ${res.status}: ${body.slice(0, 300)}`);
  }
  const data = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] } }[];
  };
  const text = (data.candidates?.[0]?.content?.parts ?? [])
    .filter((p) => !p.thought && typeof p.text === 'string')
    .map((p) => p.text)
    .join('');
  if (!text) throw new Error('Gemini returned no text');
  return JSON.parse(text);
}

export interface QuestionMaker {
  make(total: number, topic: string): Promise<{ questions: Question[]; source: 'gemini' | 'bank' }>;
}

export function createQuestionMaker(gemini: GeminiOptions | null, random: () => number = Math.random): QuestionMaker {
  const finish = (drafts: DraftQuestion[]): Question[] =>
    drafts.map((d, i) => ({
      ...shuffleOptions(d, random),
      n: i + 1,
      audioUrl: null,
      revealAudioUrl: null,
    }));

  return {
    async make(total, topic) {
      if (gemini) {
        const models = gemini.model.split(',').map((m) => m.trim()).filter(Boolean);
        // At least two tries, and at least one per listed model.
        const tries = Math.max(2, models.length);
        for (let attempt = 1; attempt <= tries; attempt++) {
          const model = models[(attempt - 1) % models.length] as string;
          try {
            const valid = validateBatch(await askGemini({ ...gemini, model }, total + SPARE, topic));
            if (valid.length >= total) {
              return { questions: finish(valid.slice(0, total)), source: 'gemini' };
            }
            log.warn(`questions: ${model} gave ${valid.length} valid of ${total} needed`);
          } catch (e) {
            // A timeout has no message of its own; say what it was.
            const why = e instanceof Error ? e.message || e.name : String(e);
            log.warn(`questions: ${model} failed (attempt ${attempt} of ${tries}): ${why}`);
          }
        }
        log.warn('questions: every Gemini attempt failed, using the built-in bank');
      }
      return { questions: finish(fromBank(total, random)), source: 'bank' };
    },
  };
}
