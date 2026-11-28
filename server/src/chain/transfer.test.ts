import { describe, expect, test } from 'bun:test';
import { PublicKey, SystemProgram, Transaction } from '@solana/web3.js';
import { TRANSFERS_PER_TX, buildJoinTransaction, buildTransfersTransaction } from './transfer';
import { MEMO_PROGRAM_ID, joinMemo } from './verify';

// Addresses only - no keys are made or needed to build and measure transactions.
const blockhash = PublicKey.unique().toBase58();

describe('buildJoinTransaction', () => {
  test('player pays the fee, transfers the entry to the vault and carries the memo', () => {
    const player = PublicKey.unique();
    const vault = PublicKey.unique();
    const memo = joinMemo('0b0e7c6e-6a55-4a4f-9d0c-2f1f3f6f9a11', '5c1d8a52-3f0e-4c58-9a35-8b8f1f1f7d22');
    const built = buildJoinTransaction({ player, vault, lamports: 50_000_000, memo, blockhash });
    const base64 = built.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64');

    // What the app does with it: decode, then sign.
    const tx = Transaction.from(Buffer.from(base64, 'base64'));
    expect(tx.feePayer?.equals(player)).toBe(true);
    expect(tx.recentBlockhash).toBe(blockhash);
    expect(tx.instructions.length).toBe(2);
    const [pay, note] = tx.instructions;
    expect(pay?.programId.equals(SystemProgram.programId)).toBe(true);
    expect(pay?.keys.map((k) => k.pubkey.toBase58())).toEqual([player.toBase58(), vault.toBase58()]);
    expect(pay?.data.readBigUInt64LE(4)).toBe(50_000_000n);
    expect(note?.programId.toBase58()).toBe(MEMO_PROGRAM_ID);
    expect(note?.data.toString('utf8')).toBe(memo);
    // Only the player has to sign.
    expect(tx.signatures.map((s) => s.publicKey.toBase58())).toEqual([player.toBase58()]);
  });
});

describe('payout batches', () => {
  test('a full batch fits in one transaction', () => {
    const agent = PublicKey.unique();
    const transfers = Array.from({ length: TRANSFERS_PER_TX }, () => ({
      to: PublicKey.unique().toBase58(),
      lamports: 45_000_000,
    }));
    const tx = buildTransfersTransaction(agent, transfers);
    tx.recentBlockhash = blockhash;
    const size = tx.serializeMessage().length + 1 + 64; // + signature count + one signature
    expect(tx.instructions.length).toBe(TRANSFERS_PER_TX);
    expect(size).toBeLessThanOrEqual(1232);
  });
});
