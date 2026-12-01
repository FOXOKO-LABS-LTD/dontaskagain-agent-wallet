# Changelog

All notable changes to the Don't Ask Again Chrome extension. Versions before the first public release were
distributed as early-access zip archives.

## 0.3.30 — 2026-12-01
- **Connect to the public Signer without an invitation.** Press «Connect» on the main screen or in «First connect the
  wallet to the Signer»: the first connection registers the wallet after a short computation in the background
  (protection against mass sign-ups), with its progress on screen. The invite field appears only when a Signer asks for
  one (or after «I have an invitation»); invitation links keep working.
- **Public Signer not available in your region:** the wallet says so in words, suggests a Signer of your own and no
  longer keeps reconnecting by itself; «Connect» tries again by hand.
- **«Add account» is fast.** The next free address is listed and ticked at once, balances fill in as they arrive; the
  chain is read in one round (about 30 requests instead of 93) and no longer waits a minute for the read budget.
  An added address shows the balances just read.
- **New account pictures:** ring patterns (DiceBear «Rings», built in — no request leaves the wallet). All accounts of
  one recovery phrase share a colour tone, picked from the phrase's first address; different phrases get different
  tones. Imported keys get a tone of their own.
- **Names of new accounts** («colour + animal», twelve languages, the colour agreeing with the animal) are picked from
  the address and repeat less; «Suggest a name» walks on to a new one on every click. Existing names are kept.
- **The wallet updates itself.** Chrome installs an extension update only while the extension is idle, and the wallet
  rarely is (its connection to the Signer, open windows), so updates waited for a browser restart. Now the wallet
  restarts itself into the new version as soon as no operation is under way and its windows are closed (at once when
  it is locked), and looks for updates every 6 hours. While an update waits, the main screen shows «Version X is
  available» with «Update now»; afterwards «The wallet was updated to X» with «What's new», and the password screen
  says why the wallet is locked.
- Legal documents 1.4 of 1 December 2026 (open registration on the public Signer; countries where it is not offered).

## 0.3.29 — 2026-11-30
- **Twelve interface languages.** Besides English and Russian: Español, Português (Brasil), Deutsch, Français,
  Italiano, Türkçe, Tiếng Việt, 简体中文, 日本語, 한국어. The language follows the browser and can be changed in
  Settings at any time, without a reload. Amounts keep «.» as the decimal mark in every language (as agents and
  explorers write them); texts sent to agents and the legal documents stay in English.
- **Coin and network logos without frames.** The official marks as they are, with no ring or outline around them; the
  Base Square is shown as its rounded square (no longer a small blue dot in a circle), and the network mark in a coin's
  corner is kept apart from the coin by a small gap of the background colour.
- **New account pictures.** Each account gets a small friendly creature in the wallet's colours, made from its address:
  the same account looks the same on every device. Existing accounts get theirs automatically.
- **Friendly names for new accounts** — «Yellow Shark», «Жёлтая акула», «Requin jaune», «黄色いサメ» — in the interface
  language at the moment the account is created (any of the twelve), matching the colour of the account's picture.
  Existing names are kept, and a language change never renames an account; «Suggest a name» in the rename field
  offers one.

## 0.3.28 — 2026-11-28
- **A refused resource payment no longer counts as spent.** When the gateway refused a signed payment before taking any
  money (for example «price expired or changed»), the wallet still added it to what the step had spent, so the fallback
  route looked above the approved ceiling: a USDT bridge from TRON failed with «4.22902 USDC in all routes > approved
  3.351066» although the Direct price was 2.315309 and nothing had been paid. Only payments that were charged (or whose
  outcome is not known yet) count now; the confirmation of a new price never lowers a ceiling already approved.
- **«Price expired or changed» is paid at the new price once, without a new window,** when the new price is within the
  ceiling you already approved («up to X USDC»); above it, the fallback route or the «confirm the new price» page
  follows, as for any price above the ceiling.

## 0.3.27 — 2026-11-28
- **Far fewer network reads.** Balances of every account in a network are read by one Multicall3 call (the native
  coin and every listed token of all accounts at once; single reads if Multicall3 does not answer). A refresh of 7
  networks is 7 reads for the whole wallet instead of about 20 per account. The numbers are read only while the popup
  or the side panel is open, at most once a minute (a network where every account holds nothing and nothing happened
  in the last 24 hours: every 5 minutes); the background reads only what operations in flight need.
