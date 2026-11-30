#!/usr/bin/env bash
# i18n-12-langs: the key screens in every UI language on mock data (popup 360 px, side panel 520 px, sign window 460 px),
# for the layout review of long (de, fr, …) and CJK texts. Usage: scripts/preview/shots-i18n.sh <chrome-binary> [out-dir]
# LANGS="de ja" limits the languages, ONLY=<regex> the screens. zh-CN / ja / ko need a CJK font for fontconfig
# (FONTCONFIG_FILE=<conf with Noto Sans CJK>), or the shots show empty boxes.
set -euo pipefail
CH=${1:?chrome binary}; OUT=${2:-docs/screens-i18n}
cd "$(dirname "$0")/../.."
TMP=$(mktemp -d); PORT=${PORT:-9953}
PREVIEW_OUT=$TMP npx vite build -c scripts/preview/vite.config.ts >/dev/null
python3 -m http.server $PORT --bind 127.0.0.1 --directory "$TMP" >/dev/null 2>&1 & SRV=$!
trap 'kill $SRV; rm -rf "$TMP"' EXIT
sleep 1
mkdir -p "$OUT"
B=http://127.0.0.1:$PORT/scripts/preview
shot() { [[ -n "${ONLY:-}" && ! "$1" =~ $ONLY ]] && return 0; "$CH" --no-sandbox --disable-gpu --hide-scrollbars --screenshot="$OUT/$1.png" --window-size="$2" --virtual-time-budget=5000 "$3" >/dev/null 2>&1; echo "$OUT/$1.png"; }
SUB='button.btn.primary:not(%5Btype%5D)'
for L in ${LANGS:-en ru es pt-BR de fr it tr vi zh-CN ja ko}; do
  P="lang=$L"
  shot $L-01-onboarding      360,600  "$B/popup.html?$P&fresh=1#/"
  shot $L-02-main            360,600  "$B/popup.html?$P#/"
  shot $L-03-sign-window     460,760  "$B/sign.html?$P"
  shot $L-04-sign-window-full 460,1500 "$B/sign.html?$P"
  shot $L-05-sign-swap       460,2300 "$B/panel.html?$P#/sign/awr_s1"
  shot $L-06-sign-new-address 460,1500 "$B/panel.html?$P#/sign/awr_n1"
  shot $L-07-sign-bridge     460,1900 "$B/panel.html?$P#/sign/awr_b1"
  shot $L-08-send            360,600  "$B/popup.html?$P&act=click:.list-item.click|wait:200#/send"
  shot $L-09-agents          360,900  "$B/popup.html?$P#/agents"
  shot $L-10-settings        360,1400 "$B/panel.html?$P#/settings"
  shot $L-11-op-bridge       460,1250 "$B/panel.html?$P#/op/op_br_run"
  shot $L-12-panel-main      520,900  "$B/panel.html?$P#/"
  shot $L-13-resources       360,600  "$B/popup.html?$P#/resources"
  shot $L-14-swap            360,600  "$B/popup.html?$P&act=type:.pair input=10|wait:800#/swap"
  shot $L-15-wizard          460,1300 "$B/panel.html?$P&e2e=1&act=type:input=claude-bot|click:.btn.primary|click:.btn.primary#/agents/new"
  shot $L-16-accounts        360,600  "$B/popup.html?$P#/accounts"
  shot $L-17-legal-notice    360,600  "$B/popup.html?$P&legal=new#/"
done
