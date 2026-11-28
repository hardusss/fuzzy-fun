# fuzzy.fun server

The host agent: runs the game clock, writes the questions and the voice, checks the entry
payments, pays the winners. Bun + Supabase + Solana devnet. Design: `../docs/ARCHITECTURE.md`.
The contract with the app is `src/protocol.ts` (same file as `app/src/types/protocol.ts`).

## Set up

1. **Database.** Open the Supabase SQL editor, paste `../supabase/migrations/0001_init.sql`
   and run it. (Or, with the Supabase CLI linked to the project: `supabase db push` from the
   repo root.) It creates the tables, RLS, the `leaderboard` view and the public `audio` bucket.
2. **Config.** `cp .env.example .env` and fill it in. Required: `SUPABASE_URL`,
   `SUPABASE_SERVICE_KEY`, `AGENT_SECRET_KEY`. Set `ADMIN_TOKEN` to be able to start games.
   Without `LLM_API_KEY` the questions come from a built-in bank; without the ElevenLabs
   key and voice id the host is silent. The server stops at boot with one line naming the
   variable if a required one is missing.
3. **Agent wallet.** Fund it on devnet (`solana airdrop 2 <agent address>`); it pays the
   network fees. The treasury wallet must already exist on chain (hold some SOL).

## Run

```sh
bun install
bun run dev        # watch mode; `bun run start` for a plain run
bun test           # rules, chain checks, a whole game on in-memory storage
bun run typecheck
```

It listens on `0.0.0.0:8787` (`PORT`). The Android emulator reaches it at `http://10.0.2.2:8787`.

## Start a game

```sh
curl -X POST http://localhost:8787/admin/games \
  -H "x-admin-token: $ADMIN_TOKEN" -H "content-type: application/json" \
  -d '{"startsInSeconds": 120, "entrySol": 0.05}'
```

Optional fields: `totalQuestions`, `secondsPerQuestion`, `topic`. `startsInSeconds` counts
from the request; leave at least a minute so questions and audio are ready. Or set
`AUTO_SCHEDULE_MINUTES` and the server keeps one upcoming game by itself.

`GET /health` shows whether it is up; `GET /time` is the clock the app syncs to.

## CHAIN_MODE

- `transfer` (default) - no program needed. The agent wallet is the vault: a player joins by
  sending the entry to it with a memo `fuzzy:<gameId>:<userId>`, the server checks that
  transaction on chain, and the agent wallet sends refunds and payouts (10% to
  `TREASURY_PUBKEY`, the rest split equally, remainder to the treasury).
- `program` - the Anchor program in `../program` holds the pot. Needs `PROGRAM_ID` (the
  deployed program) and the agent wallet as the game host. Differences from `transfer`:
  - Leaving is signed by the player (`/tx/leave` returns a transaction, then `/tx/leave/confirm`).
  - The program never pushes refunds. A cancelled game is marked Cancelled on chain and
    each player takes the entry back with their own signature (`POST /tx/refund`; the
    `finished` event carries `claimRefund: true` and the app shows a button).
  - All winners are paid in one transaction, so at most 12 winners per game. With more,
    the payout fails loudly and players can refund after `REFUND_DELAY_SECONDS`.
  - `src/chain/program.ts` builds the instructions by hand; if the program's accounts or
    arguments change, change that file too.

To check program mode against the real compiled program on a local validator:

```sh
cd ../program && cargo build-sbf && cd ../server
solana-test-validator --reset --bpf-program <PROGRAM_ID> ../program/target/deploy/fuzzy.so
bun scripts/program-e2e.ts      # in another terminal
```

## Push notifications

Optional. Sent through Firebase Cloud Messaging when `FIREBASE_SERVICE_ACCOUNT` is set
(apply `../supabase/migrations/0002_push.sql` first):

| When | To whom | Text |
| --- | --- | --- |
| A game is created | every device | New game is open |
| 5 minutes before the start | every device | Game starts in 5 minutes, with the pot and player count |
| 1 minute before the start | players of the game | Starts in 1 minute |
| Someone joins | the other players, at most once a minute | pot and players, "@handle joined" |
| The game ends | the winners | You won {amount} SOL |
| Nobody won, or the game was cancelled | players of the game | how the entry comes back |

A game created less than 5 minutes (or 1 minute) before its start skips that warning.
The app registers its device with `POST /push/token`; the texts are in `src/push/notifier.ts`.

## Layout

```
src/index.ts        boot
src/protocol.ts     HTTP bodies and Realtime events (do not edit alone)
src/routes/         HTTP
src/game/           rules.ts (pure, tested) and engine.ts (the loop)
src/agent/          questions (Gemini), voice (ElevenLabs), host lines
src/chain/          the chain adapter: transfer.ts, program.ts
src/push/           notifier.ts (who is told what), fcm.ts (Firebase sender)
src/db/             Supabase storage; memory.ts is the test double
```

If the server restarts: a scheduled game resumes its timer, a game that was live is
cancelled and every entry is refunded. Lines logged with `!!!!!!!!` mean money needs a human.