- **The last known balance instead of 0.** When a network does not answer (the Signer asks to wait, a network is
  down), the wallet keeps showing the last balance it read, marked «updated N min ago». A zero is shown only when the
  network said zero.
- **One pause for the whole wallet.** When the Signer (or the proxy in front of it) says «too many requests», every
  read waits the time asked (10 s when it does not say) instead of repeating each call; at most 6 requests to the
  Signer are open at once. Error pages of a server are never shown: the wallet says «the Signer asks to wait» or «the
  network is temporarily unavailable».
- Token history from the chain is read every 5 minutes and only the new blocks; receipts and filters go in JSON-RPC
  batches; the Resources page and the swap / bridge forms ask less often (20–30 s, only while visible).
- Prices: when the Signer's prices fail for a moment, the last full prices stay and are asked again in 25 s (a short
  failure used to leave only TRX priced for 5 minutes).
- **Automatic sign-in.** After an extension reload or a browser restart the Signer session is gone: the wallet now signs
  in by itself when you unlock it (the same signed sign-in as «Connect», never a transaction). If that fails, the main
  screen says «No connection to the Signer» with a «Connect» button, and balances say «no connection» instead of
  zeros. «Disconnect» turns the automatic sign-in off until you connect again.
- **TRON swaps and the USDT bridge from TRON no longer fail on the resource price.** For a step whose energy cannot be
  simulated before signing (the swap after an approve, the bridge send), the window approves a ceiling with margin
  (2.5 × the quote, never above the agent's limit) and says «up to X USDC». If the price at payment is still higher,
  nothing is paid: the operation page asks you to confirm the new price (or refuse); a fallback route that fits its
  own ceiling is used first.
- **Several operations of one account in one EVM network at once** (a CoW approve, a transfer and a bridge on Base)
  get consecutive nonces: one nonce queue per account and network. A step refused with «nonce too low» is signed
  again with a fresh nonce and exactly the content you signed; an operation that fails on a step shows «failed» with
  the step, never stays «burning».
- The Base network mark is Base's current «Square» on a white ground, as the brand builds it for round icons (it used
  to be clipped into a plain blue dot).

## 0.3.26 — 2026-11-29
- **Swaps on Ethereum, Arbitrum, Base, Polygon, BNB Chain and Avalanche by a signed CoW Protocol order**, on an agent's
  request (`swap` with `network` `evm:*`). The window says it simply: the network; you give X; you get at least Y; the
  rate and how far it is from the Chainlink reference rate (read by the extension itself — more than 2 % worse is a
  warning, more than 5 % worse or not confirmed blocks the swap); the fees — the CoW protocol fee and the solver's gas
  (both inside the rate) and **our fee: 0**; the recipient — your own account; how long the order is valid.
- One «Sign» signs every step: an approval of **exactly** the amount for the CoW VaultRelayer when it is needed (USDT on
  Ethereum is reset to 0 first) and the order itself (EIP-712). The wallet builds the order and its appData itself —
  no hooks, nobody else's appData, the recipient is always your account — and checks every byte before it signs.
- Selling the native coin (ETH, POL, BNB, AVAX) is one transaction to the CoW EthFlow contract. If such an order
  expires unfilled, the operation page shows **«Return funds»**: the refund is a transaction you sign in its own window.
- Optimism has no CoW order book: the agent gets `SWAP_NO_ROUTE` with a hint. The «Swap» button stays the TRX ↔ USDT
  swap on TRON and now says that EVM swaps are asked of an agent.

- **USDT bridge through USDT0 (LayerZero)** between Ethereum, Arbitrum, Optimism, Polygon and TRON (TRON through the
  USDT0 Legacy Mesh: TRON ↔ Ethereum, TRON ↔ Arbitrum), on an agent's request or from «More» → «Bridge» → USDT. Only
  between your own addresses: the recipient is the same account in the other network. The window shows what you send
  and what arrives at least, the Mesh fee (0.03 %) where there is one, the LayerZero fee in the source's native coin
  (on TRON — TRX; energy and bandwidth are bought through x402, no TRX is burned), the time, **our fee: 0**, and an
  approval of exactly the amount (USDT on Ethereum: reset to 0 first). You sign once; LayerZero delivers, no second
  signature. The operation page follows the message (LayerZero Scan link) until the USDT is on your account.
