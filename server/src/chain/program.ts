// CHAIN_MODE=program: the Anchor program in ../program holds the pot.
//
// Instructions are built by hand from the program's layout (no Anchor client needed):
// an 8-byte discriminator, then the arguments in little-endian. If the program's
// accounts or arguments change, this file changes with it:
//   program/programs/fuzzy/src/instructions/*.rs  - account order
//   program/programs/fuzzy/src/constants.rs       - seeds
//   program/programs/fuzzy/src/error.rs           - error numbers (6000 + position)
//
// What the program cannot do, and what follows from it:
//   - It never pushes refunds. A cancelled game is marked Cancelled on chain (a settle
//     with no winners) and every player takes the entry back with their own signature:
//     buildRefundTx, POST /tx/refund.
//   - All winners are paid in ONE settle transaction, so at most MAX_WINNERS of them.

import { createHash, randomBytes } from 'node:crypto';
import {
  ComputeBudgetProgram,
  Connection,
  Keypair,
  PublicKey,
  SystemProgram,
  Transaction,
  TransactionInstruction,
} from '@solana/web3.js';
import bs58 from 'bs58';
import type { Game } from '../db/types';
import { log } from '../lib/log';
import { hasProgramError, sendAndConfirm } from './send';
import { NoRefundError, NotEnoughSolError, type ChainAdapter, type LeaveOutcome } from './types';
import { MEMO_PROGRAM_ID, joinMemo, type ParsedTxLike } from './verify';

const GAME_SEED = Buffer.from('game');
const VAULT_SEED = Buffer.from('vault');
const PLAYER_SEED = Buffer.from('player');
const MEMO_PROGRAM = new PublicKey(MEMO_PROGRAM_ID);

// Each winner adds two 32-byte keys to the settle transaction; 1232 bytes hold 13.
export const MAX_WINNERS = 12;
// Size of a Player ticket account: 8 (discriminator) + 32 + 32 + 1.
const TICKET_SPACE = 73;
const FEE_HEADROOM_LAMPORTS = 10_000;
// ErrorCode::GameNotStarted. The chain's clock can run a few seconds behind ours.
const GAME_NOT_STARTED = 6005;
const REF_PREFIX = 'program:';

// Anchor: first 8 bytes of sha256("global:<instruction name>").
export function discriminator(name: string): Buffer {
  return createHash('sha256').update(`global:${name}`).digest().subarray(0, 8);
}

const IX = {
  createGame: discriminator('create_game'),
  join: discriminator('join'),
  leave: discriminator('leave'),
  settle: discriminator('settle'),
  refund: discriminator('refund'),
};

function u64(value: bigint): Buffer {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(value);
  return b;
}

function i64(value: bigint): Buffer {
  const b = Buffer.alloc(8);
  b.writeBigInt64LE(value);
  return b;
}

// Winner wallets the way the program wants them: no duplicates, ascending by key bytes.
export function sortWallets(wallets: string[]): PublicKey[] {
  return [...new Set(wallets)].map((w) => new PublicKey(w)).sort((a, b) => Buffer.compare(a.toBuffer(), b.toBuffer()));
}

// Addresses and instructions of one program deployment. No network access.
export class FuzzyProgram {
  constructor(readonly programId: PublicKey) {}

  game(host: PublicKey, gameId: bigint): PublicKey {
    return PublicKey.findProgramAddressSync([GAME_SEED, host.toBuffer(), u64(gameId)], this.programId)[0];
  }

  vault(game: PublicKey): PublicKey {
    return PublicKey.findProgramAddressSync([VAULT_SEED, game.toBuffer()], this.programId)[0];
  }

  ticket(game: PublicKey, wallet: PublicKey): PublicKey {
    return PublicKey.findProgramAddressSync([PLAYER_SEED, game.toBuffer(), wallet.toBuffer()], this.programId)[0];
  }

