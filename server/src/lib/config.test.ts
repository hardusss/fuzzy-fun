import { Keypair } from '@solana/web3.js';
import bs58 from 'bs58';
import { describe, expect, test } from 'bun:test';
import { ConfigError, loadConfig, solToLamports } from './config';

describe('loadConfig', () => {
  test('names the missing variable', () => {
    expect(() => loadConfig({})).toThrow(new ConfigError('Missing required env var SUPABASE_URL'));
    expect(() => loadConfig({ SUPABASE_URL: 'https://x.supabase.co' })).toThrow('Missing required env var SUPABASE_SERVICE_KEY');
    expect(() => loadConfig({ SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_KEY: 'k' })).toThrow(
      'Missing required env var AGENT_SECRET_KEY',
    );
  });
  test('rejects a secret key that is not one', () => {
    const env = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_KEY: 'k', AGENT_SECRET_KEY: 'not-a-key' };
    expect(() => loadConfig(env)).toThrow('AGENT_SECRET_KEY is not a valid secret key');
    expect(() => loadConfig({ ...env, AGENT_SECRET_KEY: '[1,2,3]' })).toThrow('AGENT_SECRET_KEY is not a valid secret key');
  });
  test('reads the agent key as base58 or as a solana-keygen byte array', () => {
    const key = Keypair.generate();
    const base = { SUPABASE_URL: 'https://x.supabase.co', SUPABASE_SERVICE_KEY: 'k' };
    const fromBase58 = loadConfig({ ...base, AGENT_SECRET_KEY: bs58.encode(key.secretKey) });
    const fromArray = loadConfig({ ...base, AGENT_SECRET_KEY: JSON.stringify([...key.secretKey]) });
    const spaced = loadConfig({ ...base, AGENT_SECRET_KEY: `[${[...key.secretKey].join(', ')}]` });
    expect(fromBase58.agent.publicKey.toBase58()).toBe(key.publicKey.toBase58());
    expect(fromArray.agent.publicKey.toBase58()).toBe(key.publicKey.toBase58());
    expect(spaced.agent.publicKey.toBase58()).toBe(key.publicKey.toBase58());
  });
  test('blank counts as missing', () => {
    expect(() => loadConfig({ SUPABASE_URL: '   ' })).toThrow('Missing required env var SUPABASE_URL');
  });
});

test('solToLamports rounds to whole lamports', () => {
  expect(solToLamports(0.05)).toBe(50_000_000);
  expect(solToLamports(0.1 + 0.2)).toBe(300_000_000);
  expect(solToLamports(1)).toBe(1_000_000_000);
});
