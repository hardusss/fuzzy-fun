import { describe, expect, test } from 'bun:test';
import { Keypair, SystemProgram, Transaction, type Connection } from '@solana/web3.js';
import { TransactionFailedError, hasProgramError, sendAndConfirm } from './send';

// A stand-in for an HTTP-only RPC: no websocket methods exist on it at all.
function fakeConnection(statuses: unknown[], heights: number[] = []) {
  const calls = { sends: 0, statuses: 0 };
  const connection = {
    async getLatestBlockhash() {
      return { blockhash: Keypair.generate().publicKey.toBase58(), lastValidBlockHeight: 100 };
    },
    async sendRawTransaction() {
      calls.sends++;
      return 'sig';
    },
    async getSignatureStatuses() {
      const value = statuses[Math.min(calls.statuses, statuses.length - 1)];
      calls.statuses++;
      return { value: [value] };
    },
    async getBlockHeight() {
      return heights.shift() ?? 0;
    },
  } as unknown as Connection;
  return { connection, calls };
}

function transfer(payer: Keypair): Transaction {
  const tx = new Transaction().add(
    SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: Keypair.generate().publicKey, lamports: 1 }),
  );
  tx.feePayer = payer.publicKey;
  return tx;
}

describe('sendAndConfirm', () => {
  test('polls over HTTP until the transaction is confirmed', async () => {
    const payer = Keypair.generate();
    const { connection, calls } = fakeConnection([null, { err: null, confirmationStatus: 'processed' }, { err: null, confirmationStatus: 'confirmed' }]);
    expect(await sendAndConfirm(connection, transfer(payer), [payer])).toBe('sig');
    expect(calls.statuses).toBe(3);
  }, 10_000);

  test('a transaction the chain rejected throws with the chain error', async () => {
    const payer = Keypair.generate();
    const { connection } = fakeConnection([{ err: { InstructionError: [1, { Custom: 6005 }] }, confirmationStatus: 'confirmed' }]);
    const error = await sendAndConfirm(connection, transfer(payer), [payer]).catch((e) => e);
    expect(error).toBeInstanceOf(TransactionFailedError);
    expect(hasProgramError(error, 6005)).toBe(true);
    expect(hasProgramError(error, 6004)).toBe(false);
  }, 10_000);

  test('gives up once the blockhash has expired', async () => {
    const payer = Keypair.generate();
    const { connection } = fakeConnection([null], [101]);
    await expect(sendAndConfirm(connection, transfer(payer), [payer])).rejects.toThrow('blockhash expired');
  }, 10_000);

  test('finds a program error in simulation logs too', () => {
    const simulated = Object.assign(new Error('Simulation failed'), { logs: ['Program failed: custom program error: 0x1775'] });
    expect(hasProgramError(simulated, 6005)).toBe(true);
  });
});
