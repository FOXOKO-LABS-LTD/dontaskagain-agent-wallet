// Package C: «Move USDT between networks» through USDT0 (LayerZero OFT) and the Legacy Mesh — from, to (Ethereum,
// Arbitrum, Optimism, Polygon, TRON; always this same account), amount, a live line (what arrives, LayerZero fee,
// time) → the sign window (Usdt0Review: approve? + send with one button) → own.bridge. The credit is LayerZero's.
import { useEffect, useState } from 'react';
import type { PreparedView } from '../../shared/api';
import { USDT0_NETWORKS, routeOf } from '../../lib/usdt0/config';
import { fmtAmount } from '../../lib/portfolio';
import { Review } from '../common/Review';
import { eta, netName } from '../common/EvmReview';
import { NetLabel } from '../common/Logo';
import { I } from '../common/icons';
import { Err, api, useAsync, useBalances } from '../common/ui';
import type { ScreenProps } from './screen';
import { t } from '../../i18n';

type Quote = { ok: boolean; code?: string; message?: string; detail?: any; min_receive?: string; native_fee?: string; native_symbol?: string; native_fee_usd?: string | null; eta_sec?: number };

export function AssetPick({ asset, onAsset }: { asset: 'USDC' | 'USDT'; onAsset: (a: 'USDC' | 'USDT') => void }) {
  return (
    <div className="field"><span>{t('u0.asset')}</span><div className="row">
      <button type="button" className={`btn sm ${asset === 'USDC' ? 'primary' : ''}`} onClick={() => onAsset('USDC')}>{t('u0.formUsdc')}</button>
      <button type="button" className={`btn sm ${asset === 'USDT' ? 'primary' : ''}`} onClick={() => onAsset('USDT')}>{t('u0.formUsdt')}</button></div></div>
  );
}

const routeErr = (from: string, to: string): string | null => { try { routeOf(from, to); return null; } catch (e) { return (e as Error).message.replace(/^[A-Z_]+: /, ''); } };

export function Usdt0Bridge({ st, account, nav, onAsset }: Pick<ScreenProps, 'st' | 'account' | 'nav'> & { onAsset: (a: 'USDC' | 'USDT') => void }) {
  const bal = useBalances([account.id], [st.signer.signed_in])[account.id];
  const [from, setFrom] = useState('evm:42161');
  const [to, setTo] = useState('evm:10');
  const [amount, setAmount] = useState('');
  const [q, setQ] = useState<Quote | null>(null);
  const [view, setView] = useState<PreparedView | null>(null);
  const { busy, err, setErr, run } = useAsync();
  const amt = amount.trim().replace(',', '.');
  const amtOk = /^\d+(\.\d{1,6})?$/.test(amt) && Number(amt) > 0;
  const have = from === 'tron' ? bal?.tron?.USDT : bal?.evm?.[from]?.USDT;
  const noRoute = from === to ? null : routeErr(from, to);

  useEffect(() => {
    setQ(null);
    if (!amtOk || !st.signer.signed_in || from === to || noRoute) return;
    let stop = false;
    const load = () => api<Quote>({ cmd: 'usdt0Quote', account_id: account.id, from_network: from, to_network: to, amount: amt })
      .then((x) => { if (!stop) setQ(x); }).catch((e) => { if (!stop) setQ({ ok: false, code: 'ERROR', message: (e as Error).message }); });
    const tm = setTimeout(load, 400);
    const iv = setInterval(() => { if (document.visibilityState === 'visible') load(); }, 30_000); // 0.3.27: was 20 s
    return () => { stop = true; clearTimeout(tm); clearInterval(iv); };
  }, [from, to, amt, st.signer.signed_in, account.id, noRoute]); // eslint-disable-line react-hooks/exhaustive-deps

  if (view) return (
    <div className="screen">
      <Review v={view} busy={busy} onReject={() => setView(null)} onSign={() => void run(async () => {
        const r = await api<{ status: string; view?: PreparedView; request_id?: string }>({ cmd: 'usdt0Sign', key: view.key, build_id: view.build_id });
        if (r.status === 'changed' && r.view) { setView(r.view); setErr(t('bridge.changed')); return; }
        nav(r.request_id ? `/op/${encodeURIComponent(r.request_id)}` : '/history');
      })} />
      <Err msg={err} />
    </div>
  );

  const pick = (label: string, cur: string, set: (x: string) => void, other: string) => (
    <div className="field"><span>{label}</span>
      <div className="netpick">{USDT0_NETWORKS.map((n) => <button type="button" key={n} disabled={n === other} className={`btn sm ${cur === n ? 'primary' : ''}`} onClick={() => set(n)}><NetLabel network={n} name={netName(n)} /></button>)}</div></div>
  );
  return (
    <div className="screen">
      <span className="eyebrow">{account.name} · USDT · USDT0 / LayerZero</span>
      <div style={{ height: 10 }} />
      <form className="card" onSubmit={(e) => { e.preventDefault(); void run(async () => setView(await api<PreparedView>({ cmd: 'usdt0Prepare', account_id: account.id, from_network: from, to_network: to, amount: amt }))); }}>
        <AssetPick asset="USDT" onAsset={onAsset} />
        {pick(t('bridge.from'), from, (x) => { setFrom(x); if (x === to) setTo(from); }, '')}
        <div className="flip" style={{ margin: '-4px 0 4px' }}><button type="button" className="iconbtn" title={t('swap.flip')} onClick={() => { setFrom(to); setTo(from); }}><I.swap size={14} /></button></div>
        {pick(t('bridge.to'), to, setTo, from)}
        <label className="field"><span>{t('u0.amountSend')}</span><input className="mono" style={{ fontSize: 20, fontWeight: 700 }} value={amount} inputMode="decimal" placeholder="0" onChange={(e) => setAmount(e.target.value)} /></label>
        <div className="row between small"><span className="muted">{t('bridge.inNet', { net: netName(from) })} <span className="num">{have !== undefined ? fmtAmount(have) : '…'} USDT</span></span>
          {have && Number(have) > 0 && <button type="button" className="link" onClick={() => setAmount(have)}>{t('send.all')}</button>}</div>
        {noRoute && <div className="plate warn">{noRoute}</div>}
        {q && q.ok && <div className="small"><b>{t('u0.formQuote', { v: q.min_receive ?? '?', fee: q.native_fee ?? '?', sym: q.native_symbol ?? '', usd: q.native_fee_usd ? ` ≈ $${q.native_fee_usd}` : '', eta: eta(q.eta_sec ?? 180) })}</b></div>}
        {q && !q.ok && <div className="plate warn">{q.message} {q.code && <span className="small">({q.code})</span>}</div>}
        <p className="small muted">{t('u0.formNote')}</p>
        <div className="row"><span className="grow" /><button className="btn primary" disabled={busy || !amtOk || from === to || !!noRoute || !st.signer.connected || (!!q && !q.ok)}>{busy ? t('send.building') : t('send.check')}</button></div>
        {!st.signer.connected && <div className="small subtle" style={{ marginTop: 6 }}>{t('bridge.needSigner')}</div>}
        <Err msg={err} />
      </form>
    </div>
  );
}
