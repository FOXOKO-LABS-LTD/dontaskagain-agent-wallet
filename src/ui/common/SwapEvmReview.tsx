// Package A — the sign window of a swap on an EVM network by a signed CoW Protocol order, and the window of the refund
// of an expired EthFlow order. Simple on top: the network; you give X; you get at least Y; the
// rate and its deviation from Chainlink; the fees — the CoW protocol fee, the solver's gas, «our fee 0»; the recipient —
// your account; the validity. Below: the approval (exactly the amount, «first reset to 0»), what «Sign» signs (each
// transaction decoded + the order), the order's fields and its appData. One «Sign» signs all of it.
import { Fragment } from 'react';
import type { PreparedView } from '../../shared/api';
import { fmtExact as fmtAmount } from '../../lib/portfolio';
import { repeatText } from '../../lib/guard';
import { Addr, Countdown } from './ui';
import { useSignGate } from './Review';
import { NextSteps } from './NextSteps';
import { CoinLogo, NetLogo } from './Logo';
import { CloudBadge, CloudPlate } from './Cloud';
import { OriginPlate, SignedPlates } from './OriginPlate';
import { Gas, TxLine, openRefuel, netName } from './EvmReview';
import { fmtClock, t } from '../../i18n';

type Props = { v: PreparedView; onSign: () => void; onReject?: () => void; busy: boolean };
const mins = (s: number) => Math.max(1, Math.round(s / 60));

