// Account avatar (0.3.30): DiceBear «Rings» from lib/avatar — the ring pattern by the account's address (TRON, else EVM,
// else the id), the colours by the tone of its phrase (`tone`: the phrase's first address). Inline SVG built by the
// generator from the address — no user text reaches the markup, no network.
import { useMemo } from 'react';
import { avatarSvg } from '../../lib/avatar';

export function Avatar({ addr, tone, gamut, size = 28 }: { addr: string; tone?: string; gamut?: number; size?: number }) {
  const html = useMemo(() => avatarSvg(addr, tone || addr, gamut), [addr, tone, gamut]);
  return <span className="avatar" style={{ width: size, height: size }} aria-hidden="true" dangerouslySetInnerHTML={{ __html: html }} />;
}

/** The address an account's avatar is drawn from. */
export const avatarAddr = (a: { id: string; addresses: { tron?: string; evm?: string } }) => a.addresses.tron ?? a.addresses.evm ?? a.id;
