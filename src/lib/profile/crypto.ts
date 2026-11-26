// 0.3.16: the encrypted wallet profile of one BIP-39 phrase.
// Keys come from the phrase's BIP-39 seed — a separate pair per phrase, never stored:
//   enc  = HKDF-SHA256(seed, salt "daa-profile-1", info "daa-profile-1 enc", 32)   → AES-256-GCM
//   sk   = HKDF-SHA256(seed, salt "daa-profile-1", info "daa-profile-1 sig", 32)   → Ed25519 seed
//   pid  = "prf_" + b64u(sha256("daa-profile-1 id\n" ‖ pub))
// Record: AAD = "daa-profile-1\n" + pid + "\n" + version + "\n" + updated_at; ct = AES-GCM(enc, n, JSON, AAD);
//   sig = Ed25519(sk, "daa-profile-1 put\n" + AAD + "\n" + n + "\n" + b64u(sha256(ct))).
// Delete: sig over "daa-profile-1 delete\n" + pid + "\n" + version + "\n" + at.
// Byte-exact with the Signer (internal/agentwallet/api/profile_test.go TestProfile_Vector).
import { ed25519 } from '@noble/curves/ed25519.js';
import { hkdf } from '@noble/hashes/hkdf.js';
import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToBase64Url, concatBytes, fromUtf8, randomBytes, utf8 } from '../bytes';
import { unb64u } from '../e2e/crypto';

export const PROFILE_V = 'daa-profile-1';
export const PROFILE_MAX_BYTES = 65_536;

export interface ProfileKeys { enc: Uint8Array; sk: Uint8Array; pub: Uint8Array; pid: string }

export interface ProfileRecord { v: string; pid: string; pub: string; version: number; updated_at: string; n: string; ct: string; sig: string; stored_at?: string }

export const b64u = bytesToBase64Url;

export function profileKeys(seed: Uint8Array): ProfileKeys {
  const salt = utf8(PROFILE_V);
  const enc = hkdf(sha256, seed, salt, utf8(`${PROFILE_V} enc`), 32);
  const sk = hkdf(sha256, seed, salt, utf8(`${PROFILE_V} sig`), 32);
  const pub = ed25519.getPublicKey(sk);
  return { enc, sk, pub, pid: profileIdOf(pub) };
}

export const profileIdOf = (pub: Uint8Array): string => 'prf_' + b64u(sha256(concatBytes(utf8(`${PROFILE_V} id\n`), pub)));

export const profileAAD = (pid: string, version: number, updatedAt: string) => `${PROFILE_V}\n${pid}\n${version}\n${updatedAt}`;
export const putText = (pid: string, version: number, updatedAt: string, n: string, ct: Uint8Array) =>
  `${PROFILE_V} put\n${profileAAD(pid, version, updatedAt)}\n${n}\n${b64u(sha256(ct))}`;
export const deleteText = (pid: string, version: number, at: string) => `${PROFILE_V} delete\n${pid}\n${version}\n${at}`;

const buf = (b: Uint8Array) => b as unknown as BufferSource;
async function gcm(op: 'encrypt' | 'decrypt', key: Uint8Array, n: Uint8Array, aad: Uint8Array, data: Uint8Array): Promise<Uint8Array> {
  const k = await globalThis.crypto.subtle.importKey('raw', buf(key), 'AES-GCM', false, [op]);
  return new Uint8Array(await globalThis.crypto.subtle[op]({ name: 'AES-GCM', iv: buf(n), additionalData: buf(aad), tagLength: 128 }, k, buf(data)));
}

/** Seal the profile content at `version`. `nonce` only for the test vector (random otherwise). */
export async function sealProfile(k: ProfileKeys, version: number, updatedAt: string, content: unknown, nonce?: Uint8Array): Promise<ProfileRecord> {
  if (!Number.isSafeInteger(version) || version < 1) throw new Error('PROFILE_BAD_VERSION');
  const n = nonce ?? randomBytes(12);
  const plain = utf8(typeof content === 'string' ? content : JSON.stringify(content));
  const ct = await gcm('encrypt', k.enc, n, utf8(profileAAD(k.pid, version, updatedAt)), plain);
  if (ct.length > PROFILE_MAX_BYTES) throw new Error('PROFILE_TOO_LARGE');
  const nb = b64u(n);
  const sig = ed25519.sign(utf8(putText(k.pid, version, updatedAt, nb, ct)), k.sk);
  return { v: PROFILE_V, pid: k.pid, pub: b64u(k.pub), version, updated_at: updatedAt, n: nb, ct: b64u(ct), sig: b64u(sig) };
}

/**
 * Check and open a record the Signer returned: our id and key, a valid signature of our key over exactly these bytes,
 * then the authenticated decryption (the version and time are inside the AAD — a record cannot be relabelled).
 */
export async function openProfile(k: ProfileKeys, r: ProfileRecord): Promise<unknown> {
  if (!r || r.v !== PROFILE_V || r.pid !== k.pid || r.pub !== b64u(k.pub)) throw new Error('PROFILE_FOREIGN: not this phrase\'s profile');
  if (!Number.isSafeInteger(r.version) || r.version < 1 || typeof r.updated_at !== 'string') throw new Error('PROFILE_BAD_RECORD');
  const ct = unb64u(r.ct), n = unb64u(r.n), sig = unb64u(r.sig);
  if (n.length !== 12 || sig.length !== 64) throw new Error('PROFILE_BAD_RECORD');
  if (!ed25519.verify(sig, utf8(putText(r.pid, r.version, r.updated_at, r.n, ct)), k.pub)) throw new Error('PROFILE_BAD_SIGNATURE');
  let plain: Uint8Array;
  try { plain = await gcm('decrypt', k.enc, n, utf8(profileAAD(r.pid, r.version, r.updated_at)), ct); }
  catch { throw new Error('PROFILE_BAD_CIPHERTEXT'); }
  return JSON.parse(fromUtf8(plain));
}

export function signDelete(k: ProfileKeys, version: number, at: string): { version: number; at: string; sig: string } {
  return { version, at, sig: b64u(ed25519.sign(utf8(deleteText(k.pid, version, at)), k.sk)) };
}

/** A 410 of the Signer is believed only with the phrase's own signed delete. */
export function verifyDeleted(k: ProfileKeys, d: { version?: unknown; at?: unknown; sig?: unknown; pub?: unknown }): boolean {
  try {
    if (d.pub !== b64u(k.pub) || typeof d.at !== 'string' || typeof d.sig !== 'string' || !Number.isSafeInteger(d.version)) return false;
    return ed25519.verify(unb64u(d.sig), utf8(deleteText(k.pid, d.version as number, d.at)), k.pub);
  } catch { return false; }
}
