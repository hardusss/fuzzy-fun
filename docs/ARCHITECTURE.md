# Architecture

## Parts

| Part | Tech | Job |
| --- | --- | --- |
| `program/` | Anchor (Rust) | Holds the pot. Nothing else. |
| `server/` | Bun | The host agent: keeps the agent key, runs the game, makes questions and voice, builds transactions. |
| Supabase | Postgres, Realtime, Storage, Auth | Game state, live events, audio files, sign-in with X. |
| `app/` | Expo dev build, Android | What the player sees. |

## Three rules

1. **The app never talks to the program directly.** The server builds the `join`, `leave`
   and `refund` transactions. The app signs them with Mobile Wallet Adapter and sends them.
2. **Everything that changes a game goes through the server.** The app posts answers to the
   server and only listens to Realtime. The correct answer never leaves the server before
   the reveal.
3. **The server owns the clock.** Every question carries a `deadline` in server time. The app
   measures its offset once.

## Program

Accounts:

- `Game` - host (agent pubkey), entry fee, start time, player count, status, treasury.
- `Vault` - PDA with no data, holds the SOL of one game.
- `Player` - PDA from game + player. Its existence proves the entry was paid.

Instructions:

- `create_game(entry_fee, start_time)` - signed by the agent.
- `join()` - player; game not started; pays the entry into the vault.
- `leave()` - player; game not started; returns the entry, closes `Player`.
- `settle(winners)` - agent only; started, not settled, every winner has a `Player`, no
  duplicates. 10% to the treasury, the rest split equally, remainder to the treasury.
- `refund()` - any player; 24 h after start and still not settled.

## Player flow

1. Welcome screen, sign in with X (Supabase Auth, provider `x`) or play as guest.
2. Home: pot, start time, Join.
3. Join opens the connect-wallet sheet. The server builds `join` with a memo holding the
   user id, so one signature both pays the entry and links the wallet to the account.
4. Live game, then the result screen.

## Game flow

1. Agent calls `create_game`, writes the `games` row, generates and checks questions, makes
   the audio, uploads it to Storage.
2. At start the server broadcasts `question`, accepts answers until the deadline, then
   broadcasts `reveal`.
3. After the last question the agent calls `settle` and broadcasts `finished` with the
   transaction signature.

## Data

Tables: `profiles`, `games`, `players`, `questions`, `answers`, `results`.
View: `leaderboard` (wins and SOL won, weekly and all time), readable by the app.
Everything else is written by the server only (RLS on, no anonymous access).

Realtime channel `game:<id>`, events: `lobby`, `question`, `reveal`, `finished`.

## Server endpoints

- `POST /tx/join`, `/tx/leave`, `/tx/refund` - return a transaction to sign.
- `POST /answer` - one answer per question, rejected after the deadline.
- `GET /games/current` - the next or running game.
- `GET /time` - server time for the clock offset.
