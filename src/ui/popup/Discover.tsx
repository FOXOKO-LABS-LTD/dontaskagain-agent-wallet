// 0.3.16: the addresses of a phrase (account discovery).
//  /discover/<seed_id>  — after a phrase is imported (onboarding or «Import a phrase»), and from «Phrases» → «Find
//                          addresses»: the encrypted profile of the phrase is read first (accounts come back with their
//                          names), then the wallet walks the phrase's addresses (standard path and Ledger Live's,
//                          until 20 unused in a row) and lists the used ones with their balances; the human ticks
//                          which to keep.
//  <AddressPicks>        — «Add account» from a phrase: the next free addresses and the used ones not added yet.
// 0.3.20: both screens are one list (<PickList>) with ticks on several addresses and a name field on each ticked one:
// the name the phrase's synced profile has for the address, else a friendly one (0.3.29: «Yellow Shark», unique in the
// wallet; was «Account N» / «Ledger N»); found
// (used) addresses are ticked at once; on «Add account» the first free one is ticked when nothing was found.
import { useEffect, useRef, useState } from 'react';
import type { DiscoveryView, StatusView } from '../../shared/api';
import type { Candidate } from '../../lib/wallet/discovery';
import { shortAddr } from '../../lib/similar';
import { evmNet, shortName } from '../../lib/evm/networks';
import { Avatar } from '../common/Avatar';
import { I } from '../common/icons';
import { Err, api, useAsync } from '../common/ui';
import type { ScreenProps } from './screen';
import { getLang, t } from '../../i18n';
import { friendlyName } from '../../lib/names';

type Cand = DiscoveryView['candidates'][number];
const slot = (c: Pick<Candidate, 'scheme' | 'index'>) => `${c.scheme}/${c.index}`;

/** Start a scan and follow it until it ends (polling keeps the worker awake for the long ones). */
export function useDiscovery(seedId: string | undefined, mode: 'import' | 'add', run = true): { v: DiscoveryView | null; err: string; restart: () => void } {
  const [v, setV] = useState<DiscoveryView | null>(null);
  const [err, setErr] = useState('');
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!seedId || !run) return;
    let stop = false, id = '';
    let tm: ReturnType<typeof setTimeout> | undefined;
    setV(null); setErr('');
    const poll = async () => {
      if (stop) return;
      try {
        const x = await api<DiscoveryView>({ cmd: 'discoverStatus', id });
        if (stop) return;
        setV(x);
        if (x.state === 'running') tm = setTimeout(poll, 700);
        else if (x.state === 'error') setErr(x.error ?? 'error');
      } catch (e) { if (!stop) setErr((e as Error).message); }
    };
    api<DiscoveryView>({ cmd: 'discoverStart', seed_id: seedId, mode }).then((x) => { if (stop) return; id = x.id; setV(x); tm = setTimeout(poll, 400); }).catch((e) => { if (!stop) setErr((e as Error).message); });
    return () => { stop = true; if (tm) clearTimeout(tm); if (id) void api({ cmd: 'discoverStop', id }).catch(() => {}); };
  }, [seedId, mode, run, n]);
  return { v, err, restart: () => setN((x) => x + 1) };
}

const nz = (x?: string) => !!x && /[1-9]/.test(x);
const trimNum = (x: string) => (x.includes('.') ? x.replace(/0+$/, '').replace(/\.$/, '') : x);

