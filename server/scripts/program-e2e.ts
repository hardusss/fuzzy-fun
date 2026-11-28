// End-to-end check of CHAIN_MODE=program against the real compiled program.
//
//   1. cd ../program && cargo build-sbf
//   2. solana-test-validator --reset --bpf-program <PROGRAM_ID> ../program/target/deploy/fuzzy.so
//   3. bun scripts/program-e2e.ts
//
// Reads E2E_RPC and E2E_PROGRAM_ID only (not the server's own .env values).
// Uses throwaway keys on the local validator only. Nothing here touches devnet.
import { Connection, Keypair, LAMPORTS_PER_SOL, PublicKey, Transaction } from '@solana/web3.js';
import { FuzzyProgram, ProgramAdapter, gameIdOf } from '../src/chain/program';
import { NoRefundError } from '../src/chain/types';
import type { Game } from '../src/db/types';

const RPC = process.env.E2E_RPC || 'http://127.0.0.1:8899';
const PROGRAM_ID = new PublicKey(process.env.E2E_PROGRAM_ID || '96ZDRCYDsFJ1CfF3Kh9MZcgA2kwg9BwiT9xUS16CVVRy');
const ENTRY = LAMPORTS_PER_SOL / 20;
const STARTS_IN_MS = 20_000;

const connection = new Connection(RPC, 'confirmed');
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
let checks = 0;

function check(ok: boolean, what: string): void {
  if (!ok) throw new Error(`FAILED: ${what}`);
  checks++;
  console.log(`  ok  ${what}`);
}

async function funded(sol: number): Promise<Keypair> {
  const key = Keypair.generate();
  const sig = await connection.requestAirdrop(key.publicKey, sol * LAMPORTS_PER_SOL);
  await connection.confirmTransaction(sig, 'confirmed');
  return key;
}

// What the wallet app does: sign the server's transaction and send it.
async function signAndSend(base64: string, signer: Keypair): Promise<string> {
  const tx = Transaction.from(Buffer.from(base64, 'base64'));
  tx.partialSign(signer);
  // The same HTTP-only confirmation the server uses.
  const sig = await connection.sendRawTransaction(tx.serialize());
  for (let i = 0; i < 60; i++) {
    const status = (await connection.getSignatureStatuses([sig])).value[0];
    if (status?.err) throw new Error(`transaction failed: ${JSON.stringify(status.err)}`);
    if (status?.confirmationStatus === 'confirmed' || status?.confirmationStatus === 'finalized') return sig;
    await new Promise((r) => setTimeout(r, 400));
  }
  throw new Error('transaction not confirmed');
}

function gameRow(id: string, chainRef: string, startsAt: number, players: number): Game {
  return {
    id,
    status: 'scheduled',
    startsAt,
    entryLamports: ENTRY,
    potLamports: ENTRY * players,
    playersCount: players,
    totalQuestions: 10,
    secondsPerQuestion: 5,
    chainRef,
    settleSignature: null,
    winnersCount: 0,
    payoutLamports: 0,
    refunded: false,
    finishedEvent: null,
    introAudioUrl: null,
  };
}

const agent = await funded(10);
const treasury = Keypair.generate().publicKey;
const adapter = new ProgramAdapter(connection, agent, treasury, PROGRAM_ID, 3600);
const program = new FuzzyProgram(PROGRAM_ID);
const balance = (key: PublicKey) => connection.getBalance(key, 'confirmed');

// ---------- game 1: join, leave, settle ----------
console.log('game 1: three join, one leaves, one wins');
const startsAt1 = Date.now() + STARTS_IN_MS;
const ref1 = await adapter.createGame(ENTRY, startsAt1);
const game1 = gameRow('e2e-game-1', ref1, startsAt1, 2);
const address1 = program.game(agent.publicKey, gameIdOf(ref1));
const vault1 = program.vault(address1);

