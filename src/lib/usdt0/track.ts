// Delivery of a USDT0 bridge: the guid of the LayerZero message from OFTSent in the source receipt, the status of the
// message from LayerZero Scan (public, no key), and the credit itself checked on chain: the destination transaction
// Scan names must hold OFTReceived(guid, to = the account) of the route's destination contract. Scan alone never
// closes a bridge.
import type { Hex } from 'viem';
import { chainIdOf } from '../evm/networks';
import { getJSON } from '../net';
import { addr20, oftReceivedOf, oftSentOf, type OftReceived, type OftSent, type RawLog } from './abi';
import { SCAN_API, USDT0_LIMITS, type Route } from './config';
import type { Usdt0Readers } from './quote';

export type Usdt0State = 'approving' | 'sending' | 'inflight' | 'delivered' | 'stuck' | 'failed';

/** LayerZero Scan status.name → our state. */
export function stateOfLz(name: string | undefined): { state: Usdt0State; final: boolean } {
  switch (String(name ?? '').toUpperCase()) {
    case 'DELIVERED': return { state: 'delivered', final: true };
    case 'PAYLOAD_STORED': case 'FAILED': case 'BLOCKED': return { state: 'stuck', final: false };
    case 'APPLICATION_BURNED': case 'APPLICATION_SKIPPED': return { state: 'failed', final: true };
    default: return { state: 'inflight', final: false }; // INFLIGHT, CONFIRMING, unknown, not indexed yet
  }
}

/** After `since` without delivery: stuck at 30 min, failed (BRIDGE_NOT_DELIVERED) at 24 h. */
export function ageState(sentAtMs: number, now = Date.now()): 'ok' | 'stuck' | 'expired' {
  const s = (now - sentAtMs) / 1000;
  if (s >= USDT0_LIMITS.fail_after_sec) return 'expired';
  if (s >= USDT0_LIMITS.stuck_after_sec) return 'stuck';
  return 'ok';
}

const logsOfTron = (info: any): RawLog[] => (info?.log ?? []).map((l: any) => ({ address: String(l.address ?? ''), topics: (l.topics ?? []).map(String), data: String(l.data ?? '') }));

/** OFTSent of the source transaction (null: not mined yet / not a bridge of this route). */
export async function sentOf(r: Usdt0Readers, route: Route, txid: string): Promise<OftSent | null> {
  if (route.from === 'tron') {
    const info = await r.tron!.call('gettransactioninfobyid', { value: txid.replace(/^0x/, '') });
    if (!info?.id || info?.receipt?.result !== 'SUCCESS') return null;
    return oftSentOf(logsOfTron(info), route.srcContract);
  }
  const rc = await r.evm!.rpc<any>(chainIdOf(route.from), 'eth_getTransactionReceipt', [txid]);
  if (!rc || rc.status !== '0x1') return null;
  return oftSentOf(rc.logs ?? [], route.srcContract);
}

export interface ScanMessage { status: string; message?: string; guid?: string; src_tx?: string; dst_tx?: string; updated?: string }

/** GET /messages/guid/{guid} → the first message (null: not indexed yet). */
let scanGet: (url: string) => Promise<any> = (u) => getJSON(u, {}, 15_000);
/** tests: LayerZero Scan answered by a mock (no network in tests) */
export function setScanGet(f: (url: string) => Promise<any>): void { scanGet = f; }
export async function scanMessage(guid: string, get: (url: string) => Promise<any> = scanGet): Promise<ScanMessage | null> {
  if (!/^0x[0-9a-fA-F]{64}$/.test(guid)) throw new Error('bad guid');
  let b: any;
  try { b = await get(`${SCAN_API}/messages/guid/${guid}`); } catch (e: any) { if (e?.status === 404) return null; throw e; }
  const m = b?.data?.[0];
  if (!m) return null;
  return { status: String(m.status?.name ?? ''), message: m.status?.message, guid: m.guid, src_tx: m.source?.tx?.txHash, dst_tx: m.destination?.tx?.txHash, updated: m.updated };
}

/** The credit on chain: the destination transaction holds OFTReceived(guid) of the route's contract to the account. */
export async function receivedIn(r: Usdt0Readers, route: Route, dstTx: string, guid: string, recipient: string): Promise<OftReceived | null> {
  let logs: RawLog[];
  if (route.to === 'tron') {
    const info = await r.tron!.call('gettransactioninfobyid', { value: dstTx.replace(/^0x/, '') });
    if (!info?.id || info?.receipt?.result !== 'SUCCESS') return null;
    logs = logsOfTron(info);
  } else {
    const rc = await r.evm!.rpc<any>(chainIdOf(route.to), 'eth_getTransactionReceipt', [dstTx]);
    if (!rc || rc.status !== '0x1') return null;
    logs = rc.logs ?? [];
  }
  const got = oftReceivedOf(logs, route.dstContract, guid);
  if (!got || got.to.toLowerCase() !== addr20(recipient)) return null;
  return got;
}

/** One look at a bridge in flight: Scan, then the chain. */
export async function checkDelivery(r: Usdt0Readers, route: Route, guid: Hex, recipient: string, get?: (url: string) => Promise<any>):
  Promise<{ state: Usdt0State; lz_status: string; dst_tx?: string; amount?: bigint; message?: string }> {
  const m = await scanMessage(guid, get);
  if (!m) return { state: 'inflight', lz_status: 'NOT_INDEXED' };
  const s = stateOfLz(m.status);
  if (s.state === 'delivered') {
    if (!m.dst_tx) return { state: 'inflight', lz_status: m.status };
    const got = await receivedIn(r, route, m.dst_tx, guid, recipient);
    if (!got) return { state: 'inflight', lz_status: m.status, dst_tx: m.dst_tx, message: 'Scan says delivered, the destination transaction does not show the credit yet' };
    return { state: 'delivered', lz_status: m.status, dst_tx: m.dst_tx, amount: got.amount };
  }
  return { state: s.state, lz_status: m.status, dst_tx: m.dst_tx, message: m.message };
}