/** Balances and signs of use of one address pair, in short chips. */
function ActivityLine({ c }: { c: Cand }) {
  const a = c.activity;
  if (!a) return null;
  const chips: string[] = [];
  if (a.tron) {
    if (nz(a.tron.trx)) chips.push(`${trimNum(a.tron.trx)} TRX`);
    if (nz(a.tron.usdt)) chips.push(`${trimNum(a.tron.usdt)} USDT · TRON`);
    if (a.tron.activated && !nz(a.tron.trx) && !nz(a.tron.usdt)) chips.push(t('disc.tronActivated'));
  }
  for (const [net, row] of Object.entries(a.evm ?? {})) {
    if (!row) continue;
    const name = shortName(net);
    if (nz(row.native)) chips.push(`${trimNum(row.native)} ${evmNet(net)?.native.symbol ?? ''} · ${name}`);
    for (const [sym, v] of Object.entries(row.tokens)) if (nz(v)) chips.push(`${trimNum(v)} ${sym} · ${name}`);
    if ((row.nonce ?? 0) > 0) chips.push(t('disc.txCount', { n: row.nonce!, net: name }));
  }
  return (
    <div className="disc-chips">
      {chips.length ? chips.slice(0, 6).map((x) => <span key={x} className="badge">{x}</span>) : <span className="small muted">{t('disc.empty')}</span>}
      {chips.length > 6 && <span className="small muted">+{chips.length - 6}</span>}
      {c.partial && <span className="badge warn">{t('disc.partial')}</span>}
    </div>
  );
}

type Named = Pick<Cand, 'scheme' | 'index' | 'profile_name'> & { tron?: string; evm?: string };
/** 0.3.29: a friendly name in the UI language («colour + animal», lib/names), not one the wallet already has. */
const defaultName = (c: Named, taken: Iterable<string> = []) => friendlyName(c.tron ?? c.evm ?? `${c.scheme}/${c.index}`, getLang(), taken);
/** 0.3.20: the name an address gets when ticked — the synced profile's, else the default one. */
export const nameFor = (c: Named, taken: Iterable<string> = []) => c.profile_name?.trim() || defaultName(c, taken);

/**
 * 0.3.20: what is ticked when the list is ready (slot → name). Used addresses not in the wallet — always; on «Add
 * account» (`firstFree`) the first free address of the standard path when nothing was found (what the button always
 * added). Addresses already in the wallet — never.
 */
export function defaultPicks(list: (Named & Pick<Cand, 'used' | 'exists'>)[], firstFree: boolean, taken: string[] = []): Record<string, string> {
  const open = list.filter((c) => c.exists === undefined);
  const found = open.filter((c) => c.used);
  const pick = found.length || !firstFree ? found : [open.find((c) => c.scheme === 'std' && !c.used) ?? open[0]].filter(Boolean) as typeof open;
  const names = [...taken, ...list.map((c) => c.exists ?? '').filter(Boolean)];
  return Object.fromEntries(pick.map((c) => { const n = nameFor(c, names); names.push(n); return [slot(c), n]; }));
}

/** The ticked addresses as discoverAdd picks (only the ones not in the wallet, names trimmed). */
export function picksOf(list: Cand[], sel: Record<string, string>): { scheme: Candidate['scheme']; index: number; name: string }[] {
  return list.filter((c) => sel[slot(c)] !== undefined && c.exists === undefined).map((c) => ({ scheme: c.scheme, index: c.index, name: sel[slot(c)].trim() }));
}

/** One address pair of the phrase: index, scheme, paths, addresses, balances; a tick and a name. */
function Row({ c, on, toggle, name, setName, tone, gamut }: { c: Cand; on: boolean; toggle?: () => void; name?: string; setName?: (s: string) => void; tone?: string; gamut?: number }) {
  const exists = c.exists !== undefined;
  return (
    <div className={`disc-item ${on ? 'on' : ''} ${exists ? 'exists' : ''}`} onClick={() => !exists && toggle?.()}>
      <input type="checkbox" checked={on || exists} disabled={exists} onChange={() => toggle?.()} onClick={(e) => e.stopPropagation()} aria-label={nameFor(c)} />
      <Avatar addr={c.tron} tone={tone} gamut={gamut} size={28} />
      <div className="who">
        <b>
          {exists ? c.exists : nameFor(c)}
          {c.scheme === 'ledger_live' && <span className="badge info">Ledger Live</span>}
          {!exists && c.profile_name && <span className="badge">{t('disc.fromProfile')}</span>}
          {exists ? <span className="badge ink">{t('disc.inWallet')}</span> : c.used ? <span className="badge ok">{t('disc.used')}</span> : c.activity ? <span className="badge">{t('disc.fresh')}</span> : null}
        </b>
        <div className="short muted">{shortAddr(c.tron)} · {shortAddr(c.evm)}</div>
        <div className="disc-path mono">{c.paths.tron} · {c.paths.evm}</div>
        <ActivityLine c={c} />
        {on && !exists && setName && (
          <label className="field disc-name" onClick={(e) => e.stopPropagation()}><span>{t('phrase.accName')}</span><input value={name ?? ''} maxLength={32} onChange={(e) => setName(e.target.value)} /></label>
        )}
      </div>
    </div>
  );
}