const [alice, bob, carol] = [await funded(1), await funded(1), await funded(1)];
const joinSigs: string[] = [];
for (const [i, player] of [alice, bob, carol].entries()) {
  const tx = await adapter.buildJoinTx(game1, player.publicKey.toBase58(), `user-${i}`);
  joinSigs.push(await signAndSend(tx, player));
}
check((await balance(vault1)) === 3 * ENTRY, 'vault holds three entries');
check(await adapter.verifyJoin(game1, alice.publicKey.toBase58(), 'user-0', joinSigs[0]!), 'verifyJoin accepts the real join');
check(!(await adapter.verifyJoin(game1, alice.publicKey.toBase58(), 'user-1', joinSigs[0]!)), 'verifyJoin rejects another user id');
check(!(await adapter.verifyJoin(game1, bob.publicKey.toBase58(), 'user-0', joinSigs[0]!)), 'verifyJoin rejects another wallet');

let doubleJoin = false;
try {
  await signAndSend(await adapter.buildJoinTx(game1, alice.publicKey.toBase58(), 'user-0'), alice);
} catch {
  doubleJoin = true;
}
check(doubleJoin, 'a second join by the same wallet fails');

const leave = await adapter.leave(game1, carol.publicKey.toBase58());
check(leave.kind === 'sign', 'leave asks the player to sign');
if (leave.kind === 'sign') {
  const sig = await signAndSend(leave.transaction, carol);
  check(await adapter.verifyLeave(game1, carol.publicKey.toBase58(), sig), 'verifyLeave accepts the real leave');
  check(!(await adapter.verifyLeave(game1, carol.publicKey.toBase58(), joinSigs[2]!)), 'verifyLeave rejects a join signature');
}
check((await balance(vault1)) === 2 * ENTRY, 'vault holds two entries after the leave');

const aliceBefore = await balance(alice.publicKey);
console.log('  ... waiting for the start');
await sleep(Math.max(0, startsAt1 - Date.now()) + 500);
await adapter.settle(game1, [alice.publicKey.toBase58()]);
check((await balance(alice.publicKey)) - aliceBefore === (2 * ENTRY * 9) / 10, 'winner received 90% of the pot');
check((await balance(treasury)) === (2 * ENTRY) / 10, 'treasury received 10%');
check((await balance(vault1)) === 0, 'vault is empty');

let secondSettle = false;
try {
  await adapter.settle(game1, [bob.publicKey.toBase58()]);
} catch {
  secondSettle = true;
}
check(secondSettle, 'a second settle fails');

// ---------- game 2: nobody wins, players claim their entry ----------
console.log('game 2: cancelled, the player claims the entry');
const startsAt2 = Date.now() + STARTS_IN_MS;
const ref2 = await adapter.createGame(ENTRY, startsAt2);
const game2 = gameRow('e2e-game-2', ref2, startsAt2, 1);
const vault2 = program.vault(program.game(agent.publicKey, gameIdOf(ref2)));

const dave = await funded(1);
await signAndSend(await adapter.buildJoinTx(game2, dave.publicKey.toBase58(), 'user-d'), dave);

let earlyRefund = false;
try {
  await signAndSend(await adapter.buildRefundTx(game2, dave.publicKey.toBase58()), dave);
} catch {
  earlyRefund = true;
}
check(earlyRefund, 'refund before the game is cancelled fails');

console.log('  ... waiting for the start');
await sleep(Math.max(0, startsAt2 - Date.now()) + 500);
const cancelSig = await adapter.refundAll(game2, [dave.publicKey.toBase58()]);
check(typeof cancelSig === 'string', 'refundAll cancels the game on chain');
check((await balance(vault2)) === ENTRY, 'the entry is still in the vault, waiting to be claimed');

const daveBefore = await balance(dave.publicKey);
await signAndSend(await adapter.buildRefundTx(game2, dave.publicKey.toBase58()), dave);
check((await balance(dave.publicKey)) > daveBefore + ENTRY - 10_000, 'the player took the entry (and ticket rent) back');
check((await balance(vault2)) === 0, 'vault is empty');

let twice = false;
try {
  await adapter.buildRefundTx(game2, dave.publicKey.toBase58());
} catch (e) {
  twice = e instanceof NoRefundError;
}
check(twice, 'a second claim is refused: the ticket is gone');

console.log(`\nall ${checks} checks passed`);
