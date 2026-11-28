// Prices for the main screen: every coin from the Signer GET /v1/ext/prices (aggregator price.coins.ceo, cached
// 60 s there); TRX falls back to our gateway's free quote (GET /x402/v1/quote?product=energy → trx_usd, relayed by the
// Signer /v1/ext/x402/quote), which also gives the energy quote. Cached 5 min in session storage (a partial result
// without the Signer's prices: PARTIAL_TTL_MS, over the last full prices).
import type { PricesView } from '../shared/api';
import { getJSON, viaRelay } from '../lib/net';
import { fromServer, mergePrices } from '../lib/prices';
import { cacheLogos, setLogoSigner } from './logos';
import { currentSession, signerUrl } from './signer';
import { readers } from './requests';
import { getSession, patchSession } from './store';
import { t } from '../i18n';

const TTL_MS = 5 * 60_000;
/** 0.3.27: a result without the Signer's prices (only the gateway's TRX) is kept this long, then asked again. */
export const PARTIAL_TTL_MS = 25_000;
const QUOTE_ENERGY = 65_000;

export async function prices(force = false): Promise<PricesView> {
  const s = (await getSession()) as any;
  const c: (PricesView & { at: number; partial?: boolean }) | undefined = s.prices;
  if (!force && c && Date.now() - c.at < (c.partial ? PARTIAL_TTL_MS : TTL_MS) && (c.TRX || (c.coins && Object.keys(c.coins).length))) return c;
  const sess = currentSession();
  if (!sess) return c ? { ...c, error: t('bg.noSignIn') } : { TRX: null, error: t('bg.noSignIn') };
  const [srv, quote] = await Promise.allSettled([
    viaRelay(() => getJSON(`${signerUrl()}/v1/ext/prices`, { Authorization: `Bearer ${sess}` }, 10_000)), // the shared 429 pause
    (async () => (await readers()).x402.quote({ product: 'energy', amount: String(QUOTE_ENERGY) }))(),
  ]);
  if (srv.status === 'rejected' && quote.status === 'rejected') {
    const msg = (srv.reason as Error)?.message ?? t('bg.noPrices');
    return c ? { ...c, error: msg } : { TRX: null, error: msg };
  }
  const r: any = quote.status === 'fulfilled' ? quote.value : null;
  const trx = Number(r?.trx_usd);
  setLogoSigner(signerUrl());
  const partial = srv.status === 'rejected';
  const fresh = mergePrices(partial ? null : fromServer((srv as PromiseFulfilledResult<any>).value), Number.isFinite(trx) && trx > 0 ? trx : null, r?.as_of);
  // 0.3.27: the Signer's prices failed (a 429 in a storm) → the last full prices stay (last known), only TRX is fresher;
  // the result is kept PARTIAL_TTL_MS and asked again (it used to replace everything by TRX alone for 5 minutes)
  const coins = await cacheLogos(partial && c?.coins ? { ...c.coins, ...(fresh.TRX ? { TRX: fresh.TRX } : {}) } : fresh);
  const out: PricesView & { at: number; partial?: boolean } = {
    TRX: coins.TRX?.usd ?? null,
    coins,
    energy_quote: typeof r?.price_usdc === 'string' ? { energy: Number(r.energy ?? QUOTE_ENERGY), price_usdc: r.price_usdc } : (c?.energy_quote ?? null),
    as_of: r?.as_of, at: Date.now(), ...(partial ? { partial: true } : {}),
  };
  await patchSession({ prices: out } as any);
  return out;
}
