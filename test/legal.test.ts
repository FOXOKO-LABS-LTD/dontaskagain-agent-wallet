// 0.3.21: the legal documents — English links for every interface language, the first-run consent box gates
// «Create wallet» / «Import», the accepted version is kept in chrome.storage.local, a new version is announced once.
import { readFileSync } from 'node:fs';
import { ru } from '../src/i18n/ru';
import { en } from '../src/i18n/en';
import { LEGAL_KEY, LEGAL_REV, LEGAL_VERSION, acceptCurrent, getAccepted, legalUrl, noticeKind } from '../src/lib/legal';

function fakeStorage() {
  const data: Record<string, unknown> = {};
  vi.stubGlobal('chrome', { storage: { local: {
    get: async (k: string) => (k in data ? { [k]: data[k] } : {}),
    set: async (x: Record<string, unknown>) => { Object.assign(data, x); },
  } } });
  return data;
}

describe('legal documents', () => {
  it('links go to the English documents on the site', () => {
    expect(legalUrl('terms')).toBe('https://dontaskagain.xyz/terms/');
    expect(legalUrl('privacy')).toBe('https://dontaskagain.xyz/privacy/');
    expect(legalUrl('cookies')).toBe('https://dontaskagain.xyz/cookies/');
    const src = readFileSync('src/ui/common/Legal.tsx', 'utf8');
    expect(src).not.toMatch(/\/ru\/(terms|privacy|cookies)/);
  });

  it('accepting keeps {rev, version, at} under legal_accepted only', async () => {
    const data = fakeStorage();
    try {
      expect(await getAccepted()).toBeNull();
      const a = await acceptCurrent(new Date('2026-12-01T10:00:00Z'));
      expect(Object.keys(data)).toEqual([LEGAL_KEY]);
      expect(a).toEqual({ rev: LEGAL_REV, version: LEGAL_VERSION, at: '2026-12-01T10:00:00.000Z' });
      expect(await getAccepted()).toEqual(a);
    } finally { vi.unstubAllGlobals(); }
  });

  it('a broken stored value counts as not accepted', async () => {
    const data = fakeStorage();
    try {
      data[LEGAL_KEY] = { rev: 'x' };
      expect(await getAccepted()).toBeNull();
      data[LEGAL_KEY] = 'yes';
      expect(await getAccepted()).toBeNull();
    } finally { vi.unstubAllGlobals(); }
  });

  it('the notice: once for a wallet without acceptance, once per new version, never after accepting', () => {
    expect(noticeKind(null)).toBe('first');
    expect(noticeKind({ rev: LEGAL_REV, version: LEGAL_VERSION, at: '' })).toBe('none');
    expect(noticeKind({ rev: LEGAL_REV, version: LEGAL_VERSION, at: '' }, LEGAL_REV + 1)).toBe('updated');
    expect(noticeKind({ rev: LEGAL_REV + 1, version: '2.0', at: '' })).toBe('none');
  });

  it('first run: «Create wallet» and «Import» stay disabled until the box is ticked, and accepting comes first', () => {
    const src = readFileSync('src/ui/popup/Onboarding.tsx', 'utf8');
    expect(src).toMatch(/useState\(false\)/);
    expect(src).toMatch(/<LegalConsent checked=\{agreed\}/);
    expect(src.match(/disabled=\{!agreed \|\| busy\}/g)?.length).toBe(2);
    expect(src).toMatch(/await acceptCurrent\(\); setMode\(m\)/);
  });

  it('texts: the same keys in both languages, the link placeholders kept', () => {
    for (const k of ['legal.consent', 'legal.noticeFirst', 'legal.noticeUpdated'] as const) {
      for (const d of [ru, en]) {
        expect(d[k]).toContain('{terms}');
        expect(d[k]).toContain('{privacy}');
      }
    }
  });

  it('Settings shows «About the wallet»; the main screen shows the notice', () => {
    expect(readFileSync('src/ui/popup/Settings.tsx', 'utf8')).toMatch(/<AboutCard /);
    expect(readFileSync('src/ui/popup/main.tsx', 'utf8')).toMatch(/<LegalNotice \/>/);
  });
});
