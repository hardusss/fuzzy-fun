import { useGame } from '@/features/game/store';
import { getBalanceLamports, WalletError, withWallet } from '@/features/wallet/mwa';
import { api, ApiError } from '@/lib/api';
import { copy, t } from '@/lib/copy';
import { sol } from '@/lib/format';

export type JoinStep = 'wallet' | 'joining';

// Room for the network fee on top of the entry.
const FEE_RESERVE_LAMPORTS = 20_000;
// The server looks the transaction up on chain; right after sending it may not be there yet.
const CONFIRM_TRIES = 6;
const CONFIRM_WAIT_MS = 1_500;

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

// Turns anything thrown by the wallet or the server into a line from copy.errors.
export function errorText(error: unknown, entryLamports = 0): string {
  if (error instanceof WalletError) {
    if (error.kind === 'no_wallet_app') return copy.errors.noWalletApp;
    if (error.kind === 'rejected') return copy.errors.walletRejected;
    if (error.kind === 'not_sent') return copy.errors.txFailed;
    return copy.errors.generic;
  }
  if (error instanceof ApiError) {
    if (error.code === 'offline') return copy.errors.offline;
    if (error.code === 'game_started') return copy.errors.gameStarted;
    if (error.code === 'not_enough_sol') return t(copy.errors.notEnoughSol, { entry: sol(entryLamports) });
    if (error.code === 'tx_failed') return copy.errors.txFailed;
  }
  return copy.errors.generic;
}

async function confirmJoin(gameId: string, wallet: string, signature: string) {
  for (let attempt = 1; ; attempt++) {
    try {
      return await api.joinConfirm({ gameId, wallet, signature });
    } catch (error) {
      const retryable = error instanceof ApiError && (error.code === 'tx_failed' || error.code === 'offline');
      if (!retryable || attempt >= CONFIRM_TRIES) throw error;
      await wait(CONFIRM_WAIT_MS);
    }
  }
}

// Connect (if needed), pay the entry, tell the server. One trip to the wallet app.
export async function joinGame(onStep: (step: JoinStep) => void): Promise<void> {
  const game = useGame.getState().game;
  if (!game) throw new ApiError('not_found', 'No game');

  onStep('wallet');
  const { address, signature } = await withWallet(async (session) => {
    const balance = await getBalanceLamports(session.address).catch(() => null);
    if (balance !== null && balance < game.entryLamports + FEE_RESERVE_LAMPORTS) {
      throw new ApiError('not_enough_sol', 'Not enough SOL');
    }
    const { transaction } = await api.joinTx({ gameId: game.id, wallet: session.address });
    return { address: session.address, signature: await session.signAndSend(transaction) };
  });

  onStep('joining');
  const result = await confirmJoin(game.id, address, signature);
  useGame.getState().applySnapshot(result);
}

// A cancelled game whose entries the players collect themselves (finished.claimRefund).
// Resolves normally when there is nothing left to take: the entry is already back.
export async function claimRefund(gameId: string): Promise<void> {
  let transaction: string;
  try {
    ({ transaction } = await api.refundTx({ gameId }));
  } catch (error) {
    if (error instanceof ApiError && error.code === 'not_joined') return;
    throw error;
  }
  await withWallet((session) => session.signAndSend(transaction));
}

// Give the entry back before the start.
export async function leaveGame(): Promise<void> {
  const state = useGame.getState();
  const game = state.game;
  if (!game) return;

  const response = await api.leave({ gameId: game.id });
  let updated = response.kind === 'done' ? response.game : null;

  if (response.kind === 'sign') {
    const signature = await withWallet((session) => session.signAndSend(response.transaction));
    for (let attempt = 1; ; attempt++) {
      try {
        updated = (await api.leaveConfirm({ gameId: game.id, signature })).game;
        break;
      } catch (error) {
        const retryable = error instanceof ApiError && (error.code === 'tx_failed' || error.code === 'offline');
        if (!retryable || attempt >= CONFIRM_TRIES) throw error;
        await wait(CONFIRM_WAIT_MS);
      }
    }
  }

  useGame.getState().applySnapshot({ game: updated ?? game, me: null });
}