- **A large warning when the delivery fee is high:** when the LayerZero fee is more than 5 % of the amount, the bridge
  window says so at its top («the delivery fee is X % of the amount»). It is a warning; you can still sign.
- TRON ↔ Optimism / Polygon is two bridges through Arbitrum; Base, BNB Chain and Avalanche have no USDT0 (the USDC
  bridge stays for Base).
- **Agents connect with `dontaskagain-mcp@0.1.8`**, the package version that knows EVM swaps and the USDT bridge.
- **Documents 1.3 (29 November 2026).** The Privacy Policy names the services the wallet now reaches itself: the CoW
  Protocol API for swaps, LayerZero Scan for bridge delivery, Chainlink price feeds through the public RPCs. The main
  screen shows the notice of the new version once.
- No new browser permissions: the CoW API and LayerZero Scan answer the extension as any website would (CORS).

## 0.3.25 — 2026-11-29
- **Agents connect with `dontaskagain-mcp@0.1.7`**, the package version that pays x402 invoices (`wallet_x402_fetch`
  and `wallet_request` with `type: "x402_pay"`). The connect commands of the wizard and the agent settings name it;
  the site archive of the same version stays the fallback for machines without npm access.
- **Documents 1.2 (29 November 2026).** The Privacy Policy says what the Signer sees when a chat-app agent pays a
  seller, and that the seller memory stays in the extension. The main screen shows the notice of the new version once.

## 0.3.24 — 2026-11-28
- **Paying a seller's HTTP 402 (x402).** An agent that gets `402 Payment Required` from a paid API can ask the wallet
  to pay it (`x402_pay`; x402 v2, scheme `exact`, USDC with EIP-3009 on Base, Arbitrum, Optimism, Polygon, Avalanche
  and Ethereum). Every payment is its own window, signed by you: to whom (the site large, the full recipient address),
  for what (the method and URL the agent called), how much (USDC and ≈ $), and for how long the signature is valid.
  The seller's texts are shown grey as «the seller says»; their icons are never loaded. The wallet builds and signs
  the authorization itself, with the token and its EIP-712 domain from its own list — a seller's 402 that names
  another token or domain is refused. The wallet never sends anything to the network: the seller collects the
  payment, and the operation page follows it on chain (paid, or not used — no money taken).
- **Warnings in the payment window:** the site asked to pay another address before; a first payment to this
  recipient; an address that looks like one of your address book; a contract recipient; payment before delivery
  («upfront»); a cloud agent; many payments in a row; TEST NETWORK. «Sign» wakes up after 1 s, after 3 s above
  10 USDC or for a new recipient.
- **Per-agent payment ceiling.** Agent settings → «x402 payment ceiling», 1 USDC by default (0.01–100). Above it the
  wallet refuses the agent at once, without a window, and tells it what to ask you. One pending payment per agent.
- **Seller memory** (which address a site asked to be paid before) is kept only in the extension, encrypted with
  your keys, and only warns. Settings → «x402 payments» → «Forget sellers».
- **x402 test networks** (Settings → «x402 payments»): agents may also ask for payments on Base Sepolia; such a
  window is marked TEST NETWORK. Off by default.

## 0.3.23 — 2026-11-28
- **BNB Chain and Avalanche C-Chain.** Balances, transfers of BNB / AVAX, USDT and USDC, gas, explorers and the
  networks' own logos. On BNB Chain USDT and USDC have 18 decimals; gas is priced by the network's gas price.
- **USDT on Optimism is now USDT0** (`0x01bF…1071`). The old bridged token is shown as «USDT (bridged)» only while it
  holds a balance, and it can still be sent.
- **Reference rate from Chainlink, read by the wallet itself.** The swap price is checked against Chainlink
  (TRX/USD and USDT/USD) read straight from two public RPCs, with a freshness check; the Signer's coins.ceo rate is
  the second opinion, and the window warns when the two disagree by more than 2 %.
- **Account page: Send, Receive, Swap and More.** TRON resources, the USDC bridge and gas from Ethereum moved to the
  «More» screen, one line each with a short explanation.
- **«Max» in Send.** A token: the whole balance. A native coin: the balance minus the gas (and the L1 data fee on
  Optimism and Base), with a note of what was kept back. TRX: the whole balance when the resources come from the
  account or are bought for USDC.
