import { useGame } from '@/features/game/store';
import { connectWallet, getBalanceLamports, WalletError, withWallet } from '@/features/wallet/mwa';
import { useSettings } from '@/store/settings';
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
    return withDetail(copy.errors.generic, `wallet: ${error.message}`);
  }
  if (error instanceof ApiError) {
    if (error.code === 'offline') return copy.errors.offline;
    if (error.code === 'unauthorized') return copy.errors.sessionEnded;
    if (error.code === 'game_started') return copy.errors.gameStarted;
    if (error.code === 'not_enough_sol') return t(copy.errors.notEnoughSol, { entry: sol(entryLamports) });
    if (error.code === 'tx_failed') return copy.errors.txFailed;
    return withDetail(copy.errors.generic, `${error.code}: ${error.message}`);
  }
  return withDetail(copy.errors.generic, error instanceof Error ? error.message : String(error));
}

// The generic message says nothing about the cause. Until the app is past testing, the
// technical reason rides along in brackets so a screenshot is enough to find the bug.
function withDetail(text: string, detail: string): string {
  const short = detail.replace(/\s+/g, ' ').trim().slice(0, 110);
  return short ? `${text} [${short}]` : text;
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

// The entry transaction for this wallet, fetched while OUR app is on screen.
async function entryTransaction(game: { id: string; entryLamports: number }, wallet: string): Promise<string> {
  const balance = await getBalanceLamports(wallet).catch(() => null);
  if (balance !== null && balance < game.entryLamports + FEE_RESERVE_LAMPORTS) {
    throw new ApiError('not_enough_sol', 'Not enough SOL');
  }
  for (let attempt = 1; ; attempt++) {
    try {
      return (await api.joinTx({ gameId: game.id, wallet })).transaction;
    } catch (error) {
      // Right after coming back from the wallet the network can need a moment.
      const retry = error instanceof ApiError && error.code === 'offline' && attempt < 3;
      if (!retry) throw error;
      await wait(800);
    }
  }
}

// Connect (if needed), pay the entry, tell the server.
//
// Nothing here talks to the network while the wallet app is in front. With most wallets
// our app is in the background at that moment and its requests stall or fail, which
// leaves the wallet sitting on an empty screen. So: learn the address, come back, build
// the transaction, and only then open the wallet again to sign it.
export async function joinGame(onStep: (step: JoinStep) => void): Promise<void> {
  const game = useGame.getState().game;
  if (!game) throw new ApiError('not_found', 'No game');

  try {
    onStep('wallet');
    let address = useSettings.getState().wallet?.address ?? (await connectWallet());

    let signature: string | null = null;
    // A second round only if the wallet turns out to hold a different account than the
    // one the transaction was built for.
    for (let round = 1; signature === null; round++) {
      const transaction = await entryTransaction(game, address);
      const expected = address;
      const signed = await withWallet(
        async (session): Promise<{ signature: string; other: null } | { signature: null; other: string }> =>
          session.address === expected
            ? { signature: await session.signAndSend(transaction), other: null }
            : { signature: null, other: session.address },
      );
      if (signed.signature !== null) signature = signed.signature;
      else if (round >= 2) throw new WalletError('unknown', 'The wallet keeps switching accounts');
      else address = signed.other;
    }

    onStep('joining');
    const result = await confirmJoin(game.id, address, signature);
    useGame.getState().applySnapshot(result);
  } catch (error) {
    // The server already has this player (an earlier try got through): show that.
    if (error instanceof ApiError && error.code === 'already_joined') {
      await useGame.getState().refresh();
      if (useGame.getState().me?.status === 'in') return;
    }
    throw error;
  }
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
