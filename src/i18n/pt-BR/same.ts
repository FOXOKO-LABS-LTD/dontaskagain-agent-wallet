// Keys whose pt-BR text is rightly identical to en (checked by test/i18n.test.ts).
export const sameAsEn: string[] = [
  'common.countdownH', // «{h} h {m} min» — the same unit symbols in Portuguese
  'common.countdownM', // «{m} min {s} s» — same symbols
  'op.el.s', // «{n} s» — SI symbol
  'op.el.m', // «{n} min» — same abbreviation
  'op.el.hm', // «{h} h {m} min» — same symbols
  'home.bytes', // «bytes» is the Portuguese word too
  'op.refund.manual', // «manual (gateway)» — «manual» is Portuguese, «gateway» is the usual term in pt-BR
  'swapr.pool', // « · pool {v}» — «pool» is the term pt-BR DeFi apps use
  'swapr.slippage', // «Slippage» — glossary: pt-BR wallets keep the English term
  'swap.slippage', // same
  'swe.slippage', // same
  'evmr.cctpFee', // «CCTP {fee} ({bps} bp)» — «bp» (basis points) is the market abbreviation in pt-BR too
  'evmr.auto', // «auto: {r}» — «auto» is used as is in Portuguese UIs
  'bridge.dAuto', // «Auto» — short chip label, natural in pt-BR
  'evmr.token', // «Token» — the Portuguese term
  'x402.token', // same
  'agset.token', // «Token» — the agent token
  'opPage.hash', // «hash» — technical term used as is
  'x402.op.fact.site', // «Site» — the Portuguese word for a website
  'conn.codexWin', // «Windows» — product name
  'tgw.botName', // «Bot: @{bot}» — «bot» is the Portuguese word
  'u0.formUsdt', // «USDT — USDT0 / Legacy Mesh» — token and protocol names only
  'u0.opLinks', // «LayerZero Scan» — explorer product name
];
