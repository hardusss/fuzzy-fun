# fuzzy.fun

Live quiz with a real prize pot on Solana. Players put SOL into a pot, answer ten fast
questions, and everyone still standing at the end splits the pot. The host is an AI agent
with its own wallet: it writes the questions, reads them aloud and pays the winners. The
on-chain program only lets it do one thing with the money: pay players of that game.

Built for the Dev3pack Global Hackathon, 27-29 November 2026.

## Layout

```
app/        Expo (React Native) Android app
server/     Bun service: the host agent, game loop, transaction builder
supabase/   database migrations
program/    Anchor program (created by `anchor init`, see below)
docs/       architecture notes and design references
tools/      helper scripts (mascot cutout)
```

## First run

```bash
bash setup.sh            # creates app/package.json and installs every module
cd app
cp .env.example .env
npx expo run:android     # first dev build, phone connected over USB
```

`setup.sh` installs all native modules in one go, so the dev build only has to be made once.

## Program

`program/` is not in the repo yet because `anchor init` wants to create the folder itself:

```bash
anchor init fuzzy      # from the repo root
mv fuzzy program
```

## App structure

```
app/
  assets/
    images/        icon, adaptive icon, splash, notification icon, banner
    mascot/        11 poses (webp) + index.ts
    backgrounds/   background.webp
    sounds/  fonts/
  src/
    app/           routes (expo-router): (auth), (tabs), game
    features/      auth, wallet, game, leaderboard
    components/    ui, mascot
    lib/           supabase, api client, solana helpers, time sync
    hooks/  store/  types/
    theme/         colors.ts (palette, radii, answer states)
```

Imports: `@/…` is `app/src`, `@assets/…` is `app/assets`.

## Design references

- `docs/design/screens.png` - all 14 screens on one sheet
- `docs/design/screens/` - each screen as its own file
- `docs/COPY.md` - every text on every screen; the same strings are in `app/src/lib/copy.ts`
- `docs/design/palette.png` - colors with two sample screens
- `docs/design/poses.png` - mascot poses and their names

## New mascot poses

Render the pose on the same plain dark background, then:

```bash
pip install pillow numpy scipy
python tools/cutout.py new-pose.png     # writes out/new-pose.png and .webp
```
