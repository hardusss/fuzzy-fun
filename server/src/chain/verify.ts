// Pure checks on a parsed transaction (the shape of getParsedTransaction), so they can be
// unit-tested without an RPC.

export const MEMO_PROGRAM_ID = 'MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr';
export const SYSTEM_PROGRAM_ID = '11111111111111111111111111111111';

export function joinMemo(gameId: string, userId: string): string {
  return `fuzzy:${gameId}:${userId}`;
}

// The parts of ParsedTransactionWithMeta these checks read.
export interface ParsedTxLike {
  meta: { err: unknown } | null;
  transaction: {
    message: {
      accountKeys: { pubkey: { toString(): string } | string; signer: boolean }[];
      instructions: unknown[];
    };
  };
}

interface ParsedIx {
  programId: string;
  parsed: unknown;
}

function instructions(tx: ParsedTxLike): ParsedIx[] {
  const out: ParsedIx[] = [];
  for (const raw of tx.transaction.message.instructions) {
    if (typeof raw !== 'object' || raw === null) continue;
    const ix = raw as { programId?: { toString(): string } | string; parsed?: unknown };
    if (ix.programId === undefined) continue;
    out.push({ programId: ix.programId.toString(), parsed: ix.parsed });
  }
  return out;
}

function transfers(tx: ParsedTxLike): { source: string; destination: string; lamports: number }[] {
  const out: { source: string; destination: string; lamports: number }[] = [];
  for (const ix of instructions(tx)) {
    if (ix.programId !== SYSTEM_PROGRAM_ID) continue;
    const p = ix.parsed as { type?: string; info?: Record<string, unknown> } | undefined;
    if (!p || p.type !== 'transfer' || !p.info) continue;
    const { source, destination, lamports } = p.info;
    if (typeof source === 'string' && typeof destination === 'string' && typeof lamports === 'number') {
      out.push({ source, destination, lamports });
    }
  }
  return out;
}

function memos(tx: ParsedTxLike): string[] {
  return instructions(tx)
    .filter((ix) => ix.programId === MEMO_PROGRAM_ID && typeof ix.parsed === 'string')
    .map((ix) => ix.parsed as string);
}

// A join pays for one game and one user: the transaction succeeded, the wallet signed and
// paid the fee, it holds exactly one transfer wallet -> vault of exactly the entry, and
// the memo names this game and this user.
export function isValidJoin(
  tx: ParsedTxLike | null,
  want: { wallet: string; vault: string; lamports: number; memo: string },
): boolean {
  if (!tx || !tx.meta || tx.meta.err !== null) return false;
  const payer = tx.transaction.message.accountKeys[0];
  if (!payer || !payer.signer || payer.pubkey.toString() !== want.wallet) return false;
  const toVault = transfers(tx).filter((t) => t.destination === want.vault);
  if (toVault.length !== 1) return false;
  const t = toVault[0];
  if (!t || t.source !== want.wallet || t.lamports !== want.lamports) return false;
  const m = memos(tx);
  return m.length === 1 && m[0] === want.memo;
}

// A refund sent by the vault: succeeded and moves exactly the entry vault -> wallet.
export function isValidRefund(
  tx: ParsedTxLike | null,
  want: { wallet: string; vault: string; lamports: number },
): boolean {
  if (!tx || !tx.meta || tx.meta.err !== null) return false;
  return transfers(tx).some(
    (t) => t.source === want.vault && t.destination === want.wallet && t.lamports === want.lamports,
  );
}
