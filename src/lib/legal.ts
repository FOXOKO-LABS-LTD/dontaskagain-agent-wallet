// Terms of Use, Privacy Policy, Cookie Policy (0.3.21). The documents live on the site, in English only, whatever the
// interface language. First run: an unticked box «I accept the Terms of Use and have read the Privacy Policy» before
// «Create wallet» / «Import» (the same pattern as the leading self-custody wallets: a clear affirmative action, the
// accepted version kept). A new version of the documents (LEGAL_REV + 1) is announced once on the main screen; the
// notice never blocks the wallet (keys, phrase export and signing stay available). The accepted version lives in
// chrome.storage.local (`legal_accepted`), never in the vault; «Delete wallet» clears it with the rest.

export const LEGAL_BASE = 'https://dontaskagain.xyz';
/** Raise LEGAL_REV (and LEGAL_VERSION / LEGAL_DATE) only for a material change of the Terms or the Privacy Policy. */
export const LEGAL_REV = 4; // 0.3.26: documents 1.3 (Privacy: the extension reaches the CoW Protocol API and LayerZero Scan itself, Chainlink through the public RPCs; the package asks CoW for preview quotes)
export const LEGAL_VERSION = '1.3';
export const LEGAL_DATE = '2026-11-29';
export const LEGAL_KEY = 'legal_accepted';
export const SOURCE_URL = 'https://github.com/FOXOKO-LABS-LTD/dontaskagain-agent-wallet';
export const LICENSE_URL = 'https://www.apache.org/licenses/LICENSE-2.0';

export type LegalDoc = 'terms' | 'privacy' | 'cookies';
export interface LegalAccepted { rev: number; version: string; at: string }

/** https://dontaskagain.xyz/<doc>/ — English for every interface language. */
export const legalUrl = (doc: LegalDoc): string => `${LEGAL_BASE}/${doc}/`;

const chromeApi = (): any => (typeof chrome !== 'undefined' ? chrome : undefined);

function norm(v: unknown): LegalAccepted | null {
  const x = v as Partial<LegalAccepted> | null | undefined;
  if (!x || typeof x !== 'object' || !Number.isInteger(x.rev) || (x.rev as number) < 1) return null;
  return { rev: x.rev as number, version: String(x.version ?? ''), at: String(x.at ?? '') };
}

export async function getAccepted(): Promise<LegalAccepted | null> {
  try { const got = await chromeApi()?.storage?.local?.get?.(LEGAL_KEY); return norm(got?.[LEGAL_KEY]); } catch { return null; }
}

/** The human accepted the current version (the first-run box, or the notice of a new version). */
export async function acceptCurrent(now: Date = new Date()): Promise<LegalAccepted> {
  const v: LegalAccepted = { rev: LEGAL_REV, version: LEGAL_VERSION, at: now.toISOString() };
  await chromeApi()?.storage?.local?.set?.({ [LEGAL_KEY]: v });
  return v;
}

/** 'none' — nothing to show; 'first' — a wallet made before the documents existed; 'updated' — an older version accepted. */
export function noticeKind(acc: LegalAccepted | null, rev: number = LEGAL_REV): 'none' | 'first' | 'updated' {
  if (!acc) return 'first';
  return acc.rev < rev ? 'updated' : 'none';
}
