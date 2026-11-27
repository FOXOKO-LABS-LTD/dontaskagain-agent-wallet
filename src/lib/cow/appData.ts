// appData of a CoW order: the wallet builds the JSON itself from a fixed template, byte for byte the same in the
// extension, the Signer and the agent package; the order signs keccak256 of exactly this string (no canonicalization
// by the order book). Never taken from a quote, an agent or a server: no hooks, no flashloan, no replacedOrder, no
// partnerFee of anyone else. Our integrator fee is built in but 0 — then partnerFee is absent (CoW's minimum is 1 bp).
import { keccak_256 } from '@noble/hashes/sha3.js';
import { getAddress, type Hex } from 'viem';
import { bytesToHex, utf8 } from '../bytes';
import cfg from '../../config/swap_evm.json';

export interface AppDataOpts { slippage_bps: number; fee_bps?: number; fee_recipient?: string | null; app_code?: string; version?: string }

/**
 * {"appCode":"<code>","metadata":{"quote":{"slippageBips":N}},"version":"<v>"} — and, only with a fee > 0,
 * {"appCode":…,"metadata":{"partnerFee":{"recipient":"0x…","volumeBps":F},"quote":{…}},"version":…}
 * (keys in alphabetical order, as the CoW SDK writes them).
 */
export function appDataJson(o: AppDataOpts): string {
  const code = o.app_code ?? cfg.cow.app_code, ver = o.version ?? cfg.cow.app_data_version;
  if (!/^[A-Za-z0-9 ._-]{1,50}$/.test(code) || !/^\d+\.\d+\.\d+$/.test(ver)) throw new Error('INTENT_MISMATCH: app data template');
  if (!Number.isInteger(o.slippage_bps) || o.slippage_bps < 0 || o.slippage_bps > 10_000) throw new Error('INTENT_MISMATCH: slippage');
  const fee = o.fee_bps ?? 0;
  let partner = '';
  if (fee > 0) {
    if (!Number.isInteger(fee) || fee > 100 || !o.fee_recipient) throw new Error('INTENT_MISMATCH: partner fee');
    partner = `"partnerFee":{"recipient":"${getAddress(o.fee_recipient)}","volumeBps":${fee}},`;
  }
  return `{"appCode":${JSON.stringify(code)},"metadata":{${partner}"quote":{"slippageBips":${o.slippage_bps}}},"version":"${ver}"}`;
}

export const appDataHash = (json: string): Hex => `0x${bytesToHex(keccak_256(utf8(json)))}`;

/** The wallet's own appData for a swap with these settings (fee from the built-in config). */
export function ourAppData(slippage_bps: number): { json: string; hash: Hex } {
  const json = appDataJson({ slippage_bps, fee_bps: cfg.fee.integrator_bps, fee_recipient: cfg.fee.recipient });
  return { json, hash: appDataHash(json) };
}

/** A string that claims to be our appData must be exactly ours (and hash to the signed value). */
export function checkAppData(json: string, hash: string, slippage_bps: number): void {
  const mine = ourAppData(slippage_bps);
  if (json !== mine.json) throw new Error('INTENT_MISMATCH: appData is not the wallet\'s template');
  if (String(hash).toLowerCase() !== mine.hash.toLowerCase()) throw new Error('INTENT_MISMATCH: appData hash');
}
