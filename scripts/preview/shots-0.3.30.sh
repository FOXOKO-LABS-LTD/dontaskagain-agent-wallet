#!/usr/bin/env bash
# 0.3.30: account avatars (DiceBear Rings, one tone per phrase) and names — three phrases of three accounts each — and
# the connection to the public Signer without an invitation (and closed for the region), both themes, en + ru, on mock data.
# Usage: scripts/preview/shots-0.3.30.sh <chrome-binary> <out-dir>   (ONLY=<regex>, DPR=2, PORT=<n>)
set -euo pipefail
CH=${1:?chrome binary}; OUT=$(realpath -m "${2:?out dir}"); ROOT="$(dirname "$0")/../.."
cd "$ROOT"
TMP=$(mktemp -d); PORT=${PORT:-9969}
PREVIEW_OUT=$TMP nice -n 10 npx vite build -c scripts/preview/vite.config.ts >/dev/null
python3 -m http.server $PORT --bind 127.0.0.1 --directory "$TMP" >/dev/null 2>&1 & SRV=$!
trap 'kill $SRV; rm -rf "$TMP"' EXIT
sleep 1
mkdir -p "$OUT"
B=http://127.0.0.1:$PORT/scripts/preview
shot() { [[ -n "${ONLY:-}" && ! "$1" =~ $ONLY ]] && return 0; nice -n 10 "$CH" --force-device-scale-factor=${DPR:-1} --no-sandbox --disable-gpu --hide-scrollbars --screenshot="$OUT/$1.png" --window-size="$2" --virtual-time-budget=5000 "$3" >/dev/null 2>&1; echo "$OUT/$1.png"; }
for TH in light dark; do for L in en ru; do
  P="theme=$TH&lang=$L"; N="$L-$TH"
  shot $N-01-accounts-3x3        420,1000 "$B/panel.html?$P&wallet=3x3#/accounts"
  shot $N-02-header              360,300  "$B/popup.html?$P&wallet=3x3#/"
  shot $N-03-account-add         420,1000 "$B/panel.html?$P&wallet=3x3#/accounts/add"
  shot $N-04-signer-public       420,900  "$B/panel.html?$P&signer=public-new#/settings"
  shot $N-05-signer-connecting   420,900  "$B/panel.html?$P&signer=public-pow#/settings"
  shot $N-06-signer-needed       420,700  "$B/panel.html?$P&signer=public-new#/agents/new"
  shot $N-07-signer-invite       420,900  "$B/panel.html?$P&signer=public-invite#/settings"
  shot $N-08-main-new-wallet     360,600  "$B/popup.html?$P&signer=public-new#/"
  shot $N-09-region-blocked      420,700  "$B/panel.html?$P&signer=region#/agents/new"
done; done