function ReadsNote({ v }: { v: DiscoveryView | null }) {
  if (!v) return null;
  if (v.reads === 'none') return <div className="plate warn small">{t('disc.noReads')}</div>;
  return <p className="small muted" style={{ margin: '6px 0' }}><I.eye size={12} /> {v.reads === 'direct' ? t('disc.privacyDirect') : t('disc.privacySigner')}</p>;
}

function Progress({ v }: { v: DiscoveryView | null }) {
  if (!v || v.state !== 'running') return null;
  return (
    <div className="disc-progress" role="status">
      <span className="spin" aria-hidden />
      <span>{t('disc.checking', { n: v.progress.checked, found: v.progress.found, scheme: v.progress.scheme === 'std' ? t('disc.schemeStd') : 'Ledger Live' })}</span>
    </div>
  );
}

function Ended({ v }: { v: DiscoveryView | null }) {
  if (!v || v.state !== 'done') return null;
  return <>
    {v.stopped === 'limit' && <div className="plate warn small">{t('disc.stoppedLimit')}</div>}
    {v.stopped === 'max' && <div className="plate info small">{t('disc.stoppedMax')}</div>}
    {v.partial && <div className="plate warn small">{t('disc.partialAll')}</div>}
    {v.reads !== 'none' && <p className="small muted" style={{ margin: '4px 0 0' }}>{t('disc.summary', { n: v.total, calls: v.calls })}</p>}
  </>;
}

/** The profile of the phrase on the Signer: read before the scan (accounts come back with their names). */
function useRestore(st: StatusView, seedId: string | undefined): { state: 'wait' | 'done'; text: string; tone: 'ok' | 'info' | 'warn' | '' } {
  const [r, setR] = useState<{ state: 'wait' | 'done'; text: string; tone: 'ok' | 'info' | 'warn' | '' }>({ state: 'wait', text: '', tone: '' });
  const asked = useRef(false);
  const ready = st.profile?.server !== 'unknown' || !st.signer.signed_in;
  useEffect(() => {
    if (!seedId || asked.current || !ready) return;
    asked.current = true;
    if (st.profile?.enabled === false) { setR({ state: 'done', text: t('disc.profileOff'), tone: '' }); return; }
    if (st.profile?.server !== 'yes' || !st.signer.signed_in) { setR({ state: 'done', text: t('disc.profileLater'), tone: 'info' }); return; }
    api<{ state: string; applied?: { created: number; renamed: number } }>({ cmd: 'profileSyncSeed', seed_id: seedId }).then((x) => {
      const n = (x.applied?.created ?? 0) + (x.applied?.renamed ?? 0);
      if (x.state === 'rollback') setR({ state: 'done', text: t('prof.rollback'), tone: 'warn' });
      else if (x.state === 'deleted') setR({ state: 'done', text: t('prof.deletedElsewhere'), tone: 'warn' });
      else if (n > 0) setR({ state: 'done', text: t('disc.restored', { n: x.applied?.created ?? 0 }), tone: 'ok' });
      else setR({ state: 'done', text: '', tone: '' });
    }).catch((e) => setR({ state: 'done', text: t('disc.profileFailed', { msg: (e as Error).message }), tone: 'warn' }));
  }, [seedId, ready]); // eslint-disable-line react-hooks/exhaustive-deps
  // a status that never says the Signer's capability (no connection at all): go on after a few seconds
  useEffect(() => { const tm = setTimeout(() => { if (!asked.current) { asked.current = true; setR({ state: 'done', text: t('disc.profileLater'), tone: 'info' }); } }, 4000); return () => clearTimeout(tm); }, []);
  return r;
}

