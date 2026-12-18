import { money, compact } from './calc.js'

export function buildEstimateExportData({
  model,
  e,
  mode,
  monthlyTokens,
  dutyPct,
  peakTokPerMin,
  feed,
  precision,
  precisionBasis,
  sovereign,
  url,
  workload
}) {
  const selfBeatsApi = e.selfHostMonthly < e.apiMonthly
  const winner = sovereign
    ? 'Self-host — required by data residency'
    : selfBeatsApi ? 'Self-host' : 'Neocloud API'

  const asOf = feed?.asOf || 'unknown'
  const selfMonthlyText = money(e.selfHostMonthly)
  // money() returns '—' for a non-finite figure, which is the whole point here:
  // modelEconomics returns Infinity for selfHostPer1M whenever the workload
  // serves no tokens, and this file formats the one surface that travels away
  // from the caveat panel. It printed '$Infinity/1M' into the clipboard.
  const selfPer1MText = money(e.selfHostPer1M)
  const apiMonthlyText = money(e.apiMonthly)
  // Deliberately unguarded, unlike the line above. apiPricing computes
  // effectivePer1M as `monthlyTokens > 0 ? monthly / (monthlyTokens / 1e6) : 0`
  // (hwcalc.js:418, :438), so the zero-volume case this file exists to fix
  // returns a finite 0 here and prints '$0.000' — which is the true price of
  // zero tokens. A guard would have been unreachable, and an unreachable guard
  // is a claim of safety no test can check. Not money(): the neocloud price
  // needs its third decimal, which money() drops above $1.
  const apiPer1MText = `$${e.apiPer1M.toFixed(3)}`

  const breakEvenDutyText = e.breakEvenDuty > 1 ? 'never' : `${(e.breakEvenDuty * 100).toFixed(0)}% duty`
  const breakEvenVolumeSuffix = Number.isFinite(e.breakEvenTokensPerDay)
    ? ` (~${compact(e.breakEvenTokensPerDay)} tokens/day)`
    : e.breakEvenExceedsCapacity ? ' (no volume this fleet can serve reaches it)' : ''

  // A multiple is always quoted against the neocloud bill, so it only exists
  // when there is one. At zero volume there is not — and a missing ratio is not
  // parity. Carrying the distinction out of here is what stops the verdict
  // falling through to "cost parity" between a four-figure fleet and $0.
  const hasNeocloudBill = e.apiMonthly > 0
  const ratio = e.selfHostMonthly > 0 && hasNeocloudBill
    ? (selfBeatsApi ? e.apiMonthly / e.selfHostMonthly : e.selfHostMonthly / e.apiMonthly)
    : null

  return {
    modelLabel: model.label,
    mode,
    numGpus: e.numGpus,
    winner,
    selfBeatsApi,
    sovereign: !!sovereign,
    workloadLine: `${compact(peakTokPerMin)} tok/min peak, ${dutyPct.toFixed(0)}% duty, ${compact(monthlyTokens)} tokens/month`,
    workloadBrief: workload || `${compact(peakTokPerMin)} tok/min peak at ${dutyPct.toFixed(0)}% duty`,
    selfMonthlyText,
    selfPer1MText,
    apiMonthlyText,
    apiPer1MText,
    breakEvenDuty: e.breakEvenDuty,
    breakEvenDutyText,
    breakEvenVolumeSuffix,
    ratio,
    hasNeocloudBill,
    asOf,
    precision,
    precisionBasis,
    url
  }
}

export function estimateSummary(ctx) {
  const d = buildEstimateExportData(ctx)
  return [
    `${d.modelLabel} — ${d.winner}`,
    ``,
    `Workload: ${d.workloadLine}`,
    `Self-host (${d.mode}): ${d.selfMonthlyText}/mo · ${d.numGpus}x H100 · ${d.selfPer1MText}/1M`,
    `Neocloud API:       ${d.apiMonthlyText}/mo · ${d.apiPer1MText}/1M effective`,
    `Break-even:         ${d.breakEvenDutyText}${d.breakEvenVolumeSuffix}`,
    ``,
    `Prices as of ${d.asOf}. Served at ${d.precision}${d.precisionBasis ? ` (${d.precisionBasis})` : ''}. Throughput is fitted to third-party vLLM benchmarks (see: where every number comes from).`,
    `Open this estimate: ${d.url}`,
    `plimsoll — ${d.modelLabel} self-host vs neocloud`
  ].join('\n')
}

export function estimateMarkdown(ctx) {
  const d = buildEstimateExportData(ctx)
  let verdictLine
  if (d.sovereign) {
    verdictLine = `**Verdict:** self-host required by data residency (${d.mode}: ${d.selfMonthlyText}/mo).`
  } else if (!d.hasNeocloudBill) {
    // Its own branch, because the alternative is the `else` below asserting
    // parity between a fleet that costs money and an API bill of nothing.
    verdictLine = `**Verdict:** this workload serves no billable tokens, so there is no neocloud bill to compare against and no multiple to quote. Self-host (${d.mode}) is a fixed ${d.selfMonthlyText}/mo whether or not it serves anything.`
  } else if (d.ratio && d.ratio > 1.005) {
    const cheaperSide = d.selfBeatsApi ? `self-host (${d.mode})` : 'neocloud'
    verdictLine = `**Verdict:** ${cheaperSide}, ${d.ratio.toFixed(2)}× cheaper at this volume.`
  } else {
    verdictLine = `**Verdict:** cost parity between self-host (${d.mode}) and neocloud at this volume.`
  }

  const breakEvenLine = d.breakEvenDuty > 1
    ? `Break-even: never${d.breakEvenVolumeSuffix}.`
    : `Break-even at ~${d.breakEvenDutyText}${d.breakEvenVolumeSuffix}.`

  const lines = [
    `**${d.modelLabel}** — self-host vs neocloud, ${d.workloadBrief}`,
    '',
    '| | Monthly | $/1M |',
    '|---|---|---|',
    `| Self-host (${d.mode}) | ${d.selfMonthlyText} | ${d.selfPer1MText} |`,
    `| Neocloud API | ${d.apiMonthlyText} | ${d.apiPer1MText} |`,
    '',
    verdictLine,
    breakEvenLine,
    '',
    `Prices as of ${d.asOf} · ${d.precision}${d.precisionBasis ? ` (${d.precisionBasis})` : ''} · throughput fitted, not measured ·`
  ]

  if (d.url) {
    lines.push(`[open this estimate](${d.url})`)
  }
  return lines.join('\n')
}
