// 0.3.27: one EVM nonce allocator per (account address, chain). Every transaction the wallet signs in a network takes
// its nonce here, one signature at a time (a queue per key): the first free nonces from the network's pending count,
// skipping the ones issued here and not yet counted by the network (a released one is filled again). Several operations of one account signed at once (a CoW approve, a transfer, a CCTP bridge on Base)
// get consecutive nonces instead of the same one (0.3.26: the bridge approve got the CoW approve's nonce → «nonce too
// low»). Issued nonces live in chrome.storage.session (a worker restart does not issue them again) and are forgotten
// when the network's pending count passed them or after ISSUED_TTL_MS. A step refused at broadcast with «nonce too
// low» is re-signed with a fresh nonce and exactly the same content (resignSteps) — the human signed that content.
import { getAddress, type Hex } from 'viem';
import { decodeTx, nonceOf, signChecked, type Unsigned } from '../lib/evm/tx';
import type { EvmReader } from '../lib/net';
import { getSession, patchSession } from './store';

export const ISSUED_TTL_MS = 30 * 60_000;
/** The answers of a broadcast that mean «this nonce is taken» (geth, erigon, nethermind, besu, reth wording). */
export const NONCE_ERROR = /nonce too low|nonce has already been used|replacement transaction underpriced|invalid nonce|noncetoolow|oldnonce|nonce is too low/i;

interface Issued { n: number; at: number; hash?: string }
type Book = Record<string, Issued[]>;
const keyOf = (chainId: number, from: string) => `${chainId}:${from.toLowerCase()}`;
const locks = new Map<string, Promise<unknown>>();

async function book(): Promise<Book> { return (((await getSession()) as any).evmNonces ?? {}) as Book; }
async function saveBook(b: Book): Promise<void> { await patchSession({ evmNonces: b } as any); }

/** Run f under the lock of (chain, address): the nonce reads and the signatures of one key never interleave. */
async function locked<T>(k: string, f: () => Promise<T>): Promise<T> {
  const prev = locks.get(k) ?? Promise.resolve();
  let done!: () => void;
  const mine = new Promise<void>((r) => { done = r; });
  const chain = prev.then(() => mine);
  locks.set(k, chain);
  await prev.catch(() => {});
  try { return await f(); } finally { done(); if (locks.get(k) === chain) locks.delete(k); }
}

/** 0.3.27: an issued nonce above the pending count with nothing issued below it holds a gap this long at most. */
export const HOLE_MS = 2 * 60_000;

/**
 * The first nonce to use now (the caller holds the lock). The pending count is read; without it, the book alone.
 * Forgotten: nonces the pending count passed, entries older than ISSUED_TTL_MS, and a «hole» — the lowest issued nonce is
 * above the pending count (nothing of ours fills the nonces below it), it was issued more than HOLE_MS ago and the
 * network does not know its transaction: it never left, and the next transactions would wait behind it forever.
 * Checked only here (when a nonce is issued), never in the background.
 */
async function nextNonce(r: EvmReader, chainId: number, from: string, now: number): Promise<{ next: number; list: Issued[] }> {
  const b = await book();
  let pending: number | null = null;
  try { pending = await nonceOf(r, chainId, from); } catch (e) { if (!(b[keyOf(chainId, from)] ?? []).length) throw e; }
  let list = (b[keyOf(chainId, from)] ?? []).filter((x) => now - x.at < ISSUED_TTL_MS && (pending === null || x.n >= pending)).sort((a, c) => a.n - c.n);
  if (pending !== null) {
    while (list.length && list[0].n > pending && now - list[0].at > HOLE_MS && !(await seen(r, chainId, list[0].hash))) list = list.slice(1);
  }
  return { next: pending ?? (list.length ? list[0].n : 0), list };
}
/** The first `count` consecutive nonces from `start` that are not issued (a released nonce is filled first). */
export function freeRun(start: number, taken: Iterable<number>, count: number): number {
  const t = new Set(taken);
  let n = start;
  for (;;) {
    let ok = true;
    for (let i = 0; i < count; i++) if (t.has(n + i)) { ok = false; n = n + i + 1; break; }
    if (ok) return n;
  }
}
/** The network knows the transaction (in the pool where the read path admits the method, or in a block). */
async function seen(r: EvmReader, chainId: number, hash?: string): Promise<boolean> {
  if (!hash) return false;
  const tx = await r.rpc<any>(chainId, 'eth_getTransactionByHash', [hash]).catch(() => null);
  if (tx) return true;
  return !!(await r.rpc<any>(chainId, 'eth_getTransactionReceipt', [hash]).catch(() => null));
}

/**
 * Sign the transactions of one operation in one network with consecutive nonces from the allocator. `txs[i].u.nonce`
 * is replaced (the content — to, value, data, chainId, gas, fees — never), `check(i, u)` runs the operation's own
 * verification of each transaction right before its signature. The issued nonces are written before the lock is free.
 */
