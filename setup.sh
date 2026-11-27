#!/usr/bin/env bash
# One-time setup of the Expo app. Run from the repo root:  bash setup.sh
# Needs Node 20+ and network access. Safe to run again.
set -euo pipefail
cd "$(dirname "$0")/app"

if [ ! -f package.json ]; then
  echo "==> Creating package.json from the current Expo template"
  TMP="$(mktemp -d)"
  if npx --yes create-expo-app@latest "$TMP/t" --template blank-typescript --no-install; then
    cp "$TMP/t/package.json" package.json
  else
    echo "    create-expo-app failed, building package.json by hand"
    npm init -y >/dev/null
    npm install expo
    npx expo install react react-native typescript @types/react
  fi
  rm -rf "$TMP"
fi

npm pkg set name="fuzzy-fun" main="expo-router/entry" scripts.android="expo run:android" scripts.start="expo start --dev-client"

echo "==> Installing base dependencies"
npm install

echo "==> Native modules (all of them now, so the dev build is made once)"
npx expo install \
  expo-dev-client expo-router expo-status-bar expo-linking expo-constants expo-system-ui react-dom \
  expo-audio expo-video expo-screen-capture expo-keep-awake expo-haptics \
  expo-image expo-linear-gradient expo-blur expo-font expo-splash-screen \
  expo-notifications expo-secure-store expo-clipboard expo-web-browser \
  expo-auth-session expo-crypto expo-build-properties \
  react-native-reanimated react-native-worklets react-native-gesture-handler \
  react-native-screens react-native-safe-area-context react-native-svg \
  @react-native-async-storage/async-storage react-native-get-random-values

echo "==> Solana, Supabase and app libraries"
install_js() { npm install "$@" || npm install --legacy-peer-deps "$@"; }
install_js \
  @solana/web3.js@1 bs58 buffer \
  @solana-mobile/mobile-wallet-adapter-protocol \
  @solana-mobile/mobile-wallet-adapter-protocol-web3js \
  @supabase/supabase-js zustand react-native-url-polyfill \
  @expo-google-fonts/poppins @expo-google-fonts/inter

echo "==> Checking versions against the installed Expo SDK"
npx expo install --check || true

cat <<'DONE'

Done. Next:
  cd app
  cp .env.example .env        # fill in when Supabase is ready
  npx expo run:android        # first dev build, phone connected over USB
DONE