/**
 * 0.3.20: the list both screens show — ticks on several addresses, a name on each ticked one; the ticks are set once
 * when the scan ends (defaultPicks), then they are the human's.
 */
export function usePicks(v: DiscoveryView | null, firstFree: boolean, taken: string[] = []): { list: Cand[]; sel: Record<string, string>; setSel: (f: (x: Record<string, string>) => Record<string, string>) => void; chosen: ReturnType<typeof picksOf>; okNames: boolean; taken: string[] } {
  const [sel, setSelState] = useState<Record<string, string>>({}); // slot → name
  const inited = useRef(false);
  // 0.3.30: on «Add account» the first free address is ticked at once (the scan still reads balances); when the scan
  // ends, the ticks are set again from its result — unless the human has already changed them
  const early = useRef(false);
  const touched = useRef(false);
  useEffect(() => {
    if (!v) { inited.current = false; early.current = false; touched.current = false; return; } // «Check again»: a new scan sets the ticks again
    if (inited.current) return;
    if (v.state !== 'done') {
      if (firstFree && !early.current && !touched.current && v.candidates.some((c) => c.exists === undefined)) { early.current = true; setSelState(defaultPicks(v.candidates, true, taken)); }
      return;
    }
    inited.current = true;
    if (!touched.current) setSelState(defaultPicks(v.candidates, firstFree, taken));
  }, [v]); // eslint-disable-line react-hooks/exhaustive-deps
  const setSel = (f: (x: Record<string, string>) => Record<string, string>) => { touched.current = true; setSelState(f); };
  const list = v?.candidates ?? [];
  const chosen = picksOf(list, sel);
  return { list, sel, setSel, chosen, okNames: chosen.every((c) => c.name.length > 0), taken };
}

export function PickList({ list, sel, setSel, taken = [], tone, gamut }: { list: Cand[]; sel: Record<string, string>; setSel: (f: (x: Record<string, string>) => Record<string, string>) => void; taken?: string[]; /** 0.3.30: the phrase's avatar tone */ tone?: string; gamut?: number }) {
  return (
    <div className="list disc-list">
      {list.map((c) => {
        const k = slot(c);
        return <Row key={k} c={c} tone={tone} gamut={gamut} on={sel[k] !== undefined} name={sel[k]}
          toggle={() => setSel((x) => { const y = { ...x }; if (y[k] !== undefined) delete y[k]; else y[k] = nameFor(c, [...taken, ...Object.values(y)]); return y; })}
          setName={(n) => setSel((x) => ({ ...x, [k]: n }))} />;
      })}
    </div>
  );
}

