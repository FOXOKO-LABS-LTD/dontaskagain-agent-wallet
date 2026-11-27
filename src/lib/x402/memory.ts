// Seller memory (x402_pay): which payTo a site (origin) asked to be paid before. Kept only in the extension, inside
// the encrypted vault; never sent to the Signer, the wallet document or the profile. It only WARNS in the window
// («this site asked to pay another address before», «first payment to this recipient») — it never allows, speeds up
// or skips anything: every payment is its own window.
export interface SellerRec { pay_to: string[]; first_at: string; last_at: string; count: number; total_raw_by_asset: Record<string, string> }
export type SellerMemory = Record<string, SellerRec>;

export const MAX_ORIGINS = 500, MAX_PAY_TO = 20;

export interface SellerSeen { first_time: boolean; known_site: boolean; other_before: string[]; count: number }

/** What the memory says about paying `payTo` for `origin` (addresses compared without case). */
export function sellerSeen(mem: SellerMemory | undefined, origin: string, payTo: string): SellerSeen {
  const r = mem && Object.prototype.hasOwnProperty.call(mem, origin) ? mem[origin] : undefined;
  if (!r) return { first_time: true, known_site: false, other_before: [], count: 0 };
  const p = payTo.toLowerCase();
  const known = r.pay_to.some((x) => x.toLowerCase() === p);
  return { first_time: !known, known_site: true, other_before: known ? [] : r.pay_to.slice(-3), count: r.count };
}

/** After a signature: the payment is remembered (bounded: the oldest sites and addresses go first). */
export function rememberSeller(mem: SellerMemory | undefined, origin: string, payTo: string, assetKey: string, raw: bigint, now = new Date()): SellerMemory {
  const all: SellerMemory = { ...(mem ?? {}) };
  const at = now.toISOString();
  const prev = Object.prototype.hasOwnProperty.call(all, origin) ? all[origin] : undefined;
  const r: SellerRec = prev ? { ...prev, pay_to: [...prev.pay_to], total_raw_by_asset: { ...prev.total_raw_by_asset } } : { pay_to: [], first_at: at, last_at: at, count: 0, total_raw_by_asset: {} };
  if (!r.pay_to.some((x) => x.toLowerCase() === payTo.toLowerCase())) r.pay_to.push(payTo);
  while (r.pay_to.length > MAX_PAY_TO) r.pay_to.shift();
  r.last_at = at; r.count += 1;
  r.total_raw_by_asset[assetKey] = (BigInt(r.total_raw_by_asset[assetKey] ?? '0') + raw).toString();
  delete all[origin];
  all[origin] = r; // the newest last
  const keys = Object.keys(all);
  for (let i = 0; keys.length - i > MAX_ORIGINS; i++) delete all[keys[i]];
  return all;
}