export async function signWithNonces<S extends { u: Unsigned }>(r: EvmReader, from: string, txs: S[], key: Hex, check?: (i: number, u: Unsigned) => Promise<void> | void, now = Date.now()): Promise<{ raw: Hex; hash: Hex }[]> {
  if (!txs.length) return [];
  const chainId = txs[0].u.chainId;
  if (txs.some((x) => x.u.chainId !== chainId)) throw new Error('INTENT_MISMATCH: one network per signing');
  const k = keyOf(chainId, from);
  return locked(k, async () => {
    const { next: start, list } = await nextNonce(r, chainId, from, now);
    const next = freeRun(start, list.map((x) => x.n), txs.length);
    const out: { raw: Hex; hash: Hex }[] = [];
    for (let i = 0; i < txs.length; i++) {
      txs[i].u = { ...txs[i].u, nonce: next + i };
      await check?.(i, txs[i].u);
      out.push(await signChecked(txs[i].u, key, from));
    }
    const b = await book();
    b[k] = [...list, ...out.map((x, i) => ({ n: next + i, at: now, hash: x.hash }))];
    await saveBook(b);
    return out;
  });
}

/** A signature whose nonce is fixed by the operation (a mint re-sign reuses the first mint's nonce): only noted. */
export async function noteIssued(chainId: number, from: string, n: number, hash: string, now = Date.now()): Promise<void> {
  const k = keyOf(chainId, from);
  await locked(k, async () => {
    const b = await book();
    const list = (b[k] ?? []).filter((x) => now - x.at < ISSUED_TTL_MS && x.n !== n);
    b[k] = [...list, { n, at: now, hash }];
    await saveBook(b);
  });
}

/** A signed transaction that never left (refused before broadcast, rejected, expired): its nonce may be issued again. */
export async function releaseIssued(hashes: string[]): Promise<void> {
  if (!hashes.length) return;
  const set = new Set(hashes.map((h) => h.toLowerCase()));
  const b = await book();
  let changed = false;
  for (const k of Object.keys(b)) {
    const keep = b[k].filter((x) => !x.hash || !set.has(x.hash.toLowerCase()));
    if (keep.length !== b[k].length) { b[k] = keep; changed = true; }
  }
  if (changed) await saveBook(b);
}

export const isNonceError = (e: unknown) => NONCE_ERROR.test(String((e as Error)?.message ?? e ?? ''));

/**
 * Steps `from..` of a job refused with «nonce too low»: the same transactions with fresh nonces. A step whose own
 * transaction is known to the network (in the pool or in a block) is kept as it is. The content of every re-signed
 * transaction is compared field by field with the signed one; only the nonce differs.
 */
export async function resignSteps(r: EvmReader, raws: Hex[], fromIndex: number, keyFor: (address: string) => Promise<Hex>): Promise<Hex[]> {
  const out = [...raws];
  const ds = await Promise.all(raws.map((x) => decodeTx(x)));
  const first = ds[fromIndex];
  if (!first?.from || !first.hash) throw new Error('INTENT_MISMATCH: not a signed transaction');
  // in the pool (where the read path admits the method) or in a block (a receipt): it is there, nothing to sign again
  const known = (await r.rpc<any>(first.chainId, 'eth_getTransactionByHash', [first.hash]).catch(() => null))
    ?? (await r.rpc<any>(first.chainId, 'eth_getTransactionReceipt', [first.hash]).catch(() => null));
  if (known) return out; // it is there: the next job follows it (the Signer answers «already known» as broadcast)
  const from = getAddress(first.from);
  const rest = ds.slice(fromIndex);
  if (rest.some((d) => d.chainId !== first.chainId || !d.from || getAddress(d.from) !== from)) throw new Error('INTENT_MISMATCH: steps of another account or network');
  const txs = rest.map((d) => ({ u: { chainId: d.chainId, nonce: d.nonce, to: d.to, value: d.value, data: d.data, gas: d.gas, maxFeePerGas: d.maxFeePerGas, maxPriorityFeePerGas: d.maxPriorityFeePerGas } as Unsigned }));
  const key = await keyFor(from);
  const signed = await signWithNonces(r, from, txs, key, (i, u) => {
    const d = rest[i];
    if (u.to.toLowerCase() !== d.to.toLowerCase() || u.value !== d.value || u.data.toLowerCase() !== d.data.toLowerCase() || u.chainId !== d.chainId || u.gas !== d.gas || u.maxFeePerGas !== d.maxFeePerGas) throw new Error('INTENT_MISMATCH: re-sign changes the content');
  });
  signed.forEach((s, i) => { out[fromIndex + i] = s.raw; });
  return out;
}

/** Tests: forget the book and the locks. */
export async function resetNonces(): Promise<void> { locks.clear(); await saveBook({}); }
