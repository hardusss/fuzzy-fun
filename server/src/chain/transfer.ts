// CHAIN_MODE=transfer: the agent wallet is the vault. Players pay the entry to the agent
// with a memo that names the game and the user; the agent pays winners and refunds.
// Good enough to run games before the program exists. Entries of all games sit in one
// wallet, so the agent must also hold a little SOL of its own for network fees.

import {
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from '@solana/web3.js';
import type { Game } from '../db/types';
import { chunk, computePayout } from '../game/rules';
import { log } from '../lib/log';
import { sendAndConfirm } from './send';
import { NoRefundError, NotEnoughSolError, type ChainAdapter, type LeaveOutcome } from './types';
import { MEMO_PROGRAM_ID, isValidJoin, isValidRefund, joinMemo, type ParsedTxLike } from './verify';

// A legacy transaction holds 1232 bytes. One transfer costs ~17 bytes of instruction plus
// 32 bytes for the new account key, so 18 fit with room to spare.
export const TRANSFERS_PER_TX = 18;
// Left in the wallet on top of the entry so the join transaction can pay its fee.
const FEE_HEADROOM_LAMPORTS = 10_000;
const MEMO_PROGRAM = new PublicKey(MEMO_PROGRAM_ID);

export interface Transfer {
  to: string;
  lamports: number;
}

// The entry payment: transfer player -> vault plus the memo, paid for by the player.
export function buildJoinTransaction(input: {
  player: PublicKey;
  vault: PublicKey;
  lamports: number;
  memo: string;
  blockhash: string;
}): Transaction {
  const tx = new Transaction({ feePayer: input.player, recentBlockhash: input.blockhash });
  tx.add(
    SystemProgram.transfer({ fromPubkey: input.player, toPubkey: input.vault, lamports: input.lamports }),
    new TransactionInstruction({
      programId: MEMO_PROGRAM,
      keys: [],
      data: Buffer.from(input.memo, 'utf8'),
    }),
  );
  return tx;
}

// Several transfers out of the vault in one transaction (no blockhash or signature yet).
export function buildTransfersTransaction(from: PublicKey, transfers: Transfer[]): Transaction {
  const tx = new Transaction();
  tx.feePayer = from;
  for (const t of transfers) {
    tx.add(SystemProgram.transfer({ fromPubkey: from, toPubkey: new PublicKey(t.to), lamports: t.lamports }));
  }
  return tx;
}

export class TransferAdapter implements ChainAdapter {
  readonly mode = 'transfer' as const;
  // The agent wallet sends every refund itself.
  readonly playersClaimRefunds = false;

  constructor(
    private readonly connection: Connection,
    private readonly agent: Keypair,
    private readonly treasury: PublicKey,
  ) {}

  private get vault(): string {
    return this.agent.publicKey.toBase58();
  }

  async createGame(): Promise<string> {
    // Nothing to create on chain: the reference is the wallet that holds the pot.
    return `transfer:${this.vault}`;
  }

  async buildJoinTx(game: Game, wallet: string, userId: string): Promise<string> {
    const player = new PublicKey(wallet);
    const balance = await this.connection.getBalance(player, 'confirmed');
    if (balance < game.entryLamports + FEE_HEADROOM_LAMPORTS) throw new NotEnoughSolError();

    const { blockhash } = await this.connection.getLatestBlockhash('confirmed');
    const tx = buildJoinTransaction({
      player,
      vault: this.agent.publicKey,
      lamports: game.entryLamports,
      memo: joinMemo(game.id, userId),
      blockhash,
    });
    return tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64');
  }

  async verifyJoin(game: Game, wallet: string, userId: string, signature: string): Promise<boolean> {
    const tx = await this.fetchConfirmed(signature);
    return isValidJoin(tx, {
      wallet,
      vault: this.vault,
      lamports: game.entryLamports,
      memo: joinMemo(game.id, userId),
    });
  }

  async leave(game: Game, wallet: string): Promise<LeaveOutcome> {
    const signature = await this.send([{ to: wallet, lamports: game.entryLamports }]);
    return { kind: 'done', signature };
  }

  // Not part of the transfer flow (leave is always 'done'), kept honest anyway.
  async verifyLeave(game: Game, wallet: string, signature: string): Promise<boolean> {
    const tx = await this.fetchConfirmed(signature);
    return isValidRefund(tx, { wallet, vault: this.vault, lamports: game.entryLamports });
  }

  async settle(game: Game, winnerWallets: string[]): Promise<string> {
    if (winnerWallets.length === 0) throw new Error('settle needs at least one winner');
    const payout = computePayout(game.potLamports, winnerWallets.length);
    const first = await this.sendAll(
      winnerWallets.map((to) => ({ to, lamports: payout.perWinner })),
      `settle ${game.id}`,
    );
    // The treasury goes last and on its own, so a problem there never blocks a winner.
    const treasury = this.treasury.toBase58();
    if (treasury !== this.vault && payout.treasury > 0) {
      try {
        const sig = await this.send([{ to: treasury, lamports: payout.treasury }]);
        log.info(`settle ${game.id}: treasury paid ${payout.treasury}`, sig);
      } catch (e) {
        log.loud(`settle ${game.id}: treasury transfer of ${payout.treasury} lamports failed`, e);
      }
    }
    return first;
  }

  async refundAll(game: Game, wallets: string[]): Promise<string | null> {
    if (wallets.length === 0) return null;
    return this.sendAll(
      wallets.map((to) => ({ to, lamports: game.entryLamports })),
      `refund ${game.id}`,
    );
  }

  async canRefund(): Promise<boolean> {
    return false;
  }

  async buildRefundTx(): Promise<string> {
    throw new NoRefundError('in transfer mode the server sends refunds itself');
  }

  // Sends the transfers in batches, one transaction after another, and returns the first
  // signature that landed. A failed batch is logged loudly with the wallets that still
  // need paying and the rest are still tried. Throws only when nothing could be sent.
  private async sendAll(transfers: Transfer[], label: string): Promise<string> {
    const batches = chunk(transfers, TRANSFERS_PER_TX);
    let first: string | null = null;
    for (const [i, batch] of batches.entries()) {
      try {
        const sig = await this.send(batch);
        log.info(`${label}: batch ${i + 1}/${batches.length} sent`, sig);
        first ??= sig;
      } catch (e) {
        log.loud(`${label}: batch ${i + 1}/${batches.length} FAILED, unpaid: ${JSON.stringify(batch)}`, e);
      }
    }
    if (first === null) throw new Error(`${label}: no batch could be sent`);
    return first;
  }

  private async send(transfers: Transfer[]): Promise<string> {
    const tx = buildTransfersTransaction(this.agent.publicKey, transfers);
    return sendAndConfirm(this.connection, tx, [this.agent]);
  }

  // The app calls confirm right after sending, so the transaction may need a moment.
  private async fetchConfirmed(signature: string): Promise<ParsedTxLike | null> {
    for (let attempt = 0; attempt < 12; attempt++) {
      try {
        const tx = await this.connection.getParsedTransaction(signature, {
          commitment: 'confirmed',
          maxSupportedTransactionVersion: 0,
        });
        if (tx) return tx as unknown as ParsedTxLike;
      } catch (e) {
        log.warn(`getParsedTransaction ${signature} failed`, e);
      }
      await new Promise((r) => setTimeout(r, 1500));
    }
    return null;
  }
}
