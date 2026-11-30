#!/usr/bin/env bash
# 0.3.29 visual pass: coin/network icons, account avatars and names on the key screens, both themes.
# Usage: scripts/preview/shots-visual3d.sh <chrome-binary> <out-dir> [repo-root]   (ONLY=<regex>, DPR=2, PORT=<n>)
set -euo pipefail
CH=${1:?chrome binary}; OUT=$(realpath -m "${2:?out dir}"); ROOT=${3:-"$(dirname "$0")/../.."}
cd "$ROOT"
TMP=$(mktemp -d); PORT=${PORT:-9967}
PREVIEW_OUT=$TMP nice -n 10 npx vite build -c scripts/preview/vite.config.ts >/dev/null
python3 -m http.server $PORT --bind 127.0.0.1 --directory "$TMP" >/dev/null 2>&1 & SRV=$!
trap 'kill $SRV; rm -rf "$TMP"' EXIT
sleep 1
mkdir -p "$OUT"
B=http://127.0.0.1:$PORT/scripts/preview
shot() { [[ -n "${ONLY:-}" && ! "$1" =~ $ONLY ]] && return 0; nice -n 10 "$CH" --force-device-scale-factor=${DPR:-1} --no-sandbox --disable-gpu --hide-scrollbars --screenshot="$OUT/$1.png" --window-size="$2" --virtual-time-budget=5000 "$3" >/dev/null 2>&1; echo "$OUT/$1.png"; }
for TH in light dark; do for L in en ru; do
  P="theme=$TH&lang=$L"; N="$TH-$L"
  shot $N-01-main           360,600  "$B/popup.html?$P#/"
  shot $N-02-accounts-7     360,1000 "$B/popup.html?$P#/accounts"
  shot $N-02b-accounts-7-panel 420,1100 "$B/panel.html?$P#/accounts"
  shot $N-03-history        360,600  "$B/popup.html?$P#/history"
  shot $N-04-sign-transfer  420,900  "$B/panel.html?$P#/sign/awr_r1"
  shot $N-05-sign-bridge    460,1100 "$B/panel.html?$P#/sign/awr_b1"
  shot $N-06-all-networks   420,1300 "$B/panel.html?$P&act=click:.switch%20input|wait:300#/"
  shot $N-07-swap-form      360,600  "$B/popup.html?$P&act=type:.pair%20input=10|wait:800#/swap"
  shot $N-08-bridge-form    520,900  "$B/panel.html?$P#/bridge"
  shot $N-09-account-add    360,900  "$B/panel.html?$P#/accounts/add"
done; done
