import { OriginPlate, SignedPlates } from './OriginPlate';
import { CloudBadge, CloudPlate } from './Cloud';
// Sign window of a USDT bridge through USDT0 (package C): from → to (both are your account), what you send and the
// floor of what arrives, the Mesh fee (0.03 %) where there is one, the LayerZero fee in the source's native coin
// (TRX in call_value for TRON), gas / TRON resources (bought through x402, 0 TRX burned), the time, our fee 0, the
// approve of exactly the amount (USDT Ethereum: reset to 0 first), the decoded steps. The credit in the destination
// is done by LayerZero — no second signature.
import type { PreparedView } from '../../shared/api';
import { repeatText } from '../../lib/guard';
import { Addr, Countdown, n } from './ui';
import { useSignGate } from './Review';
import { NextSteps } from './NextSteps';
import { CoinLogo, NetLogo } from './Logo';
import { eta, netName, openRefuel, TxLine } from './EvmReview';
import { StepResources } from './SwapReview';
import { fmtClock, t } from '../../i18n';

type Props = { v: PreparedView; onSign: () => void; onReject?: () => void; busy: boolean };

const mechWord = (m: string) => (m === 'legacy_mesh' ? 'Legacy Mesh' : m === 'adapter' ? 'USDT0 OFT Adapter' : 'USDT0 OFT');

