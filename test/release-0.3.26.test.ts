// 0.3.26 (CoW swaps on EVM networks + the USDT bridge through USDT0): what the release promises without a network.
// The new third-party hosts are reached by fetch from the service worker as ordinary CORS requests (each answers
// Access-Control-Allow-Origin), so the manifest asks for no new host permission and the update needs no new consent.
import { readFileSync } from 'node:fs';
import manifest from '../public/manifest.json';
import swapEvm from '../src/config/swap_evm.json';
import usdt0 from '../src/config/usdt0.json';
import e2e from '../src/config/e2e.json';
import { requestAmount } from '../src/lib/requestLabel';
import { setLangPref, t } from '../src/i18n';

describe('0.3.26 release', () => {
  it('no new host permissions: the 0.3.25 list, CoW / LayerZero Scan / Base Sepolia reached through CORS', () => {
    expect(manifest.host_permissions).toEqual([
      'http://127.0.0.1/*', 'http://localhost/*', 'https://api.awesomefee.com/*', 'https://open.sun.io/*', 'https://*.publicnode.com/*',
      'https://arb1.arbitrum.io/*', 'https://mainnet.base.org/*', 'https://mainnet.optimism.io/*', 'https://*.drpc.org/*',
      'https://bsc-dataseed.bnbchain.org/*', 'https://api.avax.network/*',
    ]);
    expect(manifest.permissions).toEqual(['storage', 'alarms', 'notifications', 'sidePanel']);
    expect(new URL((swapEvm as any).cow.api_base).host).toBe('api.cow.fi');
    expect(new URL(usdt0.scan_api).host).toBe('scan.layerzero-api.com');
    expect(e2e.evm_rpc_fallback['84532']).toEqual(['https://sepolia.base.org']);
  });

  it('the extension itself never fetches the USDT0 deployments list (the Signer does)', () => {
    const src = ['src/lib/usdt0/config.ts', 'src/lib/usdt0/track.ts', 'src/lib/usdt0/quote.ts', 'src/background/usdt0.ts'].map((f) => readFileSync(f, 'utf8')).join('\n');
    expect(src).not.toMatch(/deployments_url/);
  });

  it('a USDT bridge is named USDT in the queue, the screen title names no asset', () => {
    setLangPref('en');
    expect(requestAmount({ type: 'bridge', intent: { provider: 'usdt0', asset: 'USDT', amount: '500' } } as any)).toBe('500 USDT via bridge');
    expect(requestAmount({ type: 'bridge', intent: { asset: 'USDC', amount: '20' } } as any)).toBe('20 USDC via bridge');
    expect(t('title.bridge')).not.toMatch(/USDC|USDT/);
    expect(t('u0.amountSend')).toMatch(/USDT/);
  });
});