export function SwapEvmReview({ v, onSign, onReject, busy }: Props) {
  const s = v.swap_evm;
  const gate = useSignGate(`${v.key}:${v.built_at}`, 1500);
  const canSign = !v.blocked && !!s && gate.armed && !busy;
  const ref = s?.reference;
  const dev = ref?.deviation_bps;
  return (
    <div className="swap-evm-review">
      <div className="said">
        <div className="who">
          <span className="eyebrow">{t('review.agentEyebrow')}</span><b>{v.agent?.name}</b>{v.agent?.cloud && <CloudBadge />}{v.agent && !v.agent.known && <span className="badge warn">{t('review.notInDoc')}</span>}
          <span className="grow" />
          {v.expires_at && <Countdown until={v.expires_at} />}
        </div>
        {v.reason
          ? <div className="words"><div className="small muted" style={{ fontWeight: 700, fontSize: 10, textTransform: 'uppercase', letterSpacing: '.06em' }}>{t('review.agentWords')}</div>{t('review.reasonQuoted', { reason: v.reason })}</div>
          : <div className="words none">{t('review.noReason')}</div>}
        {s && <div className="amount">
          <CoinLogo symbol={s.asset_in} network={s.network} size={30} /><span className="big">{fmtAmount(s.amount_in)}</span><b>{s.asset_in}</b>
          <span className="grow" /><span className="to">→ <b>{fmtAmount(s.amount_out_min)} {s.asset_out}</b> · <NetLogo network={s.network} size={14} /> {netName(s.network)}</span>
        </div>}
      </div>

      <SignedPlates v={v} />
      {v.repeat && <div className="plate repeat">{repeatText(v.repeat)}</div>}

      {s && (
        <div className="card">
          <h2>{t('swe.title')} <span className="small muted" style={{ fontWeight: 600 }}>{t('swe.byCow')}</span></h2>
          <div className="kv">
            <span className="k">{t('swe.network')}</span><span><NetLogo network={s.network} size={14} /> <b>{s.network_name}</b></span>
            <span className="k">{t('swe.give')}</span><span className="num" style={{ fontSize: 16, fontWeight: 700 }}>{fmtAmount(s.amount_in)} {s.asset_in}</span>
            <span className="k">{t('swe.getAtLeast')}</span><span><span className="num" style={{ fontSize: 16, fontWeight: 700 }}>{fmtAmount(s.amount_out_min)} {s.asset_out}</span>
              <div className="small muted">{t('swe.expected', { v: `${fmtAmount(s.amount_out)} ${s.asset_out}` })} · {t('swe.slippage').toLowerCase()} {(s.slippage_bps / 100).toFixed(2)} %</div></span>
            <span className="k">{t('swe.rate')}</span><span><span className="num">{s.rate}</span>
              {ref?.confirmed && dev !== null && dev !== undefined
                ? <div className={`small ${ref.tone === 'ok' ? 'muted' : ref.tone === 'warn' ? '' : 'error'}`} style={ref.tone === 'warn' ? { fontWeight: 700, color: 'var(--warning)' } : ref.tone === 'block' ? { fontWeight: 700 } : undefined}>
                    {t('swe.refDev', { dir: dev > 0 ? t('swe.worse') : t('swe.better'), p: (Math.abs(dev) / 100).toFixed(2) })}
                    {ref.expected_out && <div className="muted" style={{ fontWeight: 400 }}>{t('swe.refExpected', { v: `${fmtAmount(ref.expected_out)} ${s.asset_out}` })}</div>}</div>
                : <div className="small error">{t('swe.refNotConfirmed', { code: ref?.code ?? '—' })}</div>}
              {!s.verified && <div className="small muted">{t('swe.unverified')}</div>}</span>
            <span className="k">{t('swe.fees')}</span><span className="small">
              <div>{t('swe.feeProtocol', { p: (Number(s.fee.protocol_bps) / 100).toFixed(2) })}</div>
              <div>{t('swe.feeSolver', { v: s.fee.solver_gas })}</div>
              <div><b>{s.fee.integrator_bps > 0 ? t('swe.feeOursN', { p: (s.fee.integrator_bps / 100).toFixed(2) }) : t('swe.feeOurs')}</b></div>
              <div className="muted">{s.steps.length ? t('swe.feeOwnGas', { v: s.own_gas_native, sym: s.gas.native }) : t('swe.feeNoOwnGas')}</div></span>
            <span className="k">{t('swe.recipient')}</span><span>{t('swe.recipientOwn', { acc: ` · ${v.account.name}` })}<div className="small"><Addr a={s.recipient} network={s.network} copy /></div></span>
            <span className="k">{t('swe.valid')}</span><span>{t('swe.validFor', { t: fmtClock(s.valid_to), m: mins(s.valid_for_sec) })}</span>
            <span className="k">{t('swe.approve')}</span><span className="small">{s.kind === 'eth_flow' ? t('swe.approveNative')
              : s.approve.needed ? <><b>{t('swe.approveExact', { amount: fmtAmount(s.approve.amount), asset: s.asset_in })}</b>{s.approve.reset && <div>{t('swe.approveReset')}</div>}<div className="muted"><Addr a={s.approve.spender} network={s.network} /></div></>
              : t('swe.approveNo', { amount: fmtAmount(s.approve.amount) })}</span>
          </div>
          {s.kind === 'eth_flow' && <div className="plate info small">{t('swe.ethFlowNote', { asset: s.asset_in })}</div>}
        </div>
      )}

      {s && (
        <div className="card">
          <h2>{t('swe.steps')}</h2>
          {s.steps.map((x, i) => <TxLine key={i} t={x} n={i + 1} />)}
          {s.kind === 'erc20' && <div className="stepline"><div className="row between"><span><span className="n">{s.steps.length + 1}.</span><b>{t('swe.step.order')}</b></span><span className="badge">EIP-712</span></div>
            <div className="kv small" style={{ marginTop: 6 }}>
              <span className="k">{t('swe.orderUid')}</span><span className="mono" style={{ wordBreak: 'break-all' }}>{s.uid}</span>
              {Object.entries(s.order).map(([k, val]) => <Fragment key={k}><span className="k mono">{k}</span><span className="mono" style={{ wordBreak: 'break-all' }}>{String(val)}</span></Fragment>)}
              <span className="k">{t('swe.appData')}</span><span className="mono" style={{ wordBreak: 'break-all' }}>{s.app_data}</span>
            </div></div>}
          {s.kind === 'eth_flow' && <div className="kv small"><span className="k">{t('swe.orderUid')}</span><span className="mono" style={{ wordBreak: 'break-all' }}>{s.uid}</span>
            <span className="k">{t('swe.appData')}</span><span className="mono" style={{ wordBreak: 'break-all' }}>{s.app_data}</span></div>}
          {s.steps.length > 0 && <Gas g={s.gas} title={t('evmr.gasOn', { net: s.network_name })} />}
        </div>
      )}

      {v.agent?.cloud ? <CloudPlate /> : v.e2e && <OriginPlate e={v.e2e} />}
      {v.warnings.map((w, i) => <div key={i} className="plate warn">{w}</div>)}
      {v.blocked && <div className="plate bad">{t('review.blocked')} {v.blocked.text ?? v.blocked.message} <span className="small">({v.blocked.code})</span>
        {v.refuel_hint && <div style={{ marginTop: 8 }}><button className="btn sm primary" onClick={() => openRefuel(v.refuel_hint!.to_network)}>{t('evmr.refuelOn', { net: netName(v.refuel_hint.to_network) })}</button></div>}</div>}
      <NextSteps v={v} />
      <div ref={gate.end} className="end-sentinel" />

      <div className="sticky-actions">
        {!v.blocked && s && !gate.armed && <div className="gatehint">{gate.needScroll ? t('review.gateScroll') : t('review.gateWait')}</div>}
        <div className="row">
          {onReject && <button className="btn grow ghost-danger" disabled={busy} onClick={onReject}>{t('review.reject')}</button>}
          {!v.blocked && s && <button className="btn primary grow" disabled={!canSign} onClick={onSign}>{t('swe.sign')}</button>}
        </div>
      </div>
    </div>
  );
}

