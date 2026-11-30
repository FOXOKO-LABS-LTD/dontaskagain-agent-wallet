// Coin and network logos: the official brand marks as they are, built-in files in public/logos (sources: NOTICE),
// no network loads at run time. 0.3.29: no frame, ring or
// plate around them. A server-given logo only for a coin we have no file for; an unknown coin gets its ticker letters.

const COIN: Record<string, string> = { TRX: 'tron', USDT: 'usdt', USDC: 'usdc', ETH: 'eth', POL: 'polygon', MATIC: 'polygon', BNB: 'bnb', AVAX: 'avax', 'USDT.E': 'usdt' };
const NET: Record<string, string> = {
  tron: 'tron', 'evm:1': 'eth', 'evm:8453': 'base', 'evm:42161': 'arbitrum', 'evm:10': 'optimism', 'evm:137': 'polygon', 'evm:56': 'bnb', 'evm:43114': 'avax',
};

export const NET_NAMES: Record<string, string> = {
  tron: 'TRON', 'evm:1': 'Ethereum', 'evm:8453': 'Base', 'evm:42161': 'Arbitrum', 'evm:10': 'Optimism', 'evm:137': 'Polygon', 'evm:56': 'BNB Chain', 'evm:43114': 'Avalanche',
};

const file = (name: string) => `/logos/${name}.svg`;

/** Usable server logo: only a data: image URL cached by the worker (never a remote https <img> — that would
 * tell the server when and from where the wallet is opened; CSP img-src is 'self' data:). */
export function safeLogo(u: unknown): string | null {
  if (typeof u !== 'string') return null;
  if (/^data:image\/(png|webp|jpeg);base64,[A-Za-z0-9+/=]+$/.test(u)) return u;
  return null;
}

/** Built-in logos win (a server cannot restyle USDT); a server logo only for a coin we have no file for. */
export function coinLogo(symbol: string, remote?: unknown): string | null {
  return (COIN[symbol.toUpperCase()] ? file(COIN[symbol.toUpperCase()]) : null) ?? safeLogo(remote);
}

export function netLogo(network: string): string | null {
  return NET[network] ? file(NET[network]) : null;
}

/** The network badge on a coin adds information unless the coin is the network's own (TRX on TRON, ETH on Ethereum). */
export function isNativeOf(symbol: string, network: string): boolean {
  const c = COIN[symbol.toUpperCase()];
  return !!c && c === NET[network];
}

/** Letters for the placeholder: «USDT» → «US», «TRX» → «TR». */
export function initials(symbol: string): string {
  return symbol.replace(/[^A-Za-z0-9]/g, '').slice(0, 2).toUpperCase() || '?';
}

/** All built-in logo files (the build check asserts they are in dist). */
export const BUILT_IN = [...new Set([...Object.values(COIN), ...Object.values(NET)])].map(file);

/** How a mark is drawn: round marks (and the square TRON / Ethereum fields) in a circle; the Base Square as its rounded
 * square and the Arbitrum hexagon whole — never clipped into a circle. */
export function logoShape(src: string): 'round' | 'square' | 'free' {
  return src.endsWith('/base.svg') ? 'square' : src.endsWith('/arbitrum.svg') ? 'free' : 'round';
}
