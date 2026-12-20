import { deriveConcurrency, deriveWorkload, modelEconomics } from './hwcalc.js'

// The own-mode economics constants behind every published verdict. Exported so the
// provenance registry can be checked against them rather than against a list someone
// retyped: sources.js carries a `covers` entry for each key here, and
// test/input-provenance.test.js fails if a constant is added without one.
//
// Four of the six are assumed rather than measured, and are graded `estimate` under
// the `ops-labour` layer. `personnelMonthly` is the one that matters most and has the
// least behind it: $3,000/month is one engineer at a round number, not a salary
// survey, and docs/architecture.md §7 records staffing as roughly 86% of the headline
// self-host-versus-API gap. `overheadPct`, `pue` and `amortMonths` are the same kind
// of number — nothing published them either, and 36 months is a financing choice
// rather than a hardware fact.
//
// `kwhCost` and `spacePerKwMonth` are the two that trace somewhere: the regional
// benchmarks in regionalCosts.js, graded under `operating-costs`. Note that neither
// default IS one of those presets — $150/kW·month sits below every region in the
// table (US $200, Paris $167.5, Chennai $91.8). They are kept because every figure
// the paper publishes was computed with them; a reader wanting a sourced number
// should pick a region.
export const ECONOMICS_DEFAULTS = {
  amortMonths: 36, kwhCost: 0.12, pue: 1.3, overheadPct: 15,
  personnelMonthly: 3000, spacePerKwMonth: 150
}

// Keep every surface that publishes an estimate on the same workload and
// economics inputs, including the server-rendered social card.
export function calculateEstimate({
  model, gpu, precision, shape, inputMode, dailyRequests, avgIn, avgOut,
  peakiness, rawPeak, rawDuty, cacheHitPct, batchPct, sovereign
}) {
  const derived = deriveWorkload({
    dailyRequests, avgTokensIn: avgIn, avgTokensOut: avgOut, peakiness
  })
  const byRequests = inputMode === 'requests'
  const peakTokPerMin = byRequests ? derived.peakTokPerMin : rawPeak
  const dutyPct = byRequests ? derived.dutyPct : rawDuty
  const outputShare = derived.outputShare
  const concurrency = deriveConcurrency({
    peakTokPerMin, avgTokensIn: avgIn, avgTokensOut: avgOut
  })
  const baseOpts = {
    ...ECONOMICS_DEFAULTS, peakTokPerMin, dutyPct, outputShare, cacheHitPct, batchPct,
    ctxTokens: shape.ctxTokens, concurrency, prefixReuse: shape.prefixReuse,
    haFactor: sovereign ? 2 : 1
  }
  const rent = modelEconomics(model, gpu, precision, { ...baseOpts, mode: 'rent' })
  const own = modelEconomics(model, gpu, precision, { ...baseOpts, mode: 'own' })
  const mode = own.selfHostMonthly < rent.selfHostMonthly ? 'own' : 'rent'
  const e = mode === 'own' ? own : rent

  return {
    derived, peakTokPerMin, dutyPct, outputShare, concurrency, baseOpts,
    mode, e, ratio: e.ratio, economicWinner: e.winsSelfHost ? 'self' : 'api',
    // Both bases, not just the winner. The budget view needs them separately
    // because owning and renting differ in WHEN the money is needed, not only in
    // how much — and that difference is invisible once you pick a winner.
    own, rent,
    monthlyTokens: peakTokPerMin * (dutyPct / 100) * 43200
  }
}