- Action buttons span the width: a lonely button takes the whole width, a pair shares it equally
  («Connect an agent» / «Connect a chat app», «Disconnect», «Sync now»).

## 0.3.22 — 2026-11-28
- **Delete my data from the Signer.** Settings → Signer → «Delete my data from the Signer» explains what goes (agents
  and chat app connections, the wallet profile, the history of requests and operations on the server, encrypted
  messages, Telegram links, the wallet document, sessions) and what stays (the phrase, keys and funds — they are
  yours). Type DELETE; the wallet signs the Signer's deletion text with its root key after checking that it names
  this Signer, this extension, this wallet and its addresses. Then the wallet disconnects, does not reconnect, removes
  its agents and shows «This Signer holds no data of the wallet». The same note appears when the Signer's operator
  deleted the wallet on request. A Signer without the feature gets the address to write to instead.
- Terms of Use, Privacy Policy and Cookie Policy **1.1** (28 November 2026): deletion on request, the copy of access
  requests in the team's Telegram chat, Cloudflare's security cookie. The main screen tells you once.

## 0.3.21 — 2026-11-27
- **Terms of Use, Privacy Policy, Cookie Policy.** The first screen asks you to tick «I accept the Terms of Use and
  have read the Privacy Policy» before «Create wallet» or «Import»; the documents open on dontaskagain.xyz (in English).
  The accepted version is kept in the extension's local storage.
- When the Terms or the Privacy Policy change, the main screen tells you once, with links; it never blocks the wallet.
  A wallet created before this version sees the notice once too.
- Settings → «About the wallet»: the three documents, the version you accepted, the extension version, the licence
  (Apache License 2.0) and the source code.

## 0.3.20 — 2026-11-27
- **Several accounts at once.** «Add account» from a phrase lists its addresses with balances and lets you tick
  several: the ones with balances or activity are ticked at once, free ones are not (the first free one is, when
  nothing was found). Each ticked address has a name field: the name your synced wallet profile already has for it,
  or «Account N» / «Ledger N». «Add N accounts» adds them all in one step; agents ticked under «Give agents access»
  get all of them. The import screen uses the same list.
