// 0.3.27: read-only live check — Multicall3 is deployed in every served network, and one aggregate gives the same
// balances as single reads. Public RPCs of src/config/e2e.json; the addresses are public contracts / exchange wallets.
// Run: npx tsx scripts/check-multicall-live.ts   (or vitest: AW_LIVE_MULTICALL=1 npx vitest run test/multicall-live.test.ts)
import e2e from '../src/config/e2e.json';
import { servedNets } from '../src/lib/evm/networks';
import { MULTICALL3, readBalances, resetMulticallMemo } from '../src/lib/evm/multicall';
import { DirectEvmReader } from '../src/lib/e2e/reads';

const OWNERS = ['0xF977814e90dA44bFA03b6295A0616a897441aceC', '0x28C6c06298d514Db089934071355E5743bf21d60', '0x0000000000000000000000000000000000000001'];
export async function main(): Promise<string[]> {
  const rpcs = (id: number) => [(e2e as any).evm_rpc[String(id)], ...((e2e as any).evm_rpc_fallback?.[String(id)] ?? [])].filter(Boolean);
  const r = new DirectEvmReader(rpcs);
  const out: string[] = [];
  for (const n of servedNets()) {
    const code = await r.rpc<string>(n.chain_id, 'eth_getCode', [MULTICALL3, 'latest']);
    const head = await r.rpc<string>(n.chain_id, 'eth_blockNumber', []);
    // both reads at the same block: a pinned block tag
    const pinned = { rpc: (c: number, m: string, p: unknown[]) => r.rpc(c, m, p.map((x) => (x === 'latest' ? head : x))) };
    resetMulticallMemo();
    const a = await readBalances(pinned, n.chain_id, OWNERS, n.tokens);
    const b = await readBalances({ rpc: (c, m, p) => (m === 'eth_call' && (p[0] as any).to === MULTICALL3 ? Promise.reject(new Error('off')) : pinned.rpc(c, m, p)) }, n.chain_id, OWNERS, n.tokens);
    const same = JSON.stringify(a.rows, (_, v) => (typeof v === 'bigint' ? v.toString() : v)) === JSON.stringify(b.rows, (_, v) => (typeof v === 'bigint' ? v.toString() : v));
    out.push(`${n.network} ${n.name}: code ${code.length > 2 ? `${(code.length - 2) / 2} bytes` : 'NONE'}, block ${Number(head)}, via ${a.via}/${b.via}, equal=${same}, owner0 native=${a.rows[0].native} tokens=${a.rows[0].tokens.join('/')}`);
  }
  return out;
}
if (process.argv[1]?.endsWith('check-multicall-live.ts')) main().then((l) => console.log(l.join('\n')), (e) => { console.error(e); process.exit(1); });
