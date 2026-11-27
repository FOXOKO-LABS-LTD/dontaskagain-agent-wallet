// CoW Protocol GPv2 order: EIP-712 hashing by our own code (no CoW SDK; checked against the on-chain
// GPv2Settlement.domainSeparator() of every network and against viem's hashTypedData in the tests), the order uid
// (digest ‖ owner ‖ validTo) and the 65-byte r‖s‖v signature of the digest. EthFlow orders (native coin sold by a
// transaction) are the same GPv2 order with sellToken = the wrapped native coin, validTo = 0xffffffff and the EthFlow
// contract as the owner.
import { keccak_256 } from '@noble/hashes/sha3.js';
import { getAddress, recoverAddress, type Hex } from 'viem';
import { sign } from 'viem/accounts';
import { bytesToHex, concatBytes, hexToBytes, utf8 } from '../bytes';
import cfg from '../../config/swap_evm.json';

export const ORDER_TYPE = 'Order(address sellToken,address buyToken,address receiver,uint256 sellAmount,uint256 buyAmount,uint32 validTo,bytes32 appData,uint256 feeAmount,string kind,bool partiallyFillable,string sellTokenBalance,string buyTokenBalance)';
const DOMAIN_TYPE = 'EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)';
export const ETH_FLOW_VALID_TO = 0xffffffff;

/** The order exactly as it is signed (amounts as decimal strings of base units). */
export interface CowOrder {
  sellToken: `0x${string}`; buyToken: `0x${string}`; receiver: `0x${string}`;
  sellAmount: string; buyAmount: string; validTo: number; appData: Hex; feeAmount: string;
  kind: 'sell'; partiallyFillable: false; sellTokenBalance: 'erc20'; buyTokenBalance: 'erc20';
}
export interface CowDomain { name: string; version: string; chainId: number; verifyingContract: `0x${string}` }

const k = (b: Uint8Array) => keccak_256(b);
const hx = (b: Uint8Array): Hex => `0x${bytesToHex(b)}`;
const word = (n: bigint): Uint8Array => {
  if (n < 0n || n >= 1n << 256n) throw new Error('INTENT_MISMATCH: uint256 out of range');
  return hexToBytes(n.toString(16).padStart(64, '0'));
};
const addrWord = (a: string): Uint8Array => {
  if (!/^0x[0-9a-fA-F]{40}$/.test(a)) throw new Error('INTENT_MISMATCH: address');
  return hexToBytes(a.slice(2).toLowerCase().padStart(64, '0'));
};
const b32 = (h: string): Uint8Array => {
  if (!/^0x[0-9a-fA-F]{64}$/.test(h)) throw new Error('INTENT_MISMATCH: bytes32');
  return hexToBytes(h.slice(2));
};
const uint = (s: string, field: string): bigint => {
  if (!/^\d{1,78}$/.test(String(s))) throw new Error(`INTENT_MISMATCH: ${field}`);
  return BigInt(s);
};

export const ORDER_TYPE_HASH: Hex = hx(k(utf8(ORDER_TYPE)));

export function cowDomain(chainId: number): CowDomain {
  return { name: cfg.cow.domain.name, version: cfg.cow.domain.version, chainId, verifyingContract: getAddress(cfg.cow.settlement) };
}

export function domainSeparator(d: CowDomain): Hex {
  return hx(k(concatBytes(k(utf8(DOMAIN_TYPE)), k(utf8(d.name)), k(utf8(d.version)), word(BigInt(d.chainId)), addrWord(d.verifyingContract))));
}

export function orderStructHash(o: CowOrder): Hex {
  if (!Number.isInteger(o.validTo) || o.validTo < 0 || o.validTo > ETH_FLOW_VALID_TO) throw new Error('INTENT_MISMATCH: validTo');
  return hx(k(concatBytes(
    hexToBytes(ORDER_TYPE_HASH.slice(2)), addrWord(o.sellToken), addrWord(o.buyToken), addrWord(o.receiver),
    word(uint(o.sellAmount, 'sellAmount')), word(uint(o.buyAmount, 'buyAmount')), word(BigInt(o.validTo)), b32(o.appData),
    word(uint(o.feeAmount, 'feeAmount')), k(utf8(o.kind)), word(o.partiallyFillable ? 1n : 0n), k(utf8(o.sellTokenBalance)), k(utf8(o.buyTokenBalance)),
  )));
}

/** keccak256(0x1901 ‖ domainSeparator ‖ structHash) — what the owner signs. */
export function orderDigest(o: CowOrder, d: CowDomain): Hex {
  return hx(k(concatBytes(new Uint8Array([0x19, 0x01]), b32(domainSeparator(d)), b32(orderStructHash(o)))));
}

/** uid = digest(32) ‖ owner(20) ‖ validTo(4) — 56 bytes, lower-case hex. */
export function orderUid(digest: Hex, owner: string, validTo: number): Hex {
  if (!/^0x[0-9a-fA-F]{64}$/.test(digest) || !/^0x[0-9a-fA-F]{40}$/.test(owner)) throw new Error('INTENT_MISMATCH: uid parts');
  return `0x${digest.slice(2).toLowerCase()}${owner.slice(2).toLowerCase()}${validTo.toString(16).padStart(8, '0')}` as Hex;
}

export function parseUid(uid: string): { digest: Hex; owner: `0x${string}`; validTo: number } {
  if (!/^0x[0-9a-fA-F]{112}$/.test(uid)) throw new Error('INTENT_MISMATCH: uid');
  return { digest: `0x${uid.slice(2, 66)}` as Hex, owner: getAddress(`0x${uid.slice(66, 106)}`), validTo: parseInt(uid.slice(106), 16) };
}

/** EIP-712 signature of the digest, 65 bytes r‖s‖v (v = 27/28) — the eip712 scheme of the order book. */
export async function signOrderDigest(digest: Hex, key: Hex): Promise<Hex> {
  return (await sign({ hash: digest, privateKey: key, to: 'hex' })) as Hex;
}

export async function recoverOrderSigner(digest: Hex, signature: Hex): Promise<`0x${string}`> {
  if (!/^0x[0-9a-fA-F]{130}$/.test(signature)) throw new Error('INTENT_MISMATCH: signature length');
  return getAddress(await recoverAddress({ hash: digest, signature }));
}

/** The order as the API and the agent see it (checksummed addresses). */
export const orderJson = (o: CowOrder) => ({ ...o, sellToken: getAddress(o.sellToken), buyToken: getAddress(o.buyToken), receiver: getAddress(o.receiver) });
