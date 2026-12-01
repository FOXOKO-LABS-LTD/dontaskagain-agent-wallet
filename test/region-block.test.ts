// 0.3.30: the public Signer closed for some countries by its CDN (Cloudflare «Sorry, you have been blocked», error
// 1020): a 403 HTML page, never our JSON. Recognised on any request, said in words, no automatic reconnects; our own
// JSON 403s (WALLET_BLOCKED, INVITE_*) are not confused with it.
import { HttpError, REGION_BLOCKED, errorOf, isRegionBlock } from '../src/lib/net';
import { installFakeChrome } from './helpers/fake-chrome';
import { t } from '../src/i18n';

const CF_PAGE = '<!DOCTYPE html><html><head><title>Attention Required! | Cloudflare</title></head><body><h1>Sorry, you have been blocked</h1><span>Error 1020</span><span>Ray ID: 8f2a1c3b4d5e6f70</span></body></html>';
const h = (o: Record<string, string>) => new Headers(o);

describe('recognising the CDN region block', () => {
  it('a 403 HTML page of Cloudflare: by the page (1020 / «you have been blocked») or by cf-ray / server: cloudflare + HTML', () => {
    expect(isRegionBlock(403, CF_PAGE, h({ 'content-type': 'text/html; charset=UTF-8', 'cf-ray': '8f2a1c3b4d5e6f70-FRA', server: 'cloudflare' }))).toBe(true);
    expect(isRegionBlock(403, CF_PAGE, null)).toBe(true);
    expect(isRegionBlock(403, '<html><body>error code: 1020</body></html>', h({}))).toBe(true);
    expect(isRegionBlock(403, '<html><body>Access denied</body></html>', h({ 'content-type': 'text/html', 'cf-ray': 'x' }))).toBe(true);
    expect(isRegionBlock(403, '', h({ 'content-type': 'text/html', server: 'cloudflare' }))).toBe(true);
  });
  it('never our JSON 403s, never another status, never a plain proxy page without Cloudflare', () => {
    for (const code of ['WALLET_BLOCKED', 'INVITE_REQUIRED', 'INVITE_INVALID', 'REGISTRATION_CLOSED'])
      expect(isRegionBlock(403, { error: { code, message: 'x' } }, h({ 'content-type': 'application/json', 'cf-ray': 'x', server: 'cloudflare' }))).toBe(false);
    expect(isRegionBlock(429, CF_PAGE, h({ 'cf-ray': 'x' }))).toBe(false);
    expect(isRegionBlock(503, CF_PAGE, h({ 'cf-ray': 'x' }))).toBe(false);
    expect(isRegionBlock(403, '<html><body>403 Forbidden</body><hr><center>nginx</center></html>', h({ 'content-type': 'text/html', server: 'nginx' }))).toBe(false);
  });
  it('errorOf: a code of its own, a neutral message, never the page', () => {
    const e = errorOf(403, CF_PAGE, null, h({ 'cf-ray': 'x', 'content-type': 'text/html' }));
    expect(e.code).toBe(REGION_BLOCKED);
    expect(e.message).not.toMatch(/<|Cloudflare|Ray ID/);
    expect(errorOf(403, { error: { code: 'WALLET_BLOCKED', message: 'blocked' } }, null, h({ 'cf-ray': 'x' })).code).toBe('WALLET_BLOCKED');
  });
  it('the words exist in all 12 languages', async () => {
    const { LANGS, tl } = await import('../src/i18n') as any;
    for (const l of LANGS) expect(tl(l, 'bg.regionBlocked'), l).toMatch(/Signer/);
  });
});

describe('the wallet meets the block', () => {
  const fake = installFakeChrome();
  const call = fake.call;
  let calls = 0;
  beforeAll(async () => {
    globalThis.fetch = (async () => { calls++; return new Response(CF_PAGE, { status: 403, headers: { 'content-type': 'text/html', 'cf-ray': '8f2a-FRA', server: 'cloudflare' } }); }) as any;
    await import('../src/background/index');
    await call({ cmd: 'createWallet', mnemonic: 'abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about', password: 'correct horse battery' });
    await call({ cmd: 'settings', patch: { signer_url: 'https://signer.example' } });
  });
  it('«Connect»: the human\'s words, status region_blocked; the automatic sign-in does not knock again; the WebSocket probe tells the block', async () => {
    await expect(call({ cmd: 'connect' })).rejects.toThrow(t('bg.regionBlocked'));
    const st = await call({ cmd: 'status' });
    expect(st.signer.region_blocked).toBe(true);
    expect(st.signer.connected).toBe(false);
    const { signInAgain, socket } = await import('../src/background/signer');
    const n = calls;
    expect(await signInAgain(true)).toBe(false);
    expect(calls).toBe(n);
    expect(await socket.probe!()).toBe(true);
  });
  it('a JSON 403 of the Signer is not a region block', async () => {
    globalThis.fetch = (async () => new Response(JSON.stringify({ error: { code: 'WALLET_BLOCKED', message: 'blocked' } }), { status: 403, headers: { 'content-type': 'application/json', 'cf-ray': 'x' } })) as any;
    const e = await call({ cmd: 'connect' }).catch((x: Error) => x);
    expect(String(e.message)).toMatch(/WALLET_BLOCKED/);
    expect(e).not.toBeInstanceOf(HttpError);
  });
});
