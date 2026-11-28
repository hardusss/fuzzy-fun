// Sends a transaction signed by the server and waits until it is confirmed.
//
// web3.js's own sendAndConfirmTransaction waits on a websocket subscription
// (signatureSubscribe). Many RPC providers serve HTTP only, where that call fails over
// and over and the confirmation never arrives. This asks over plain HTTP instead.

import type { Connection, Signer, Transaction } from '@solana/web3.js';

const POLL_MS = 1_000;
// The same bytes are sent again now and then: a node may have dropped them.
const RESEND_EVERY_POLLS = 3;

export class TransactionFailedError extends Error {
  constructor(
    readonly signature: string,
    // The error the chain recorded, e.g. {"InstructionError":[1,{"Custom":6005}]}.
    readonly chainError: unknown,
  ) {
    super(`transaction ${signature} failed: ${JSON.stringify(chainError)}`);
    this.name = 'TransactionFailedError';
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Text to search for a program error number in, whichever way the failure surfaced:
// the preflight simulation (logs with "custom program error: 0x1775") or the chain
// itself ({"Custom":6005}).
export function errorText(error: unknown): string {
  if (error instanceof Error) {
    return `${error.message} ${JSON.stringify(error, Object.getOwnPropertyNames(error))}`;
  }
  return JSON.stringify(error) ?? String(error);
}

export function hasProgramError(error: unknown, code: number): boolean {
  const text = errorText(error);
  return text.includes(`0x${code.toString(16)}`) || text.includes(`"Custom":${code}`);
}

export async function sendAndConfirm(connection: Connection, tx: Transaction, signers: Signer[]): Promise<string> {
  const { blockhash, lastValidBlockHeight } = await connection.getLatestBlockhash('confirmed');
  tx.recentBlockhash = blockhash;
  tx.sign(...signers);
  const raw = tx.serialize();

  // The first send simulates the transaction, so a rejected one fails here with its logs.
  const signature = await connection.sendRawTransaction(raw, { preflightCommitment: 'confirmed', maxRetries: 0 });

  for (let poll = 1; ; poll++) {
    await sleep(POLL_MS);

    let status = null;
    try {
      status = (await connection.getSignatureStatuses([signature])).value[0];
    } catch {
      // A failed status request is not a failed transaction; ask again.
    }
    if (status) {
      if (status.err) throw new TransactionFailedError(signature, status.err);
      if (status.confirmationStatus === 'confirmed' || status.confirmationStatus === 'finalized') return signature;
    }

    if (poll % RESEND_EVERY_POLLS === 0) {
      // Once its blockhash is too old the transaction can no longer land.
      const height = await connection.getBlockHeight('confirmed').catch(() => null);
      if (height !== null && height > lastValidBlockHeight) {
        // One last look: it may have been confirmed in the meantime.
        const last = (await connection.getSignatureStatuses([signature]).catch(() => null))?.value[0];
        if (last && !last.err && last.confirmationStatus !== 'processed') return signature;
        throw new Error(`transaction ${signature} was not confirmed before its blockhash expired`);
      }
      await connection.sendRawTransaction(raw, { skipPreflight: true, maxRetries: 0 }).catch(() => {});
    }
  }
}