- **Connect a chat app: instructions first.** The first screen shows the connector address
  (`https://signer.dontaskagain.xyz/mcp`, or your own Signer's address + `/mcp`) big, with «Copy address», where to
  paste it in Claude.ai and ChatGPT, and that the consent window opens by itself when the chat opens the sign-in
  page. The code field is a folded fallback: «The window did not open? Enter the code from the sign-in page».
- While the instructions are open they follow what happens: when the consent opens in a window of its own they say
  «Consent is open in a separate window», then show the outcome — «Chat connected: <app>» with the accounts and
  operation types, or «Denied» — so no window with a code field is left behind. An open side panel in the same
  browser window as the sign-in page shows the consent right there.
- A code typed after its sign-in was already decided now says so («This sign-in is already approved») instead of an
  error.
- «Connect agent» → «Chat app» shows the same address with «Copy address».

## 0.3.19 — 2026-11-26
- **How long the Signer keeps the profile.** Settings → «Wallet profile on the Signer» says it: the encrypted profile
  is kept for 3 months after the last sync. A Signer deletes a profile nobody read or wrote for 90 days (and the
  record of its deletion too).
- A device that was away longer than that and finds a profile another device started over (a lower version, but
  signed later than the one it saw) takes it as a new history and merges it, instead of showing a rollback warning
  forever. A lower version signed earlier is still a rollback and is never applied.
- **Telegram right after the first sign-in.** A new wallet signs in before its first end-to-end document reaches the
  Signer, so the Signer could not offer the wallet bot yet and Settings → Telegram said it was off until the next
  reconnect. The wallet now asks again as soon as its document is accepted.

## 0.3.18 — 2026-11-26
- **The mark and the mascot without the «antenna» (UI kit 1.2.0).** The back rail behind the wallet is gone; a card
  edge peeking out from behind the body says «wallet» instead. The face (`>`, eyes, mouth) stays only on large
  drawings (onboarding, empty lists, the operation page, 64 px and up); the small ones — the header mark, the mascot
  next to headings and warnings (up to 48 px), the full logo — are a clean flat wallet.
- New extension and toolbar icons: 16 px is a pixel drawing, 32 and 48 the flat mark, 128 the large mark.

## 0.3.17 — 2026-11-26
- **The wallet bot in Telegram (public Signer).** Settings → «Telegram» → «Connect Telegram»: a one-time link and a
  QR (10 minutes). After «Start» in the bot the wallet shows who wants to connect (@username and id) and a check code
  it computes itself; it must be the same as in the bot message — otherwise a red warning and no «Confirm». The
  connection works only once the wallet signs it with its encryption key, and every connected account is checked
  against that key each time it is listed: one that does not match is shown in red with «Unlink». Up to several
  accounts; «Unlink» one by one or all.
- The bot tells you about an agent request without any details (agent, time, the short request number `#AbC12x`,
  the wallet mark `·ABCD`) and has two buttons: «Reject» and «Pause all agents». Signing and lifting the pause happen
  only in the wallet. The Telegram screen lists how the bot names your agents (`agent-xxxx` or the chat app) next to
  their names in the wallet.
- **«Reject» in Telegram and «Sign» in the wallet cannot both happen:** before a signature leaves the wallet it takes
  the request; one already rejected in Telegram is not signed — the window says «The request was already rejected in
  Telegram». A request rejected in Telegram leaves the queue, the agent gets the rejection signed by the wallet, and
  History and the operation page say «Rejected in Telegram». A rejection made while the wallet was closed is applied
  when it opens; nothing the server says can make a request signed.
- A pause set from Telegram pauses the wallet as a pause from the wallet does; the main screen and Agents say
  «Paused from Telegram»; «Resume» as usual.
- The sign window and the operation page show the short request number the bot uses.

## 0.3.16 — 2026-11-26
- **The addresses of an imported phrase.** After a phrase is imported (first start or «Add account» → «Import»), the
  wallet walks its addresses — the standard path (`m/44'/195'/0'/0/i`, `m/44'/60'/0'/0/i`, as MetaMask, Trust and
  TronLink) and Ledger Live's (`m/44'/195'/i'/0/0`, `m/44'/60'/i'/0/0`) — until 20 unused addresses in a row (5 for
  Ledger Live), and lists the used ones: TRX and USDT on TRON, the native coin, USDT and USDC in every EVM network, the
  transaction count, whether the TRON account is activated. Tick the ones to keep; each gets a name. The reads go
  where every read goes (the Signer, or your own node and RPCs) and the page says who sees which addresses were
  checked. Without a connection the first addresses are listed by number; «Phrases» → the search icon checks later.
- **«Add account» shows the addresses with their balances:** the next free ones and the used ones not in the wallet
  yet (for example created in another wallet with the same phrase), Ledger Live ones marked.
