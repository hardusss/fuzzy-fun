// Checks whether the configured ElevenLabs voice works with your plan, and lists the
// voices that do.   bun scripts/check-voice.ts [voiceId]
// Reads ELEVENLABS_API_KEY, ELEVENLABS_VOICE_ID and ELEVENLABS_MODEL from .env.
const key = process.env.ELEVENLABS_API_KEY;
const model = process.env.ELEVENLABS_MODEL || 'eleven_flash_v2_5';
const voiceId = process.argv[2] || process.env.ELEVENLABS_VOICE_ID;
if (!key) {
  console.error('ELEVENLABS_API_KEY is not set');
  process.exit(1);
}

async function works(id: string): Promise<string> {
  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${id}?output_format=mp3_44100_128`, {
    method: 'POST',
    headers: { 'xi-api-key': key!, 'content-type': 'application/json' },
    body: JSON.stringify({ text: 'Question one.', model_id: model }),
  });
  if (res.ok) return `WORKS (${(await res.arrayBuffer()).byteLength} bytes of audio)`;
  const body = (await res.json().catch(() => null)) as { detail?: { code?: string; status?: string; message?: string } } | null;
  return `FAILS: HTTP ${res.status} ${body?.detail?.code ?? body?.detail?.status ?? ''} - ${body?.detail?.message ?? ''}`;
}

if (voiceId) console.log(`configured voice ${voiceId}: ${await works(voiceId)}\n`);
else console.log('no voice id configured\n');

const list = await fetch('https://api.elevenlabs.io/v1/voices', { headers: { 'xi-api-key': key } });
const json = (await list.json().catch(() => null)) as { voices?: { voice_id: string; name: string; category: string }[] } | null;
if (!list.ok || !json?.voices) {
  console.log(`could not list voices: HTTP ${list.status}`);
} else {
  console.log('voices in your account (premade ones work on the free plan):');
  for (const v of json.voices.sort((a, b) => a.category.localeCompare(b.category))) {
    console.log(`  ${v.category.padEnd(13)} ${v.voice_id}  ${v.name}`);
  }
}
