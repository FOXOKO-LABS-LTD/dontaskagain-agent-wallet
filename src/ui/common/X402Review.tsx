// Sign window of an x402_pay (0.3.24): «Payment to a seller». Large: to whom (the site and the payTo in full), for what
// (method + URL — the agent's words), how much (USDC and ≈ $) and how long the signature is valid. Seller texts are grey
// and marked «the seller says» (no icons are loaded, no markup is drawn). Plates: another address for this site before,
// a new recipient, an address like one of the book, a contract recipient, pay-before-delivery, a cloud agent, many
// payments in a row, TEST NETWORK. «Sign» wakes up after 1 s (3 s above 10 USDC or for a new recipient). One payment —
// one window: there is no «further without a new window» line here, ever.
import type { PreparedView } from '../../shared/api';
import { CloudBadge, CloudPlate } from './Cloud';
import { OriginPlate, SignedPlates } from './OriginPlate';
import { Addr, Countdown } from './ui';
import { useSignGate } from './Review';
import { NetLabel } from './Logo';
import { repeatText } from '../../lib/guard';
import { t } from '../../i18n';

type Props = { v: PreparedView; onSign: () => void; onReject?: () => void; busy: boolean };

const mins = (s: number) => Math.max(1, Math.round(s / 60));

export function X402Review({ v, onSign, onReject, busy }: Props) {
  const x = v.x402;
  const gate = useSignGate(`${v.key}:${v.built_at}`, x?.delay_ms ?? 1000);
  const canSign = !v.blocked && !!x && gate.armed && !busy;
  return (
    <div className="x402-review">
      <div className="said">
        <div className="who">
          <span className="eyebrow">{t('x402.title')}</span>
          <b>{v.agent?.name}</b>{v.agent?.cloud && <CloudBadge />}{v.agent && !v.agent.known && <span className="badge warn">{t('review.notInDoc')}</span>}
          <span className="grow" />
          {v.expires_at && <Countdown until={v.expires_at} />}
        </div>
        {x?.testnet && <div className="testnet-mark" role="note">{t('x402.testnetMark')}</div>}
        {v.reason
          ? <div className="words"><div className="small muted" style={{ fontWeight: 700, fontSize: 10, textTransform: 'uppercase', letterSpacing: '.06em' }}>{t('review.agentWords')}</div>{t('review.reasonQuoted', { reason: v.reason })}</div>
          : <div className="words none">{t('review.noReason')}</div>}
        {x && (
          <div className={`amount x402-amount tone-${x.tone}`}>
            <span className="big">{x.amount}</span><b>USDC</b><span className="small muted">≈ ${x.usd}</span>
            <span className="grow" /><span className="to">→ <b>{x.site}</b></span>
          </div>
        )}
      </div>

      <SignedPlates v={v} />
      {v.repeat && <div className="plate repeat">{repeatText(v.repeat)}</div>}

      {x && (
        <>
          <div className="card x402-whom">
            <h2>{t('x402.whom')}</h2>
            <div className="x402-site">{x.site}</div>
            <div className="small muted mono">{x.host}</div>
            <div className="kv" style={{ marginTop: 8 }}>
              <span className="k">{t('x402.payTo')}</span><span><Addr a={x.pay_to} network={x.network} copy size="md" /></span>
              <span className="k">{t('review.network')}</span><span><NetLabel network={x.network} name={x.network_name} />{x.testnet && <span className="badge warn" style={{ marginLeft: 6 }}>{t('x402.testnetBadge')}</span>}</span>
              <span className="k">{t('review.account')}</span><span><b>{v.account.name}</b> <span className="small muted mono">{v.account.evm}</span></span>
            </div>
            {x.scheme === 'http' && <div className="plate bad">{t('x402.plate.http')}</div>}
            {x.idn && <div className="plate warn">{t('x402.plate.idn')}</div>}
            {x.seen.other_before.length > 0 && (
              <div className="plate bad">{t('x402.plate.otherBefore', { site: x.site })}
                {x.seen.other_before.map((a) => <div key={a} className="small" style={{ marginTop: 4 }}><Addr a={a} network={x.network} compare={x.pay_to} /></div>)}</div>
            )}
            {x.seen.first_time && !x.seen.other_before.length && <div className="plate warn">{t('x402.plate.firstTime')}</div>}
            {x.in_book && <div className="plate ok">{t('review.inBook', { label: x.in_book.label })}</div>}
            {x.own && <div className="plate warn">{t('x402.plate.own', { name: x.own.name })}</div>}
            {x.similar.map((s, i) => <div key={i} className="plate bad">{t('x402.plate.similar', { label: s.label })}<div className="small" style={{ marginTop: 4 }}><Addr a={s.address} network={x.network} compare={x.pay_to} /></div></div>)}
            {x.contract === true && <div className="plate warn">{t('x402.plate.contract')}</div>}
          </div>

          <div className="card x402-what">
            <h2>{t('x402.what')}</h2>
            <div className="mono x402-url"><b>{x.method}</b> {x.url}</div>
            <div className="small muted">{t('x402.agentSays')}</div>
            {!x.same_path && <div className="small" style={{ marginTop: 6 }}>{t('x402.resourceIs')} <span className="mono">{x.resource_url}</span></div>}
            {(x.service_name || x.description) && (
              <div className="seller-says small muted" style={{ marginTop: 8 }}>
                <div className="eyebrow">{t('x402.sellerSays')}</div>
                {x.service_name && <div>{x.service_name}</div>}
                {x.description && <div>{x.description}</div>}
              </div>
            )}
          </div>

          <div className="card x402-how">
            <h2>{t('x402.howMuch')}</h2>
            <div className="kv">
              <span className="k">{t('review.amount')}</span><span className={`num x402-sum tone-${x.tone}`}><b>{x.amount} USDC</b> <span className="small muted">≈ ${x.usd}</span></span>
              <span className="k">{t('x402.token')}</span><span><Addr a={x.asset_address} network={x.network} /> <span className="badge ok">{t('review.fromList', { asset: 'USDC' })}</span></span>
              <span className="k">{t('x402.gas')}</span><span className="small">{t('x402.noGas')}</span>
              <span className="k">{t('x402.balance')}</span><span className="num">{x.balance === null ? t('review.unknown') : `${x.balance} USDC`}</span>
              <span className="k">{t('x402.valid')}</span><span>{t('x402.validFor', { m: mins(x.valid_seconds) })}</span>
              <span className="k">{t('x402.today')}</span><span className="small">{t('x402.todayCount', { n: x.today.count, total: x.today.total })}</span>
              <span className="k">{t('x402.cap')}</span><span className="small">{t('x402.capOf', { cap: x.cap })}</span>
            </div>
            {x.tone === 'bad' && <div className="plate bad">{t('x402.plate.big')}</div>}
            {x.tone === 'warn' && <div className="plate warn">{t('x402.plate.overOne')}</div>}
            {x.flow === 'upfront' && <div className="plate warn">{t('x402.plate.upfront')}</div>}
            {x.burst && <div className="plate warn">{t('x402.plate.burst', { n: x.burst.n, m: x.burst.minutes })}</div>}
            {x.testnet && <div className="plate info">{t('x402.plate.testnet')}</div>}
            {x.offered_also.length > 0 && <div className="small muted" style={{ marginTop: 6 }}>{t('x402.offeredAlso')} {x.offered_also.map((o) => `${o.name ?? o.network}${o.amount ? ` ${o.amount} USDC` : ''}${o.supported ? '' : ` — ${t('x402.notSupported')}`}`).join('; ')}</div>}
          </div>
        </>
      )}

      {v.agent?.cloud ? <><CloudPlate /><div className="plate small">{t('x402.plate.cloud')}</div></> : v.e2e && <OriginPlate e={v.e2e} />}
      {v.short_id && <div className="small muted">{t('sign.shortId', { id: v.short_id })}</div>}
      {v.warnings.map((w, i) => <div key={i} className="plate warn">{w}</div>)}
      {v.blocked && <div className="plate bad">{t('review.blocked')} {v.blocked.text ?? v.blocked.message} <span className="small">({v.blocked.code})</span></div>}
      <div className="plate info small">{t('x402.onePayment')}</div>
      <div ref={gate.end} className="end-sentinel" />

      <div className="sticky-actions">
        {!v.blocked && x && !gate.armed && <div className="gatehint">{gate.needScroll ? t('review.gateScroll') : t('review.gateWait')}</div>}
        <div className="row">
          {onReject && <button className="btn grow ghost-danger" disabled={busy} onClick={onReject}>{t('review.reject')}</button>}
          {!v.blocked && x && <button className="btn primary grow" disabled={!canSign} onClick={onSign}>{t('x402.sign', { amount: x.amount })}</button>}
        </div>
      </div>
    </div>
  );
}