- **Encrypted wallet profile on the Signer.** Account names, the chosen addresses and their paths, the address book,
  language and theme are kept on the Signer encrypted with a key derived from the phrase (one profile per phrase).
  On a new device the phrase is enough: the accounts come back with their names. Two devices merge per account and
  per book entry (the newer change wins). The Signer cannot read the profile, cannot replace it (every version is
  signed by the phrase's key) and cannot roll it back unnoticed (the wallet remembers the last version). Settings →
  «Wallet profile on the Signer»: on / off, sync now, delete from the Signer. Before the wallet is registered on a
  Signer everything stays local.

## 0.3.15 — 2026-11-26
- **No agent without a Signer.** While the wallet has no connection to a Signer, «Connect agent» does not start: the
  wizard and the Agents tab show «First connect the wallet to the Signer» — why (agents reach the wallet only through
  the Signer), the three steps of the invitation (request access on the website → the invitation link → Settings →
  Signer → paste it → «Sign in with a signature»), a button to Settings; the main screen says agents are unavailable
  too. A new wallet created or imported in this build starts on the public Signer.
- The Signer's refusals of an agent command are explained with an action: an account the Signer does not know yet
  (the wallet has not signed in, or its document has not arrived — the wallet re-sends the document and retries once),
  the remote MCP being off, no connection.
- The wizard lists «Chat app: Claude.ai, ChatGPT» as a way (it starts in the chat with the connector address
  `<Signer>/mcp`, then «Connect a chat app» with the code here); «Remote MCP with the agent's token» is offered only
  where the Signer announces it (the public Signer does not), the same for «Remote MCP» in «Agent key».
- «Pause all agents» is off while there are no agents.
- **Clearer first steps.** Settings → Signer says what the Signer is (it passes requests and sends what you signed;
  it has no keys), shows the invite field on the public Signer before the first sign-in (it used to appear only after
  a refusal) and, while the wallet still points at the default local address, tells you to choose «Public Signer» and
  paste the invitation link.
- **The «Connect agent» wizard.** The ways are named by where the agent lives: «Agent on a computer: the
  dontaskagain-mcp package» (Claude Code, Codex, Cursor and other MCP clients) and «Remote MCP with the agent's token»
  (only for clients that can neither run npx nor sign in with OAuth). Claude.ai and ChatGPT are sent to «Connect a chat
  app». The npx way no longer shows a separate «copy the token» card (the token is in the connection file); the last
  step is «Run at the agent», the archive path is behind «No npm access?», and the fingerprint step says where the
  fingerprint appears. The accounts step says the agent gets every operation type and where to narrow them.
- The Agents tab says which button is for what (a local agent or a chat app); the fingerprint check in «Agent
  settings» shows the full `whoami` command with the connection file.
- «More» links to the matching section of the user guide (https://dontaskagain.xyz/guide/, in the UI language) in
  Settings, the wizard, the Agents tab, the chat app code screen and the main screen without a Signer.
- The wizard runs `dontaskagain-mcp@0.1.5` from npm.
- Settings → Telegram: on the public Signer the bot's message has no details and no buttons — the hint says to open the
  wallet to see, sign or reject (it promised a «Reject» button).

## 0.3.14 — 2026-11-26
- **A fixed extension id.** The manifest carries the extension's public key (`key`), so the zip, a build from source
  and the future Chrome Web Store item all have the same id: `lfjhjcdnafhiageojbcodejdhlohelea`. The Signer's sign-in
  page for chat apps opens the consent window of exactly this extension.
- Upgrading from 0.3.13 or older: Chrome treats 0.3.14 as a new extension with its own empty storage. Before removing
  the old one, make sure you have every recovery phrase (and imported key) written down; import them in 0.3.14, connect
  to the Signer again and reconnect your agents.

## 0.3.13 — 2026-11-26
- **Connect a chat app.** Claude, ChatGPT or any MCP client with a remote server can connect to the wallet with an
  OAuth sign-in on the Signer. The sign-in page shows a one-time code; the extension opens its consent window by itself
  when the page is a page of your own Signer (or you type the code in Agents → «Connect a chat app»). The window reads
  who asks from the Signer: the app's name (marked «not verified»), the exact address the sign-in returns to (a warning
  for addresses on this computer), the access asked for. You pick the accounts and the operation types and name the
  agent; «Allow» and «Deny» are signed by your wallet.
- **Cloud agents.** The agent of a chat app cannot keep a key: the Signer holds its key and sees its requests. Such an
  agent is marked «cloud» everywhere it appears — the agents list, its settings, the sign window, the operation page
  and history. It has no token or commands; revoking it ends the chat app's access. Every transaction is still signed
  by you in the window that shows it.

## 0.3.12 — 2026-11-25
- **History of an account in E2E.** Your own operations (transfers, swaps, bridges, refuels, resources) come from the
  wallet's encrypted local history with their steps and transactions — kept up to 90 days (at most 300 finished
  operations, 1 MB) and back after a browser restart at unlock. Token transfers of the EVM address that did not go
  through this wallet (incoming payments, transfers made elsewhere) are read from the networks: ERC-20 `Transfer` logs
  of your own address over about a day, each with its own page and explorer link. A TRON node keeps no history by
  address, so incoming TRON transfers are not read; the History tab links to the explorer pages of the account.
- **The operation page after signing.** The sign window, the popup and the side panel open the operation's page with
  its steps (resources, approve, swap, burn / mint, sending, confirmation), transactions and explorer links; the
  steps update live. A finished operation is a notification that opens its page.
- Statuses follow the chain: a request stuck at «sent» (a bridge at «minting») closes as confirmed when its
  transaction is in a block; a «not seen in time» failure of a transaction that succeeded is corrected; a confirmation
  read that fails never turns a request into a failure.
- Direct EVM reads ask the next RPC of the network when one fails or refuses (official keyless public RPCs as
  fallbacks).