export function Usdt0Review({ v, onSign, onReject, busy }: Props) {
  const gate = useSignGate(`${v.key}:${v.built_at}`);
  const u = v.usdt0;
  const route = u ?? v.usdt0_route;
  const ready = !!(u?.evm?.steps.length || u?.tron?.steps.length);
  const canSign = !v.blocked && ready && gate.armed && !busy;
  const nSteps = (u?.evm?.steps.length ?? u?.tron?.steps.length ?? 0);
  return (
    <div>
      <div className="said">
        <div className="who">
          {v.kind === 'agent' ? <><span className="eyebrow">{t('review.agentEyebrow')}</span><b>{v.agent?.name}</b>{v.agent?.cloud && <CloudBadge />}{!v.agent?.known && <span className="badge warn">{t('review.notInDoc')}</span>}</>
            : <><span className="eyebrow blue">{t('review.youEyebrow')}</span><b>{t('review.noAgent')}</b></>}
          <span className="grow" />
          {v.expires_at && <Countdown until={v.expires_at} />}
        </div>
        {v.kind === 'agent' && (v.reason
          ? <div className="words"><div className="small muted" style={{ fontWeight: 700, fontSize: 10, textTransform: 'uppercase', letterSpacing: '.06em' }}>{t('review.agentWords')}</div>{t('review.reasonQuoted', { reason: v.reason })}</div>
          : <div className="words none">{t('review.noReason')}</div>)}
        {route && <div className="amount"><CoinLogo symbol="USDT" network={route.from_network} size={30} /><span className="big">{route.amount}</span><b>USDT</b><span className="grow" />
          <span className="to"><NetLogo network={route.from_network} size={14} /> {netName(route.from_network)} → <NetLogo network={route.to_network} size={14} /> {netName(route.to_network)}</span></div>}
      </div>

      {u?.fee_big && u.fee_pct && <div className="plate warn" role="alert" data-testid="u0-fee-big" style={{ fontSize: 15, fontWeight: 800, lineHeight: 1.35 }}>{t('u0.feeBig', { pct: u.fee_pct })}<div className="small" style={{ fontWeight: 600, marginTop: 4 }}>{t('u0.feeBigNote', { fee: u.native_fee, sym: u.native_symbol, usd: u.native_fee_usd ?? '?' })}</div></div>}
      <SignedPlates v={v} />
      {v.repeat && <div className="plate repeat">{repeatText(v.repeat)}{t('review.repeatCheck')}</div>}

      <div className="card flat">
        <div className="kv">
          <span className="k">{t('review.account')}</span><span><b>{v.account.name}</b></span>
          <span className="k">{t('review.type')}</span><span>{t('u0.type')}</span>
        </div>
      </div>

      {u && (
        <div className="card">
          <h2>{t('u0.title')} <span className="small muted" style={{ fontWeight: 600 }}>{mechWord(u.mechanism)} · LayerZero</span></h2>
          <div className="kv">
            <span className="k">{t('u0.from')}</span><span><b>{u.from_name}</b> · {t('u0.yourAccount')}<div className="small"><Addr a={u.sender} network={u.from_network} copy /></div></span>
            <span className="k">{t('u0.to')}</span><span><b>{u.to_name}</b> · {t('u0.yourAccount')}<div className="small"><Addr a={u.recipient} network={u.to_network} copy /></div>
              <div className="small muted">{t('u0.sameAccount')}</div></span>
            <span className="k">{t('u0.send')}</span><span className="num" style={{ fontSize: 16, fontWeight: 700 }}>{u.amount} USDT <span className="small muted">{t('evmr.onNet', { net: u.from_name })}{u.usdt_balance !== null ? t('evmr.have', { v: u.usdt_balance }) : ''}</span></span>
            <span className="k">{t('u0.receive')}</span><span className="num" style={{ fontSize: 16, fontWeight: 700 }}>{t('evmr.atLeast', { v: `${u.min_receive} ${u.to_network === 'tron' || u.to_network === 'evm:1' ? 'USDT' : 'USDT0'}` })} <span className="small muted">{t('evmr.onNet', { net: u.to_name })}</span></span>
            <span className="k">{t('u0.meshFee')}</span><span className="num">{u.mechanism === 'legacy_mesh' ? t('u0.meshFeeV', { pct: (u.fee_bps / 100).toFixed(2), v: u.fee_token }) : <span className="muted">{t('u0.noTokenFee')}</span>}</span>
            <span className="k">{t('u0.lzFee')}</span><span><span className="num"><b>{u.native_fee} {u.native_symbol}</b>{u.native_fee_usd ? ` ≈ $${u.native_fee_usd}` : ''}</span>
              <div className={`small ${u.fee_warn ? '' : 'muted'}`} style={u.fee_warn ? { color: 'var(--warn-ink, #8a5a00)', fontWeight: 700 } : undefined}>{u.from_network === 'tron' ? t('u0.lzFeeTron') : t('u0.lzFeeEvm')}{u.fee_warn ? ` ${t('u0.lzFeeWarn')}` : ''}</div>
              <div className="small muted">{t('u0.lzFeeQuoted', { q: u.native_fee_quoted, sym: u.native_symbol, cap: u.lz_fee_cap })}</div></span>
            {u.evm && <><span className="k">{t('evmr.gas')}</span><span className="num">{t('evmr.gasNeedHave', { need: `${u.evm.gas.need_native} ${u.evm.gas.native}`, have: u.evm.gas.have_native })} {u.evm.gas.ok ? <span className="badge ok">{t('evmr.enough')}</span> : <span className="badge bad">{t('evmr.notEnough')}</span>}
              <div className="small muted">{t('u0.gasIncl', { gas: u.evm.gas.fee_max_native, sym: u.evm.gas.native })}</div></span></>}
            {u.tron && <><span className="k">{t('u0.resources')}</span><span>{Number(u.tron.resources_cap_usdc) > 0 ? t('swapr.resourcesInfo', { total: u.tron.resources_total_usdc, cap: u.tron.resources_cap_usdc }) : t('swapr.enough')}
              {Number(u.tron.resources_cap_usdc) > 0 && u.tron.steps.some((x) => x.energy?.source === 'estimate') ? <> <b>{t('swapr.estimatedCap', { cap: u.tron.resources_cap_usdc })}</b></> : null}
              <div className="small"><b>{t('u0.burn0')}</b> · {t('u0.trxBalance', { v: u.tron.trx_balance })}</div></span></>}
            <span className="k">{t('evmr.time')}</span><span>{eta(u.eta_sec)} <span className="small muted">{t('u0.etaNote')}</span></span>
            {u.limit_max !== null && <><span className="k">{t('u0.liquidity')}</span><span className="num small">{t('u0.liquidityV', { v: u.limit_max })}</span></>}
            <span className="k">{t('u0.ourFee')}</span><span><b>0</b></span>
            <span className="k">Approve</span><span>{u.approve.needed
              ? <>{u.approve.reset && <div className="small">{t('u0.approveReset', { v: u.approve.current_allowance })}</div>}<b>{u.approve.amount} USDT</b> {t('u0.approveExact')} <Addr a={u.approve.spender} network={u.from_network} /><div className="small muted">{t('swapr.allowanceNow', { v: u.approve.current_allowance })}</div></>
              : u.mechanism === 'oft' ? <span className="muted">{t('u0.approveNone')}</span> : <span className="muted">{t('swapr.approveAlready', { v: u.approve.amount })}</span>}</span>
            <span className="k">{t('u0.contract')}</span><span><Addr a={u.src_contract} network={u.from_network} /> <span className="badge ok">{t('swapr.builtIn')}</span><div className="small muted">dstEid {u.dst_eid}</div></span>
            <span className="k">{t('u0.credit')}</span><span className="small">{t('u0.creditText', { net: u.to_name })}</span>
          </div>
          <h3>{t('evmr.steps')}</h3>
          {u.evm?.steps.map((x, i) => <TxLine key={i} t={x} n={i + 1} />)}
          {u.tron?.steps.map((st, i) => (
            <div key={st.step} className="stepline">
              <div className="row between"><span><span className="n">{i + 1}.</span><b>{st.step === 'approve' ? t('evmr.step.approve') : t('u0.stepSend')}</b></span><span className="badge">TRON</span></div>
              <div className="kv small" style={{ marginTop: 6 }}>
                <span className="k">{t('review.contract')}</span><span><Addr a={st.contract} network="tron" /></span>
                {st.call_value_trx !== '0' && <><span className="k">call_value</span><span className="num"><b>{st.call_value_trx} TRX</b> <span className="muted">{t('u0.callValueIs')}</span></span></>}
                <span className="k">{t('review.energy')}</span><span className="num">{t('swapr.energyTotal', { total: n(st.energy.total), user: n(st.energy.user) })}{st.energy.source === 'estimate' ? t('swapr.energyEstimate') : ''}</span>
                <span className="k">fee_limit</span><span className="num">{st.fee_limit_trx} TRX <span className="muted">{t('swapr.feeLimitHint')}</span></span>
                <span className="k">{t('review.txExpiry')}</span><span>{fmtClock(st.expiration)}</span>
                <span className="k">txID</span><span className="mono" style={{ wordBreak: 'break-all' }}>{st.txID}</span>
              </div>
              <StepResources r={st.resources} />
            </div>
          ))}
          <div className="stepline"><div className="row between"><span><span className="n">{nSteps + 1}.</span><b>{t('u0.receiveOn', { net: u.to_name })}</b></span><span className="badge">LayerZero</span></div>
            <div className="small muted" style={{ marginTop: 4 }}>{t('u0.deliverStep')}</div></div>
        </div>
      )}

      {v.agent?.cloud ? <CloudPlate /> : v.e2e && <OriginPlate e={v.e2e} />}
      {v.warnings.map((w, i) => <div key={i} className="plate warn">{w}</div>)}
      {v.blocked && <div className="plate bad">{t('review.blocked')} {v.blocked.text ?? v.blocked.message} <span className="small">({v.blocked.code})</span>
        {v.blocked.code === 'BRIDGE_NO_ROUTE' && typeof v.blocked.detail?.via === 'string' && <div className="small" style={{ marginTop: 6 }}>{t('u0.viaHint', { via: netName(String(v.blocked.detail.via)) })}</div>}
        {v.refuel_hint && <div style={{ marginTop: 8 }}><button className="btn sm primary" onClick={() => openRefuel(v.refuel_hint!.to_network)}>{t('evmr.refuelOn', { net: netName(v.refuel_hint.to_network) })}</button></div>}
      </div>}
      <NextSteps v={v} />
      <div ref={gate.end} className="end-sentinel" />

      <div className="sticky-actions">
        {!v.blocked && ready && !gate.armed && <div className="gatehint">{gate.needScroll ? t('review.gateScroll') : t('review.gateWait')}</div>}
        <div className="row">
          {onReject && <button className="btn grow ghost-danger" disabled={busy} onClick={onReject}>{t('review.reject')}</button>}
          {!v.blocked && ready && <button className="btn primary grow" disabled={!canSign} onClick={onSign}>{nSteps > 1 ? t('u0.signN', { n: nSteps }) : t('u0.sign1')}</button>}
        </div>
      </div>
    </div>
  );
}
