import { describe, expect, test } from 'bun:test';
import { MEMO_PROGRAM_ID, SYSTEM_PROGRAM_ID, isValidJoin, isValidRefund, joinMemo, type ParsedTxLike } from './verify';

// Made-up addresses: these checks only compare strings.
const WALLET = 'PlayerWa11et1111111111111111111111111111111';
const VAULT = 'AgentVau1t111111111111111111111111111111111';
const OTHER = 'SomeoneE1se11111111111111111111111111111111';
const memo = joinMemo('game-1', 'user-1');

function tx(over: {
  err?: unknown;
  payer?: string;
  signer?: boolean;
  transfers?: { source: string; destination: string; lamports: number }[];
  memos?: string[];
}): ParsedTxLike {
  const transfers = over.transfers ?? [{ source: WALLET, destination: VAULT, lamports: 5000 }];
  return {
    meta: { err: over.err ?? null },
    transaction: {
      message: {
        accountKeys: [{ pubkey: over.payer ?? WALLET, signer: over.signer ?? true }],
        instructions: [
          { programId: 'ComputeBudget111111111111111111111111111111', accounts: [], data: 'x' },
          ...transfers.map((info) => ({ programId: SYSTEM_PROGRAM_ID, parsed: { type: 'transfer', info } })),
          ...(over.memos ?? [memo]).map((m) => ({ programId: MEMO_PROGRAM_ID, parsed: m })),
        ],
      },
    },
  };
}

const want = { wallet: WALLET, vault: VAULT, lamports: 5000, memo };

describe('isValidJoin', () => {
  test('accepts the exact entry with the right memo', () => {
    expect(isValidJoin(tx({}), want)).toBe(true);
  });
  test('memo format', () => {
    expect(memo).toBe('fuzzy:game-1:user-1');
  });
  test('rejects a missing or failed transaction', () => {
    expect(isValidJoin(null, want)).toBe(false);
    expect(isValidJoin(tx({ err: { InstructionError: [0, 'Custom'] } }), want)).toBe(false);
  });
  test('rejects another payer', () => {
    expect(isValidJoin(tx({ payer: OTHER }), want)).toBe(false);
    expect(isValidJoin(tx({ signer: false }), want)).toBe(false);
    expect(isValidJoin(tx({ transfers: [{ source: OTHER, destination: VAULT, lamports: 5000 }] }), want)).toBe(false);
  });
  test('rejects the wrong amount, more or less', () => {
    expect(isValidJoin(tx({ transfers: [{ source: WALLET, destination: VAULT, lamports: 4999 }] }), want)).toBe(false);
    expect(isValidJoin(tx({ transfers: [{ source: WALLET, destination: VAULT, lamports: 5001 }] }), want)).toBe(false);
  });
  test('rejects the wrong destination', () => {
    expect(isValidJoin(tx({ transfers: [{ source: WALLET, destination: OTHER, lamports: 5000 }] }), want)).toBe(false);
  });
  test('rejects a memo for another game or user, or none', () => {
    expect(isValidJoin(tx({ memos: [joinMemo('game-2', 'user-1')] }), want)).toBe(false);
    expect(isValidJoin(tx({ memos: [joinMemo('game-1', 'user-2')] }), want)).toBe(false);
    expect(isValidJoin(tx({ memos: [] }), want)).toBe(false);
  });
  test('rejects one transaction that tries to pay for two entries', () => {
    const two = [
      { source: WALLET, destination: VAULT, lamports: 5000 },
      { source: WALLET, destination: VAULT, lamports: 5000 },
    ];
    expect(isValidJoin(tx({ transfers: two }), want)).toBe(false);
    expect(isValidJoin(tx({ memos: [memo, joinMemo('game-1', 'user-2')] }), want)).toBe(false);
  });
});

describe('isValidRefund', () => {
  const refund = { wallet: WALLET, vault: VAULT, lamports: 5000 };
  test('accepts vault -> wallet of the entry', () => {
    expect(isValidRefund(tx({ transfers: [{ source: VAULT, destination: WALLET, lamports: 5000 }] }), refund)).toBe(true);
  });
  test('rejects anything else', () => {
    expect(isValidRefund(tx({}), refund)).toBe(false);
    expect(isValidRefund(null, refund)).toBe(false);
  });
});