  createGame(input: {
    host: PublicKey;
    treasury: PublicKey;
    gameId: bigint;
    entryLamports: bigint;
    startTime: bigint;
    refundDelay: bigint;
  }): TransactionInstruction {
    const game = this.game(input.host, input.gameId);
    return new TransactionInstruction({
      programId: this.programId,
      keys: [
        { pubkey: input.host, isSigner: true, isWritable: true },
        { pubkey: game, isSigner: false, isWritable: true },
        { pubkey: this.vault(game), isSigner: false, isWritable: false },
        { pubkey: input.treasury, isSigner: false, isWritable: false },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data: Buffer.concat([
        IX.createGame,
        u64(input.gameId),
        u64(input.entryLamports),
        i64(input.startTime),
        i64(input.refundDelay),
      ]),
    });
  }

  // join, leave and refund take the same five accounts; only `game` differs in writability.
  private playerIx(name: 'join' | 'leave' | 'refund', game: PublicKey, player: PublicKey): TransactionInstruction {
    return new TransactionInstruction({
      programId: this.programId,
      keys: [
        { pubkey: player, isSigner: true, isWritable: true },
        { pubkey: game, isSigner: false, isWritable: name !== 'refund' },
        { pubkey: this.vault(game), isSigner: false, isWritable: true },
        { pubkey: this.ticket(game, player), isSigner: false, isWritable: true },
        { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
      ],
      data: IX[name],
    });
  }

  join(game: PublicKey, player: PublicKey): TransactionInstruction {
    return this.playerIx('join', game, player);
  }
  leave(game: PublicKey, player: PublicKey): TransactionInstruction {
    return this.playerIx('leave', game, player);
  }
  refund(game: PublicKey, player: PublicKey): TransactionInstruction {
    return this.playerIx('refund', game, player);
  }

  // `winners` must already be sorted (sortWallets). An empty list cancels the game.
  settle(input: { host: PublicKey; game: PublicKey; treasury: PublicKey; winners: PublicKey[] }): TransactionInstruction {
    const keys = [
      { pubkey: input.host, isSigner: true, isWritable: false },
      { pubkey: input.game, isSigner: false, isWritable: true },
      { pubkey: this.vault(input.game), isSigner: false, isWritable: true },
      { pubkey: input.treasury, isSigner: false, isWritable: true },
      { pubkey: SystemProgram.programId, isSigner: false, isWritable: false },
    ];
    for (const wallet of input.winners) {
      keys.push({ pubkey: this.ticket(input.game, wallet), isSigner: false, isWritable: false });
      keys.push({ pubkey: wallet, isSigner: false, isWritable: true });
    }
    return new TransactionInstruction({ programId: this.programId, keys, data: IX.settle });
  }
}

// ---------- reading a confirmed transaction ----------

interface RawIx {
  programId: string;
  accounts: string[];
  data: Buffer | null;
  parsed: unknown;
}

function rawInstructions(tx: ParsedTxLike): RawIx[] {
  const out: RawIx[] = [];
  for (const raw of tx.transaction.message.instructions) {
    if (typeof raw !== 'object' || raw === null) continue;
    const ix = raw as { programId?: unknown; accounts?: unknown; data?: unknown; parsed?: unknown };
    if (ix.programId === undefined || ix.programId === null) continue;
    let data: Buffer | null = null;
    if (typeof ix.data === 'string') {
      try {
        data = Buffer.from(bs58.decode(ix.data));
      } catch {
        data = null;
      }
    }
    out.push({
      programId: String(ix.programId),
      accounts: Array.isArray(ix.accounts) ? ix.accounts.map(String) : [],
      data,
      parsed: ix.parsed,
    });
  }
  return out;
}

function isSigner(tx: ParsedTxLike, wallet: string): boolean {
  return tx.transaction.message.accountKeys.some((k) => k.signer && String(k.pubkey) === wallet);
}

// True when the transaction succeeded and holds this program's `name` instruction, signed
// by `wallet`, for `game`.
export function hasPlayerInstruction(
  tx: ParsedTxLike | null,
  want: { programId: string; name: 'join' | 'leave' | 'refund'; wallet: string; game: string },
): boolean {
  if (!tx || !tx.meta || tx.meta.err !== null) return false;
  if (!isSigner(tx, want.wallet)) return false;
  return rawInstructions(tx).some(
    (ix) =>
      ix.programId === want.programId &&
      ix.data !== null &&
      ix.data.subarray(0, 8).equals(IX[want.name]) &&
      ix.accounts[0] === want.wallet &&
      ix.accounts[1] === want.game,
  );
}

export function hasMemo(tx: ParsedTxLike | null, memo: string): boolean {
  if (!tx) return false;
  return rawInstructions(tx).some(
    (ix) =>
      ix.programId === MEMO_PROGRAM_ID &&
      (ix.parsed === memo || (ix.data !== null && ix.data.toString('utf8') === memo)),
  );
}

// ---------- the adapter ----------

export function gameIdOf(chainRef: string): bigint {
  if (!chainRef.startsWith(REF_PREFIX)) throw new Error(`not a program game: ${chainRef}`);
  return BigInt(chainRef.slice(REF_PREFIX.length));
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class ProgramAdapter implements ChainAdapter {
  readonly mode = 'program' as const;
  readonly playersClaimRefunds = true;
  private readonly program: FuzzyProgram;
  private ticketRent: number | null = null;

  constructor(
    private readonly connection: Connection,
    private readonly agent: Keypair,
    private readonly treasury: PublicKey,
    programId: PublicKey,
    // Seconds after the start before players may refund a game that was never settled.
    private readonly refundDelaySeconds: number,
  ) {
    this.program = new FuzzyProgram(programId);
  }

  private gameAddress(game: Game): PublicKey {
    return this.program.game(this.agent.publicKey, gameIdOf(game.chainRef));
  }

  async createGame(entryLamports: number, startsAt: number): Promise<string> {
    const gameId = randomBytes(8).readBigUInt64LE();
    const ix = this.program.createGame({
      host: this.agent.publicKey,
      treasury: this.treasury,
      gameId,
      entryLamports: BigInt(entryLamports),
      startTime: BigInt(Math.floor(startsAt / 1000)),
      refundDelay: BigInt(this.refundDelaySeconds),
    });
    const signature = await this.sendAsAgent([ix]);
    log.info(`program: game ${gameId} created at ${this.program.game(this.agent.publicKey, gameId).toBase58()}`, signature);
    return `${REF_PREFIX}${gameId}`;
  }

  async buildJoinTx(game: Game, wallet: string, userId: string): Promise<string> {
    const player = new PublicKey(wallet);
    this.ticketRent ??= await this.connection.getMinimumBalanceForRentExemption(TICKET_SPACE);
    const balance = await this.connection.getBalance(player, 'confirmed');
    if (balance < game.entryLamports + this.ticketRent + FEE_HEADROOM_LAMPORTS) throw new NotEnoughSolError();

    return this.unsigned(player, [
      this.program.join(this.gameAddress(game), player),
      // Links the payment to the account: fuzzy:<gameId>:<userId>.
      new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [], data: Buffer.from(joinMemo(game.id, userId), 'utf8') }),
    ]);
  }

  async verifyJoin(game: Game, wallet: string, userId: string, signature: string): Promise<boolean> {
    const tx = await this.fetchConfirmed(signature);
    const joined = hasPlayerInstruction(tx, {
      programId: this.program.programId.toBase58(),
      name: 'join',
      wallet,
      game: this.gameAddress(game).toBase58(),
    });
    // The program already took exactly the entry fee, or the instruction would have failed.
    return joined && hasMemo(tx, joinMemo(game.id, userId));
  }

  // The player signs `leave`; the server only learns of it in /tx/leave/confirm.
  async leave(game: Game, wallet: string): Promise<LeaveOutcome> {
    const player = new PublicKey(wallet);
    return { kind: 'sign', transaction: await this.unsigned(player, [this.program.leave(this.gameAddress(game), player)]) };
  }

  async verifyLeave(game: Game, wallet: string, signature: string): Promise<boolean> {
    return hasPlayerInstruction(await this.fetchConfirmed(signature), {
      programId: this.program.programId.toBase58(),
      name: 'leave',
      wallet,
      game: this.gameAddress(game).toBase58(),
    });
  }

  // The ticket is closed by `refund`, so it exists exactly as long as the entry is owed.
  async canRefund(game: Game, wallet: string): Promise<boolean> {
    const ticket = this.program.ticket(this.gameAddress(game), new PublicKey(wallet));
    return (await this.connection.getAccountInfo(ticket, 'confirmed')) !== null;
  }

  async buildRefundTx(game: Game, wallet: string): Promise<string> {
    const player = new PublicKey(wallet);
    const address = this.gameAddress(game);
    if (!(await this.canRefund(game, wallet))) throw new NoRefundError('this wallet holds no ticket for this game');
    return this.unsigned(player, [this.program.refund(address, player)]);
  }

  async settle(game: Game, winnerWallets: string[]): Promise<string> {
    const winners = sortWallets(winnerWallets);
    if (winners.length === 0) throw new Error('settle needs at least one winner');
    if (winners.length > MAX_WINNERS) {
      throw new Error(
        `the program pays at most ${MAX_WINNERS} winners in one settle, this game has ${winners.length}; ` +
          'players can take their entry back with refund once the refund delay has passed',
      );
    }
    return this.sendSettle(game, winners);
  }

  // The program cannot send entries back by itself. Marking the game Cancelled lets every
  // player refund themselves at once, without waiting for the refund delay.
  async refundAll(game: Game, wallets: string[]): Promise<string | null> {
    if (wallets.length === 0) return null;
    return this.sendSettle(game, []);
  }

  private async sendSettle(game: Game, winners: PublicKey[]): Promise<string> {
    const instructions = [
      ComputeBudgetProgram.setComputeUnitLimit({ units: 400_000 }),
      this.program.settle({
        host: this.agent.publicKey,
        game: this.gameAddress(game),
        treasury: this.treasury,
        winners,
      }),
    ];
    // Settling is only allowed once the CHAIN's clock has reached the start time, and
    // that clock can lag. A game cancelled right at its start hits this.
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.sendAsAgent(instructions);
      } catch (e) {
        if (!hasProgramError(e, GAME_NOT_STARTED) || attempt >= 8) throw e;
        log.warn(`program: settle of ${game.id} is ahead of the chain clock, retrying (${attempt})`);
        await sleep(4000);
      }
    }
  }

  private async sendAsAgent(instructions: TransactionInstruction[]): Promise<string> {
    const tx = new Transaction().add(...instructions);
    tx.feePayer = this.agent.publicKey;
    return sendAndConfirm(this.connection, tx, [this.agent]);
  }

  private async unsigned(feePayer: PublicKey, instructions: TransactionInstruction[]): Promise<string> {
    const { blockhash } = await this.connection.getLatestBlockhash('confirmed');
    const tx = new Transaction({ feePayer, recentBlockhash: blockhash }).add(...instructions);
    return tx.serialize({ requireAllSignatures: false, verifySignatures: false }).toString('base64');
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
      await sleep(1500);
    }
    return null;
  }
}
