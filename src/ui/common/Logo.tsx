// Coin / network logos (0.3.29): the official marks as they are — no frame, ring, plate or outline. Round marks (and
// the square TRON / Ethereum fields) are shown in a circle, the Base Square as its rounded square, the Arbitrum hexagon
// whole. A coin may carry the small network mark in its corner, kept apart from the coin by a gap of the page's
// background colour that follows the mark's own shape (not a contour). Unknown coin → ticker letters.
import { useState } from 'react';
import { coinLogo, initials, isNativeOf, logoShape, NET_NAMES, netLogo } from '../../lib/logos';

export function CoinLogo({ symbol, network, logo, size = 34 }: { symbol: string; network?: string; logo?: string; size?: number }) {
  const src = coinLogo(symbol, logo);
  const [bad, setBad] = useState(false);
  const net = network ? netLogo(network) : null;
  // the network badge only when it adds information (not TRX on TRON, ETH on Ethereum, POL on Polygon)
  const showNet = !!net && !isNativeOf(symbol, network!);
  const badge = Math.max(12, Math.round(size * 0.47));
  return (
    <span className="logo coin" style={{ width: size, height: size }} title={network ? `${symbol} · ${NET_NAMES[network] ?? network}` : symbol}>
      {src && !bad ? <img src={src} alt={symbol} className={`shape-${logoShape(src)}`} onError={() => setBad(true)} /> : <span className="ini" style={{ fontSize: Math.max(8, Math.round(size / 3.4)) }}>{initials(symbol)}</span>}
      {showNet && <img className={`badge-net shape-${logoShape(net!)}`} style={{ width: badge, height: badge }} src={net!} alt={NET_NAMES[network!] ?? network} />}
    </span>
  );
}

/** Network logo, small, as it is. */
export function NetLogo({ network, size = 16 }: { network: string; size?: number }) {
  const src = netLogo(network);
  if (!src) return null;
  return <span className="logo net" style={{ width: size, height: size }}><img src={src} alt="" className={`shape-${logoShape(src)}`} /></span>;
}

/** «[logo] Base» for pickers and kv rows. */
export function NetLabel({ network, name }: { network: string; name?: string }) {
  return <span className="netlabel"><NetLogo network={network} />{name ?? NET_NAMES[network] ?? network}</span>;
}
