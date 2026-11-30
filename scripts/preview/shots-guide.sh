#!/usr/bin/env bash
# 0.3.15: screenshots for the user guide on the site (mock data only, public Signer flows), both themes and languages.
# Run it from the PUBLIC tree (node scripts/public-tree.mjs <dir>; ln -s <repo>/node_modules <dir>/node_modules), so
# no internal option reaches a picture. Usage: scripts/preview/shots-guide.sh <chrome-binary> [out-dir]
# (ONLY=<regex> limits the set, DPR=2 for sharper pictures, PORT=<n> if 9952 is taken)
set -euo pipefail
CH=${1:?chrome binary}; OUT=${2:-docs/screens-guide}
cd "$(dirname "$0")/../.."
TMP=$(mktemp -d); PORT=${PORT:-9952}
PREVIEW_OUT=$TMP npx vite build -c scripts/preview/vite.config.ts >/dev/null
python3 -m http.server $PORT --bind 127.0.0.1 --directory "$TMP" >/dev/null 2>&1 & SRV=$!
trap 'kill $SRV; rm -rf "$TMP"' EXIT
sleep 1
mkdir -p "$OUT"
B=http://127.0.0.1:$PORT/scripts/preview
shot() { [[ -n "${ONLY:-}" && ! "$1" =~ $ONLY ]] && return 0; "$CH" --force-device-scale-factor=${DPR:-1} --no-sandbox --disable-gpu --hide-scrollbars --screenshot="$OUT/$1.png" --window-size="$2" --virtual-time-budget=6000 "$3" >/dev/null 2>&1; echo "$OUT/$1.png"; }
WIZ='type:input=claude-bot|click:.btn.primary|click:.btn.primary'
for TH in light dark; do for L in ${LANGS:-ru en}; do  # LANGS="de ja …": any of the 12 UI languages
  P="theme=$TH&lang=$L"; N="$TH-$L"; PUB="$P&e2e=public&migrated=1"
  # 0.3.25: the first-run consent box is ticked first (Create wallet / Import stay disabled until it is)
  OK='click:.onb-start%20input|wait:200'
  shot $N-01-onboarding     360,600  "$B/popup.html?$P&fresh=1&act=$OK#/"
  shot $N-02-new-phrase     420,1000 "$B/panel.html?$P&fresh=1&act=$OK|click:.onb-start%20.btn.primary|wait:300#/"
  shot $N-03-import         420,800  "$B/panel.html?$P&fresh=1&act=$OK|click:.onb-start%20.btn@1|wait:300#/"
  shot $N-04-signer-invite  420,1000 "$B/panel.html?$PUB&invite=1#/settings"
  shot $N-05-signer-ok      420,800  "$B/panel.html?$PUB#/settings"
  shot $N-06-main           420,900  "$B/panel.html?$PUB#/"
  shot $N-07-agents         420,1100 "$B/panel.html?$PUB#/agents"
  shot $N-08-wizard-name    420,600  "$B/panel.html?$PUB&act=type:input=claude-bot#/agents/new"
  shot $N-09-wizard-accounts 420,800 "$B/panel.html?$PUB&act=type:input=claude-bot|click:.btn.primary#/agents/new"
  shot $N-10-wizard-way     420,900  "$B/panel.html?$PUB&act=$WIZ|wait:200#/agents/new"
  shot $N-10b-wizard-chat   420,1400 "$B/panel.html?$PUB&act=$WIZ|click:input%5Bname%3Dway%5D@1|wait:200#/agents/new"
  # 0.3.15: no Signer yet (a new wallet before its first sign-in): the wizard, the Agents tab and the main screen
  shot $N-25-no-signer-wizard 420,800 "$B/panel.html?$PUB&invite=1#/agents/new"
  shot $N-26-no-signer-agents 420,1000 "$B/panel.html?$PUB&invite=1&noagents=1&act=scroll:.pausebar|wait:200#/agents"
  shot $N-27-no-signer-home 420,520  "$B/panel.html?$PUB&invite=1#/"
  for CL in claude codex json; do
    shot $N-11-run-$CL      420,2400 "$B/panel.html?$PUB&client=$CL&act=$WIZ|click:.btn.primary|wait:400#/agents/new"
  done
  shot $N-12-fingerprint    420,800  "$B/panel.html?$PUB&pair=1&act=scroll:.plate.ok|wait:200#/agent/ag_7f3k"
  # 0.3.20: «Connect a chat app» opens with the instructions; the consent in its own window; the outcome
  shot $N-13-oauth-guide    420,900  "$B/panel.html?$P&cloud=1#/oauth"
  shot $N-13b-oauth-elsewhere 420,400 "$B/panel.html?$P&cloud=1&flow=window&act=wait:1500#/oauth"
  shot $N-14b-oauth-done    420,600  "$B/panel.html?$P&cloud=1&flow=done&act=wait:1500#/oauth"
  shot $N-14-oauth-consent  420,1500 "$B/panel.html?$P&cloud=1#/oauth/ABCD-EFGH"
  shot $N-15-cloud-agents   420,1500 "$B/panel.html?$P&cloud=1&migrated=1#/agents"
  shot $N-16-sign-top       460,760  "$B/sign.html?$P&e2e=public"
  shot $N-17-sign-full      460,1500 "$B/sign.html?$P&e2e=public"
  shot $N-18-cloud-sign     420,1500 "$B/panel.html?$P&cloud=1#/sign/awr_c1"
  shot $N-19-op-progress    420,1000 "$B/panel.html?$PUB#/op/op_e2e_run"
  shot $N-20-op-done        420,1000 "$B/panel.html?$PUB#/op/op_e2e_done"
  shot $N-21-history        420,1000 "$B/panel.html?$PUB#/history"
  shot $N-22-paused         420,700  "$B/panel.html?$PUB&paused=1#/agents"
  shot $N-23-revoke         420,900  "$B/panel.html?$PUB&act=scroll:.ghost-danger|wait:200#/agent/ag_2bq1"
  # 0.3.25: x402 — the window «Payment to a seller» (top and whole) and the agent's payment ceiling
  shot $N-28-x402-top       460,760  "$B/sign.html?$PUB&x402=1"
  shot $N-29-x402-full      460,1700 "$B/sign.html?$PUB&x402=1"
  shot $N-30-x402-cap       420,236  "$B/panel.html?$PUB&act=scroll:.card%3Ahas(input%5Binputmode%3Ddecimal%5D)|wait:200#/agent/ag_7f3k"
  # 0.3.26: the agent's CoW swap on Arbitrum, the USDT bridge windows (TRON → Ethereum, Arbitrum → Optimism, the delivery
  # fee warning of a small Ethereum → TRON bridge) and the USDT bridge form
  shot $N-31-cow-top        460,760  "$B/sign.html?$PUB&cow=1"
  shot $N-32-cow-full       460,1900 "$B/sign.html?$PUB&cow=1"
  shot $N-33-usdt0-top      460,760  "$B/sign.html?$PUB&usdt0=tron"
  shot $N-34-usdt0-full     460,2300 "$B/sign.html?$PUB&usdt0=tron"
  shot $N-35-usdt0-oft      460,1500 "$B/sign.html?$PUB&usdt0=oft"
  shot $N-36-usdt0-fee      460,1180 "$B/sign.html?$PUB&usdt0=fee"
  shot $N-37-usdt0-form     420,820  "$B/panel.html?$PUB&act=click:.field%20.btn.sm@1|wait:200|type:input%5Binputmode%3Ddecimal%5D=100|wait:900#/bridge"
  shot $N-24-revoked        420,1000 "$B/panel.html?$PUB&act=click:.ghost-danger|wait:400#/agent/ag_2bq1"
done; done
