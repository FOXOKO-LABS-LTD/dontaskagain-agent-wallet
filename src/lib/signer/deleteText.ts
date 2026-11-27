// 0.3.22: «Delete my data on the Signer». The root keys sign the Signer's text only after checking
// that it is exactly the agreed template for OUR host, OUR extension id, OUR wallet id, OUR root addresses and a sane
// time window — the same rules as the sign-in text (auth.ts), another first line, so neither can stand for the other.
import { getAddress } from 'viem';
import type { Challenge } from './auth';

/** The word the human types before the data goes (the Signer checks it too). */
export const DELETE_CONFIRM_WORD = 'DELETE';

export function expectedDeleteText(p: { host: string; extensionId: string; walletId: string; tron: string; evm: string; nonce: string; issuedAt: string; expiresAt: string }): string {
  return [
    'Agent Wallet: delete my data on this Signer',
    'This is not a transaction and costs nothing. It cannot be undone.',
    `Service: ${p.host}`,
    `Extension: chrome-extension://${p.extensionId}`,
    `Wallet: ${p.walletId}`,
    `TRON: ${p.tron}`,
    `EVM: ${getAddress(p.evm)}`,
    `Nonce: ${p.nonce}`,
    `Issued At: ${p.issuedAt}`,
    `Expiration Time: ${p.expiresAt}`,
  ].join('\n');
}

const RX = /^Agent Wallet: delete my data on this Signer\nThis is not a transaction and costs nothing\. It cannot be undone\.\nService: ([^\n]+)\nExtension: chrome-extension:\/\/([a-p]{32}|[a-z0-9_-]{1,64})\nWallet: (wal_[A-Za-z0-9_-]{1,64})\nTRON: (T[1-9A-HJ-NP-Za-km-z]{33})\nEVM: (0x[0-9a-fA-F]{40})\nNonce: ([A-Za-z0-9_-]{22})\nIssued At: (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z)\nExpiration Time: (\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d+)?Z)$/;

/** Throws with the reason when the deletion text must not be signed. */
export function checkDeleteChallenge(ch: Challenge, want: { host: string; extensionId: string; walletId: string; tron: string; evm: string }, now = Date.now(), skewMs = 5 * 60_000): void {
  const m = RX.exec(ch.message);
  if (!m) throw new Error('delete: unexpected text');
  const [, host, ext, wid, tron, evm, nonce, iat, exp] = m;
  if (host !== want.host) throw new Error(`delete: service ${host} ≠ ${want.host}`);
  if (ext !== want.extensionId) throw new Error('delete: extension id differs');
  if (wid !== want.walletId) throw new Error('delete: wallet id differs');
  if (tron !== want.tron) throw new Error('delete: TRON address differs');
  if (evm !== getAddress(want.evm)) throw new Error('delete: EVM address differs (or not EIP-55)');
  if (nonce !== ch.nonce) throw new Error('delete: nonce differs');
  const t0 = Date.parse(iat), t1 = Date.parse(exp);
  if (!(t1 > t0) || t1 - t0 > 10 * 60_000) throw new Error('delete: bad validity window');
  if (t0 > now + skewMs || t1 < now - skewMs) throw new Error('delete: expired or from the future');
}