/** «Return funds»: the refund of an expired EthFlow order — the human's own operation, its own window. */
export function SwapRefundReview({ v, onSign, onCancel, busy }: { v: PreparedView; onSign: () => void; onCancel: () => void; busy: boolean }) {
  const r = v.swap_refund;
  const gate = useSignGate(`${v.key}:${v.built_at}`, 1000);
  const canSign = !v.blocked && !!r && gate.armed && !busy;
  return (
    <div>
      <div className="said">
        <div className="who"><span className="eyebrow blue">{t('review.youEyebrow')}</span><b>{t('swe.refund.title')}</b></div>
        {r && <div className="amount"><CoinLogo symbol={r.asset} network={r.network} size={30} /><span className="big">{fmtAmount(r.amount)}</span><b>{r.asset}</b><span className="grow" /><span className="to">→ {t('swe.recipientOwn', { acc: ` · ${v.account.name}` })} · {netName(r.network)}</span></div>}
      </div>
      {r && <div className="card">
        <h2>{t('swe.refund.what', { amount: fmtAmount(r.amount), asset: r.asset })}</h2>
        <div className="small" style={{ marginBottom: 8 }}>{t('swe.refund.note')}</div>
        <div className="kv small"><span className="k">{t('swe.orderUid')}</span><span className="mono" style={{ wordBreak: 'break-all' }}>{r.uid}</span>
          <span className="k">{t('swe.valid')}</span><span>{r.valid_to}</span>
          <span className="k">{t('swe.recipient')}</span><span><Addr a={v.account.evm ?? ''} network={r.network} copy /></span></div>
        {r.steps.map((x, i) => <TxLine key={i} t={x} n={i + 1} />)}
        <Gas g={r.gas} title={t('evmr.gasOn', { net: r.network_name })} />
      </div>}
      {v.blocked && <div className="plate bad">{t('review.blocked')} {v.blocked.text ?? v.blocked.message} <span className="small">({v.blocked.code})</span></div>}
      <div ref={gate.end} className="end-sentinel" />
      <div className="sticky-actions"><div className="row">
        <button className="btn grow" disabled={busy} onClick={onCancel}>{t('common.back')}</button>
        {!v.blocked && r && <button className="btn primary grow" disabled={!canSign} onClick={onSign}>{t('swe.refund.sign')}</button>}
      </div></div>
    </div>
  );
}
