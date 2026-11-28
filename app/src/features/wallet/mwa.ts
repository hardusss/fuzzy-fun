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

// Short technical description of a failure, for the log and the error detail.
function describe(error: unknown): string {
  const code = (error as { code?: unknown } | null)?.code;
  const message = error instanceof Error ? error.message : String(error);
  return code === undefined ? message : `${String(code)}: ${message}`;
}

// Mobile Wallet Adapter reports failures in several shapes; this sorts them into
// the few cases the app has a message for.
function toWalletError(error: unknown): WalletError {
  if (error instanceof WalletError) return error;
  const code = (error as { code?: unknown } | null)?.code;
  const message = describe(error);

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
  try {
    return await transact(async (wallet: Web3MobileWallet) => {
      const address = await authorize(wallet);
      try {
        return await work({
          address,
          signAndSend: async (transactionBase64) => {
            try {
              return await signAndSend(wallet, decodeTransaction(transactionBase64));
            } catch (error) {
              throw toWalletError(error);
            }
          },
        });
      } catch (error) {
        // Whatever the caller's own code threw (a server error, say) is not a wallet
        // failure and must reach the caller as it is.
        throw new FromCaller(error);
      }
    });
  } catch (error) {
    if (error instanceof FromCaller) throw error.error;
    if (__DEV__) console.log('[wallet] failed:', describe(error));
    throw toWalletError(error);
  }
}

class FromCaller {
  constructor(readonly error: unknown) {}
}

// Accounts come back base64-encoded.
function addressOf(auth: { accounts?: readonly { address: string }[] } | null): string | null {
  const account = auth?.accounts?.[0];
  return account ? new PublicKey(Buffer.from(account.address, 'base64')).toBase58() : null;
}

// Authorizes this session and returns the wallet's address.
//
// With a saved token the wallet is asked to reuse the earlier approval. Wallets differ
// in what they answer: newer ones return the accounts again; older ("legacy") ones, such
// as Phantom, confirm with a token only and list no accounts; and a token can simply have
// expired. All three have to end with a usable address.
async function authorize(wallet: Web3MobileWallet): Promise<string> {
  const saved = useSettings.getState().wallet;

  if (saved) {
    try {
      const auth = await wallet.authorize({ chain: CHAIN, identity: APP_IDENTITY, auth_token: saved.authToken });
      // No accounts in the answer: the approval that was confirmed is the saved one.
      const address = addressOf(auth) ?? saved.address;
      useSettings.getState().setWallet({ address, authToken: auth?.auth_token ?? saved.authToken });
      return address;
    } catch (error) {
      const kind = toWalletError(error).kind;
      // The user said no, or there is no wallet: asking again would not help.
      if (kind === 'no_wallet_app') throw error;
      if (__DEV__) console.log('[wallet] saved approval was not accepted, asking again:', describe(error));
      useSettings.getState().setWallet(null);
    }
  }

  // First connection, or the saved approval is no longer valid: ask the user.
  const auth = await wallet.authorize({ chain: CHAIN, identity: APP_IDENTITY });
  const address = addressOf(auth);
  if (!address) throw new WalletError('unknown', 'The wallet returned no account');
  useSettings.getState().setWallet({ address, authToken: auth.auth_token });
  return address;
}

// Asks the wallet to sign and send. A wallet that can only sign gets the transaction
// back from us and we send it ourselves.
async function signAndSend(wallet: Web3MobileWallet, transaction: Transaction | VersionedTransaction): Promise<string> {
  try {
    const [signature] = await wallet.signAndSendTransactions({ transactions: [transaction] });
    if (!signature) throw new WalletError('not_sent', 'The wallet returned no signature');
    return signature;
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    const unsupported = code === -32601 || /not (supported|implemented)|method not found/i.test(describe(error));
    if (!unsupported) throw error;
  }

  const [signed] = await wallet.signTransactions({ transactions: [transaction] });
  if (!signed) throw new WalletError('not_sent', 'The wallet returned no signed transaction');
  connection ??= new Connection(RPC_URL, 'confirmed');
  return connection.sendRawTransaction(signed.serialize());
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
