// 0.3.23 «More»: the account page keeps Send / Receive / Swap; the rest of the actions live on this
// screen — one line each: icon, name, one line of what it does. Back → the account page; the screens opened from
// here come back here.
import { I } from '../common/icons';
import type { ScreenProps } from './screen';
import { t, type Key } from '../../i18n';

export const MORE_ITEMS: { path: string; icon: keyof typeof I; title: Key; hint: Key; needs?: 'tron' | 'evm' }[] = [
  { path: '/resources', icon: 'bolt', title: 'more.resources', hint: 'more.resourcesHint', needs: 'tron' },
  { path: '/bridge', icon: 'bridge', title: 'more.bridge', hint: 'more.bridgeHint', needs: 'evm' },
  { path: '/refuel', icon: 'fuel', title: 'more.refuel', hint: 'more.refuelHint', needs: 'evm' },
];

export function MoreActions({ account, nav }: ScreenProps) {
  return (
    <div className="screen">
      <div className="list more-list">
        {MORE_ITEMS.map((x) => {
          const Icon = I[x.icon];
          const off = x.needs === 'tron' ? !account.addresses.tron : x.needs === 'evm' ? !account.addresses.evm : false;
          return (
            <button key={x.path} type="button" className="list-item click more-item" disabled={off} onClick={() => nav(x.path)}>
              <span className="more-ic"><Icon size={20} /></span>
              <span className="more-txt"><b>{t(x.title)}</b><span className="small muted">{off ? t(x.needs === 'tron' ? 'more.noTron' : 'more.noEvm') : t(x.hint)}</span></span>
              <I.chevron size={16} className="more-go" />
            </button>
          );
        })}
      </div>
    </div>
  );
}
