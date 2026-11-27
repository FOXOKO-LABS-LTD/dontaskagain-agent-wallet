// The USDT bridge through USDT0 (LayerZero OFT) and the Legacy Mesh: the built-in list (src/config/usdt0.json, the
// Signer embeds the same bytes) and the routes of v1. The recipient is always the same account in the destination.
import cfg from '../../config/usdt0.json';

export type Mechanism = 'oft' | 'adapter' | 'legacy_mesh';
export interface Usdt0Contract { address: string; kind?: 'oft' | 'adapter'; approve: boolean }
export interface Usdt0Chain { network: string; eid: number; token: string; oft?: Usdt0Contract; mesh?: Usdt0Contract; approve_reset?: boolean; lz_fee_cap_native: string }

export const USDT0 = cfg;
export const USDT0_LIMITS = cfg.limits;
export const USDT0_DECIMALS = cfg.decimals;
export const SCAN_API = cfg.scan_api;
export const scanLink = (guid: string) => cfg.scan_ui_tx.replace('{guid}', guid);

const chains = cfg.chains as unknown as Record<string, Omit<Usdt0Chain, 'network'>>;
export const usdt0Chain = (network: string): Usdt0Chain | undefined => (chains[network] ? { network, ...chains[network] } : undefined);
/** Networks that carry USDT through USDT0 or the Mesh (evm:1, evm:42161, evm:10, evm:137, tron). */
export const USDT0_NETWORKS = Object.keys(chains);
export const isUsdt0Network = (n: string) => USDT0_NETWORKS.includes(n);

export interface Route {
  from: string; to: string; mechanism: Mechanism; src: Usdt0Chain; dst: Usdt0Chain;
  /** the contract the account calls (send, the approve spender) and the one that credits in the destination */
  srcContract: string; dstContract: string;
  approve: boolean; approveReset: boolean; etaSec: number;
}

/** A route error: `code: message` like every error of the wallet; `detail` goes to the agent (via, alternatives, hint). */
export class RouteError extends Error {
  constructor(public code: string, message: string, public detail: Record<string, unknown> = {}) { super(`${code}: ${message}`); }
}

const NAME: Record<string, string> = { 'evm:1': 'Ethereum', 'evm:42161': 'Arbitrum', 'evm:10': 'Optimism', 'evm:137': 'Polygon', 'evm:8453': 'Base', 'evm:56': 'BNB Chain', 'evm:43114': 'Avalanche', tron: 'TRON' };
const nm = (n: string) => NAME[n] ?? n;

/** The route of v1 between two networks, or a RouteError BRIDGE_NO_ROUTE / SAME_NETWORK with the hint for the agent. */
export function routeOf(from: string, to: string): Route {
  if (from === to) throw new RouteError('SAME_NETWORK', 'from_network and to_network are the same');
  const noUsdt0 = (cfg.no_usdt0 as string[]).find((n) => n === from || n === to);
  if (noUsdt0) {
    const alt = noUsdt0 === 'evm:8453' ? [{ asset: 'USDC', provider: 'cctp' }] : [];
    throw new RouteError('BRIDGE_NO_ROUTE', `${nm(noUsdt0)} has no USDT0`, { network: noUsdt0, alternatives: alt,
      hint: noUsdt0 === 'evm:8453' ? 'USDT0 is not on Base: move USDC with provider cctp instead (swap USDT to USDC first where a swap is served)' : `USDT0 is not on ${nm(noUsdt0)}; the wallet has no USDT bridge there` });
  }
  const src = usdt0Chain(from), dst = usdt0Chain(to);
  if (!src || !dst) throw new RouteError('BRIDGE_NO_ROUTE', `no USDT0 route ${nm(from)} → ${nm(to)}`, { alternatives: [], supported: USDT0_NETWORKS });
  const tron = from === 'tron' || to === 'tron';
  if (tron) {
    const other = from === 'tron' ? dst : src;
    if (!other.mesh || !src.mesh || !dst.mesh) {
      const via = (cfg.via as Record<string, string>).tron;
      const legs = [{ from_network: from, to_network: via }, { from_network: via, to_network: to }];
      throw new RouteError('BRIDGE_NO_ROUTE', `TRON ↔ ${nm(other.network)} has no single-operation route: two operations through ${nm(via)}`,
        { via, alternatives: [{ steps: legs }], hint: `Ask for two bridges, each signed by the human: ${nm(legs[0].from_network)} → ${nm(legs[0].to_network)}, then — after it is credited — ${nm(legs[1].from_network)} → ${nm(legs[1].to_network)}` });
    }
    const etaSec = from === 'tron' ? cfg.eta_sec.legacy_mesh_from_tron : cfg.eta_sec.legacy_mesh_to_tron;
    return { from, to, mechanism: 'legacy_mesh', src, dst, srcContract: src.mesh.address, dstContract: dst.mesh.address, approve: src.mesh.approve, approveReset: !!src.approve_reset, etaSec };
  }
  if (!src.oft || !dst.oft) throw new RouteError('BRIDGE_NO_ROUTE', `no USDT0 route ${nm(from)} → ${nm(to)}`, { alternatives: [] });
  const mechanism: Mechanism = src.oft.kind === 'adapter' ? 'adapter' : 'oft';
  return { from, to, mechanism, src, dst, srcContract: src.oft.address, dstContract: dst.oft.address, approve: src.oft.approve, approveReset: !!src.approve_reset && src.oft.approve, etaSec: cfg.eta_sec[mechanism] };
}

/** Bridge provider of a request: explicit, else by the asset (USDT → usdt0, anything else → cctp). */
export const providerOf = (intent: { provider?: unknown; asset?: unknown } | undefined): 'usdt0' | 'cctp' =>
  intent?.provider === 'usdt0' || (intent?.provider === undefined && String(intent?.asset ?? '').toUpperCase() === 'USDT') ? 'usdt0' : 'cctp';
