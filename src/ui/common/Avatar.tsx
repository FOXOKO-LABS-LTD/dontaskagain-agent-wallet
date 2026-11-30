// Account avatar (0.3.29): a soft 3D creature from lib/avatar, deterministic by the account's address (TRON, else EVM,
// else the id). Inline SVG built by our own code from a hash — no user text reaches the markup.
import { useId, useMemo } from 'react';
import { avatarSvg } from '../../lib/avatar';

export function Avatar({ addr, size = 28 }: { addr: string; size?: number }) {
  const uid = 'av' + useId();
  const html = useMemo(() => avatarSvg(addr, uid), [addr, uid]);
  return <span className="avatar" style={{ width: size, height: size }} aria-hidden="true" dangerouslySetInnerHTML={{ __html: html }} />;
}