- Swap: the reference rate reads «1 TRX ≈ X USDT (reference, source …)».
- Texts for agents are English, whatever the language of the wallet.

## 0.3.11 — 2026-11-25
- `dontaskagain-mcp` is on npm: the wizard runs `npx -y dontaskagain-mcp@0.1.4` for Claude Code, Codex and JSON.
  The path or URL field still overrides it (for example the same version's archive from the website).

## 0.3.10 — 2026-11-25
- Agents connect only with a key of their own: `dontaskagain-mcp` through npx (recommended) or the Signer's remote
  MCP endpoint, for Claude Code, Codex or any MCP client (JSON). Both need end-to-end encryption with the Signer;
  the wizard says so when it is off. An agent left without a key by an older version is asked to get one on its page.
- The wizard runs `dontaskagain-mcp` 0.1.4.
- Source comments no longer point to documents that are not in this repository.

## 0.3.9 — 2026-11-25
- **No built-in TRON node.** Network reads go through the Signer by default. Direct reads (past the Signer) need a
  TRON node of your own: https, plain http only to localhost or a private network. Settings of older versions that
  pointed at the former built-in node are reset to «Read everything through the Signer»; a node you set yourself is
  kept. The debug option «read TRON directly» also uses only your own node.

## 0.3.8 — 2026-11-25
- Agent connect wizard: ready-made setup for Claude Code, OpenAI Codex (command and `~/.codex/config.toml`) or any
  MCP client (JSON). Until `dontaskagain-mcp` is on npm the wizard runs the package archive from the website.

## 0.3.7 — 2026-11-24
- UI polish: toolbar icons, select chevrons, settings gear, narrow side-panel fixes.

## 0.3.6 — 2026-11-24
- New UI kit: design tokens, dark theme (system / light / dark), Manrope and JetBrains Mono fonts, icons, mascot,
  logo, full-address component.

## 0.3.5 — 2026-11-23
- **No auto-sign.** The wallet never signs on the human's behalf: every transaction waits for the human's signature
  in a window that shows it. Auto-sign settings of older versions are dropped from the vault.

## 0.3.4 — 2026-11-23
- Public Signer `https://signer.dontaskagain.xyz` with invite-only registration (invite code or link in Settings).

## 0.3.3 — 2026-11-20
- Security hardening after an external audit: one queue for all vault changes, one signed transaction per request,
  no plaintext path around end-to-end encryption, bounded storage and bounded trust in the Signer, the E2E executor
  survives a worker or browser restart.
- Proof of work at wallet registration on a Signer.
- Wizard support for `dontaskagain-mcp` 0.1.1 (npx).

## 0.3.2 — 2026-11-20
- Security hardening: the extension verifies everything the Signer sends, signs exactly the build the human saw,
  money ceilings of its own, https-only endpoints (http only to localhost / private networks), auto-lock fixes.

## 0.3.0 – 0.3.1 — 2026-11-19
- End-to-end encryption with the public Signer: the Signer is a mailbox and cannot read or forge requests.
  Wallet key fingerprint, key rotation, pairing of agent keys.
- x402 payments for TRON resources in E2E mode; direct reads from a TRON node and EVM RPC, each overridable.

## 0.2.0 – 0.2.6 — 2026-11-19
- EVM networks (Ethereum, Base, Arbitrum, Optimism, Polygon): balances and transfers; USDC bridge on Circle CCTP v2
  (approve and burn in one signature, mint by the wallet or by Circle Forwarding); gas refuel from Ethereum to L2s
  through the canonical bridges.
- Interface in English and Russian.
- Agents managed in the wallet: name, accounts, allowed operation types, token re-issue, revoke.
- Operation pages: status, timeline of steps, transactions with explorer links.
- Own accounts as trusted recipients; address book with search.
- Coin prices and logos; activation of new TRX recipients; refund display.

## 0.1.7 – 0.1.9 — 2026-11-18
- Several recovery phrases with names, accounts screen, import with a name; auto-lock.
- Swap TRX ↔ USDT through the sun.io router with automatic TRON resources (energy / bandwidth via x402).

## Earlier
- 0.1.0 – 0.1.6: TRON accounts from a recovery phrase or a private key, encrypted vault, sign window for agent
  requests relayed by a Signer, address book and look-alike address warnings, pause of all agents, side panel,
  TRON resources (energy / bandwidth) bought automatically for transfers.
