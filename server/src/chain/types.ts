// What the server needs from the chain. Two implementations, picked by CHAIN_MODE:
//   transfer.ts - the agent wallet is the vault (works without the program)
//   program.ts  - the Anchor program in ../program holds the pot

import type { Game } from '../db/types';

export type LeaveOutcome =
  // The server returned the entry itself.
  | { kind: 'done'; signature: string }
  // The player has to sign this transaction (base64).
  | { kind: 'sign'; transaction: string };

export class NotEnoughSolError extends Error {
  constructor() {
    super('wallet does not hold the entry plus the network fee');
  }
}

export class NoRefundError extends Error {
  constructor(reason = 'nothing to refund') {
    super(reason);
  }
}

export interface ChainAdapter {
  readonly mode: 'transfer' | 'program';

  // Creates the game on chain and returns the reference stored in games.chain_ref.
  createGame(entryLamports: number, startsAt: number): Promise<string>;

  // Unsigned base64 transaction, fee payer = player, recent blockhash set.
  // Throws NotEnoughSolError when the wallet cannot pay.
  buildJoinTx(game: Game, wallet: string, userId: string): Promise<string>;

  // True when `signature` is confirmed and pays exactly the entry of THIS game from this
  // wallet for this user.
  verifyJoin(game: Game, wallet: string, userId: string, signature: string): Promise<boolean>;

  leave(game: Game, wallet: string): Promise<LeaveOutcome>;
  verifyLeave(game: Game, wallet: string, signature: string): Promise<boolean>;

  // 10% to the treasury, the rest split equally, remainder to the treasury.
  settle(game: Game, winnerWallets: string[]): Promise<string>;

  // Gives every wallet its entry back. Null when there is nothing to send.
  // In program mode this only marks the game cancelled on chain: the program never
  // pushes money back, each player claims it (buildRefundTx).
  refundAll(game: Game, wallets: string[]): Promise<string | null>;

  // True when players of a refunded game have to claim their entry themselves.
  readonly playersClaimRefunds: boolean;

  // True while this wallet's entry for a refunded game is still waiting to be claimed.
  canRefund(game: Game, wallet: string): Promise<boolean>;

  // Unsigned base64 transaction with which the player takes the entry back from a
  // cancelled game. Throws NoRefundError when there is nothing to take.
  buildRefundTx(game: Game, wallet: string): Promise<string>;
}
