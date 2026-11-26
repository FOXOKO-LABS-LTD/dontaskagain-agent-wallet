// 0.3.16: the addresses of a phrase (account discovery).
//  /discover/<seed_id>  — after a phrase is imported (onboarding or «Import a phrase»), and from «Phrases» → «Find
//                          addresses»: the encrypted profile of the phrase is read first (accounts come back with their
//                          names), then the wallet walks the phrase's addresses (standard path and Ledger Live's,
//                          until 20 unused in a row) and lists the used ones with their balances; the human ticks
//                          which to keep.
//  <AddressPicker>       — «Add account» from a phrase: the next free addresses and the used ones not added yet.
import { useEffect, useRef, useState } from 'react';
import type { DiscoveryView, StatusView } from '../../shared/api';
import type { Candidate } from '../../lib/wallet/discovery';
import { shortAddr } from '../../lib/similar';
import { evmNet, shortName } from '../../lib/evm/networks';
import { Identicon } from '../common/Identicon';
import { I } from '../common/icons';
import { Err, api, useAsync } from '../common/ui';
import type { ScreenProps } from './screen';
import { t } from '../../i18n';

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

const defaultName = (c: Pick<Candidate, 'scheme' | 'index'>) => (c.scheme === 'ledger_live' ? t('disc.nameLedger', { n: c.index + 1 }) : t('disc.nameStd', { n: c.index + 1 }));

/** One address pair of the phrase: index, scheme, paths, addresses, balances; a tick (or a radio) and a name. */
function Row({ c, on, toggle, name, setName, radio }: { c: Cand; on: boolean; toggle?: () => void; name?: string; setName?: (s: string) => void; radio?: boolean }) {
  const exists = c.exists !== undefined;
  return (
    <div className={`disc-item ${on ? 'on' : ''} ${exists ? 'exists' : ''}`} onClick={() => !exists && toggle?.()}>
      <input type={radio ? 'radio' : 'checkbox'} checked={on || exists} disabled={exists} onChange={() => toggle?.()} onClick={(e) => e.stopPropagation()} aria-label={defaultName(c)} />
      <Identicon addr={c.tron} size={28} />
      <div className="who">
        <b>
          {exists ? c.exists : defaultName(c)}
          {c.scheme === 'ledger_live' && <span className="badge info">Ledger Live</span>}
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

export function DiscoverScreen({ st, nav, path, pick }: ScreenProps & { path: string; pick: (id: string) => void }) {
  const seedId = path.split('/')[2];
  const seed = st.seeds.find((s) => s.id === seedId);
  const restore = useRestore(st, seed?.id);
  const { v, err, restart } = useDiscovery(seed?.id, 'import', restore.state === 'done');
  const [sel, setSel] = useState<Record<string, string>>({}); // slot → name
  const { busy, err: addErr, run } = useAsync();
  const inited = useRef(false);
  useEffect(() => {
    // found (used, not in the wallet yet) addresses are ticked by default; fresh ones are not
    if (!v || v.state !== 'done' || inited.current) return;
    inited.current = true;
    setSel(Object.fromEntries(v.candidates.filter((c) => c.used && c.exists === undefined).map((c) => [slot(c), defaultName(c)])));
  }, [v]);
  if (!seed) return <div className="screen"><div className="empty">{t('acc.noSeeds')}</div></div>;
  const list = v?.candidates ?? [];
  const chosen = list.filter((c) => sel[slot(c)] !== undefined && c.exists === undefined);
  const okNames = chosen.every((c) => sel[slot(c)].trim().length > 0);
  const add = () => void run(async () => {
    const r = await api<{ added: string[] }>({ cmd: 'discoverAdd', seed_id: seed.id, picks: chosen.map((c) => ({ scheme: c.scheme, index: c.index, name: sel[slot(c)].trim() })) });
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
        <div className="list disc-list">
          {list.map((c) => {
            const k = slot(c);
            return <Row key={k} c={c} on={sel[k] !== undefined} name={sel[k]}
              toggle={() => setSel((x) => { const y = { ...x }; if (y[k] !== undefined) delete y[k]; else y[k] = defaultName(c); return y; })}
              setName={(n) => setSel((x) => ({ ...x, [k]: n }))} />;
          })}
        </div>
        <Ended v={v} />
        <Err msg={addErr} />
        <div className="actions">
          <button className="btn" disabled={busy} onClick={() => nav('/accounts')}>{chosen.length ? t('disc.skip') : t('disc.done')}</button>
          <span className="grow" />
          <button className="btn primary" disabled={busy || !chosen.length || !okNames} onClick={add}>{busy ? t('acc.creating') : chosen.length ? t('disc.add', { n: chosen.length }) : t('disc.addPick')}</button>
        </div>
      </div>
    </div>
  );
}

/** «Add account» from a phrase: one address to choose — the next free ones and the used ones not in the wallet. */
export function AddressPicker({ seedId, value, onChange }: { seedId: string; value: { scheme: Candidate['scheme']; index: number } | null; onChange: (c: { scheme: Candidate['scheme']; index: number } | null) => void }) {
  const { v, err, restart } = useDiscovery(seedId, 'add');
  const list = (v?.candidates ?? []).filter((c) => c.exists === undefined);
  useEffect(() => {
    // default: the first fresh address of the standard path (what «Add account» always did)
    if (v?.state !== 'done' || value) return;
    const first = list.find((c) => c.scheme === 'std' && !c.used) ?? list[0];
    if (first) onChange({ scheme: first.scheme, index: first.index });
  }, [v?.state]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="card flat preview">
      <h3 style={{ marginTop: 0 }}>{t('disc.pickTitle')}</h3>
      <ReadsNote v={v} />
      <Progress v={v} />
      <Err msg={err} />
      <div className="list disc-list">
        {list.map((c) => <Row key={slot(c)} c={c} radio on={!!value && value.scheme === c.scheme && value.index === c.index} toggle={() => onChange({ scheme: c.scheme, index: c.index })} />)}
      </div>
      {v?.state === 'done' && list.some((c) => c.used) && <p className="small muted" style={{ margin: '6px 0 0' }}>{t('disc.pickUsedHint')}</p>}
      {v?.state === 'done' && v.reads === 'none' && <button className="btn sm" onClick={restart}><I.refresh size={12} /> {t('disc.retry')}</button>}
      <Ended v={v} />
    </div>
  );
}