export function DiscoverScreen({ st, nav, path, pick }: ScreenProps & { path: string; pick: (id: string) => void }) {
  const seedId = path.split('/')[2];
  const seed = st.seeds.find((s) => s.id === seedId);
  const restore = useRestore(st, seed?.id);
  const { v, err, restart } = useDiscovery(seed?.id, 'import', restore.state === 'done');
  const { list, sel, setSel, chosen, okNames } = usePicks(v, false, st.accounts.map((a) => a.name));
  const { busy, err: addErr, run } = useAsync();
  if (!seed) return <div className="screen"><div className="empty">{t('acc.noSeeds')}</div></div>;
  const add = () => void run(async () => {
    const r = await api<{ added: string[] }>({ cmd: 'discoverAdd', seed_id: seed.id, picks: chosen });
    if (r.added[0]) pick(r.added[0]);
    nav('/accounts');
  });
  return (
    <div className="screen">
      <div className="card">
        <h2 style={{ marginTop: 0 }}>{t('disc.title', { name: seed.name })}</h2>
        <p className="small muted" style={{ marginTop: 0 }}>{t('disc.intro')}</p>
        {restore.state === 'wait' && <div className="disc-progress" role="status"><span className="spin" aria-hidden /><span>{t('disc.profileReading')}</span></div>}
        {restore.text && <div className={`plate small ${restore.tone}`}>{restore.text}</div>}
        <ReadsNote v={v} />
        {v?.state === 'done' && v.reads === 'none' && <button className="btn sm" onClick={restart}><I.refresh size={12} /> {t('disc.retry')}</button>}
        <Progress v={v} />
        <Err msg={err} />
        {v?.state === 'done' && !list.some((c) => c.used && c.exists === undefined) && v.reads !== 'none' && <div className="plate info small">{t('disc.nothingFound')}</div>}
        <PickList list={list} sel={sel} setSel={setSel} taken={st.accounts.map((a) => a.name)} tone={seed.tone} gamut={seed.gamut} />
        <Ended v={v} />
        <Err msg={addErr} />
        <div className="actions">
          <button className="btn" disabled={busy} onClick={() => nav('/accounts')}>{chosen.length ? t('disc.skip') : t('disc.done')}</button>
          <span className="grow" />
          <button className="btn primary" disabled={busy || !chosen.length || !okNames} onClick={add}>{busy ? t('acc.creating') : chosen.length ? t('disc.addAccounts', { n: chosen.length }) : t('disc.addPick')}</button>
        </div>
      </div>
    </div>
  );
}

/**
 * 0.3.20: «Add account» reads the phrase's profile first (quietly, a few seconds at most), so names synced from another
 * device are offered and accounts already restored by it show as «in the wallet».
 */
export function useProfileFirst(st: StatusView, seedId: string | undefined): boolean {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    setReady(false);
    if (!seedId) return;
    if (st.profile?.enabled === false || st.profile?.server !== 'yes' || !st.signer.signed_in) { setReady(true); return; }
    let stop = false;
    const tm = setTimeout(() => { if (!stop) setReady(true); }, 4000);
    api({ cmd: 'profileSyncSeed', seed_id: seedId }).catch(() => {}).finally(() => { if (!stop) { clearTimeout(tm); setReady(true); } });
    return () => { stop = true; clearTimeout(tm); };
  }, [seedId]); // eslint-disable-line react-hooks/exhaustive-deps
  return ready;
}

/**
 * «Add account» from a phrase (0.3.20: several at once): the next free addresses and the used ones not in the wallet,
 * ticks and names; the parent adds what is ticked with one discoverAdd.
 */
export function AddressPicks({ v, err, restart, picks, tone, gamut }: { v: DiscoveryView | null; err: string; restart: () => void; picks: ReturnType<typeof usePicks>; tone?: string; gamut?: number }) {
  const list = picks.list.filter((c) => c.exists === undefined);
  return (
    <div className="card flat preview">
      <h3 style={{ marginTop: 0 }}>{t('disc.pickTitle')}</h3>
      <p className="small muted" style={{ margin: '0 0 6px' }}>{t('disc.pickHint')}</p>
      <ReadsNote v={v} />
      <Progress v={v} />
      <Err msg={err} />
      <PickList list={list} sel={picks.sel} setSel={picks.setSel} taken={picks.taken} tone={tone} gamut={gamut} />
      {v?.state === 'done' && list.some((c) => c.used) && <p className="small muted" style={{ margin: '6px 0 0' }}>{t('disc.pickUsedHint')}</p>}
      {v?.state === 'done' && v.reads === 'none' && <button className="btn sm" onClick={restart}><I.refresh size={12} /> {t('disc.retry')}</button>}
      <Ended v={v} />
    </div>
  );
}
