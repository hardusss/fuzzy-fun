import { transact, type Web3MobileWallet } from '@solana-mobile/mobile-wallet-adapter-protocol-web3js';
import { Buffer } from 'buffer';
import { Connection, PublicKey, Transaction, VersionedTransaction } from '@solana/web3.js';
import { useSettings } from '@/store/settings';

// Shown by the wallet app in its approval dialog.
const APP_IDENTITY = {
  name: 'fuzzy.fun',
  uri: 'https://fuzzy.fun',
  icon: 'favicon.ico',
};

const CHAIN = 'solana:devnet';
const RPC_URL = process.env.EXPO_PUBLIC_SOLANA_RPC || 'https://api.devnet.solana.com';

export type WalletErrorKind = 'no_wallet_app' | 'rejected' | 'not_sent' | 'unknown';

export class WalletError extends Error {
  constructor(public kind: WalletErrorKind, message: string) {
    super(message);
    this.name = 'WalletError';
  }
}

// Mobile Wallet Adapter reports failures in several shapes; this sorts them into
// the few cases the app has a message for.
function toWalletError(error: unknown): WalletError {
  if (error instanceof WalletError) return error;
  const code = (error as { code?: unknown } | null)?.code;
  const message = error instanceof Error ? error.message : String(error);

  if (code === 'ERROR_WALLET_NOT_FOUND' || /no installed wallet|wallet not found/i.test(message)) {
    return new WalletError('no_wallet_app', message);
  }
  // -1 authorization declined, -3 signing declined, or the user closed the wallet.
  if (code === -1 || code === -3 || code === 'ERROR_SESSION_CLOSED' || /declin|cancel|reject/i.test(message)) {
    return new WalletError('rejected', message);
  }
  // -4: signed, but the wallet could not submit it.
  if (code === -4) return new WalletError('not_sent', message);
  return new WalletError('unknown', message);
}

function decodeTransaction(base64: string): Transaction | VersionedTransaction {
  const bytes = Buffer.from(base64, 'base64');
  try {
    return VersionedTransaction.deserialize(bytes);
  } catch {
    return Transaction.from(bytes);
  }
}

export interface WalletSession {
  // base58 public key of the authorized account
  address: string;
  // Asks the wallet to sign and send a base64 transaction; resolves with its signature.
  signAndSend: (transactionBase64: string) => Promise<string>;
}

// Opens the wallet app once, authorizes, and runs `work` inside that one session.
// So "connect, then sign" is a single trip to the wallet, not two.
export async function withWallet<T>(work: (session: WalletSession) => Promise<T>): Promise<T> {
  const saved = useSettings.getState().wallet;
  try {
    return await transact(async (wallet: Web3MobileWallet) => {
      const auth = await wallet.authorize({
        chain: CHAIN,
        identity: APP_IDENTITY,
        auth_token: saved?.authToken,
      });
      const account = auth.accounts[0];
      if (!account) throw new WalletError('unknown', 'The wallet returned no account');

      // Accounts come back base64-encoded.
      const address = new PublicKey(Buffer.from(account.address, 'base64')).toBase58();
      useSettings.getState().setWallet({ address, authToken: auth.auth_token });

      return work({
        address,
        signAndSend: async (transactionBase64) => {
          const [signature] = await wallet.signAndSendTransactions({
            transactions: [decodeTransaction(transactionBase64)],
          });
          if (!signature) throw new WalletError('not_sent', 'The wallet returned no signature');
          return signature;
        },
      });
    });
  } catch (error) {
    throw toWalletError(error);
  }
}

export async function connectWallet(): Promise<string> {
  return withWallet(async ({ address }) => address);
}

// Forgets the wallet on this phone. The wallet app keeps its own record until it expires.
export function disconnectWallet(): void {
  useSettings.getState().setWallet(null);
}

let connection: Connection | null = null;

export async function getBalanceLamports(address: string): Promise<number> {
  connection ??= new Connection(RPC_URL, 'confirmed');
  return connection.getBalance(new PublicKey(address));
}
