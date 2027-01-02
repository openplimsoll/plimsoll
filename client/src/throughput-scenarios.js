// Conditional, non-probabilistic sensitivity of the existing fleet model.
// It is important to enumerate replica plateaus, not just two endpoints:
// holding aggregate concurrency fixed, more replicas can reduce width.
import { aggTokPerSec, modelEconomics } from './hwcalc.js'

// The breakpoint formula assumes that throughputFor() has no GPU-count term.
// Compare exactly, since today both widths use the same expression. If this
// invariant changes, the fixed-point sizing may still work but these plateaus
// are no longer certified; stop rather than publish a misleading range.
export function requireWidthInvariantThroughput(rateAtWidth) {
  const one = rateAtWidth(1)
  const two = rateAtWidth(2)
  if (!(Number.isFinite(one) && one > 0 && one === two)) {
    throw new RangeError('exact plateau enumeration requires equal positive replica throughput at widths 1 and 2; revise the scenario model')
  }
  return one
}

export function throughputScenarios(model, gpu, precision, opts, lo, hi) {
  if (!(Number.isFinite(lo) && Number.isFinite(hi) && lo > 0 && hi >= lo)) {
    throw new RangeError('require finite throughput multipliers 0 < lo <= hi')
  }
  const run = (multiplier) => modelEconomics(model, gpu, precision, { ...opts, throughputMultiplier: multiplier })
  const rate = requireWidthInvariantThroughput(width => aggTokPerSec(model, gpu, precision, width))
  const base = run(1)
  const peak = opts.peakTokPerMin ?? 100000
  const ratio = peak * base.workFactor / (rate * 60)
  // Under the current no-width throughput term, ceil(ratio/m) gives the
  // replica count. Every possible change occurs at ratio/n.
  const maxReplicas = Math.ceil(ratio / lo)
  if (!Number.isSafeInteger(maxReplicas) || maxReplicas > 10000) {
    throw new RangeError('scenario has too many replica plateaus for exact enumeration')
  }
  const cuts = [lo, hi]
  for (let n = 1; n <= maxReplicas; n++) {
    const point = ratio / n
    if (point > lo && point < hi) cuts.push(point)
  }
  const sorted = [...new Set(cuts)].sort((a, b) => a - b)
  // Cost is constant on each open plateau. Capacity increases linearly on
  // that plateau, so also inspect its two limits for break-even feasibility.
  const samples = sorted.map((m) => ({ m, e: run(m) }))
  const plateaus = []
  for (let i = 1; i < sorted.length; i++) {
    const a = sorted[i - 1], b = sorted[i]
    const m = a + (b - a) / 2
    const e = run(m)
    samples.push({ m, e })
    plateaus.push({
      lo: a, hi: b, replicas: e.replicas, width: e.gpusPerReplica,
      gpus: e.numGpus, monthly: e.selfHostMonthly,
      costPer1M: e.selfHostPer1M, duty: e.breakEvenDuty,
      rawBreakEven: e.apiPer1M > 0 ? e.selfHostMonthly / e.apiPer1M * 1e6 / 30 : Infinity,
      ceilingLo: e.fleetCeilingPerDay * a / m,
      ceilingHi: e.fleetCeilingPerDay * b / m
    })
  }
  const range = (key) => {
    return samples.reduce((acc, {e}) => ({
      min: Math.min(acc.min, e[key]), max: Math.max(acc.max, e[key])
    }), { min: Infinity, max: -Infinity })
  }
  const finiteBreakEven = samples.map(({e}) => e.breakEvenTokensPerDay).filter(Number.isFinite)
  let unreachable = samples.some(({e}) => e.breakEvenTokensPerDay === null)
  for (const p of plateaus) {
    // hi is excluded on an open plateau. If parity is exactly at hi it is
    // assessed by the exact boundary sample rather than this plateau.
    if (p.rawBreakEven < p.ceilingHi) finiteBreakEven.push(p.rawBreakEven)
    if (p.rawBreakEven > p.ceilingLo) unreachable = true
  }
  return {
    lo, hi, firstReplicaBoundary: ratio, base, plateaus,
    gpus: range('numGpus'), monthly: range('selfHostMonthly'),
    per1M: range('selfHostPer1M'), duty: range('breakEvenDuty'),
    breakEvenTokensPerDay: {
      min: finiteBreakEven.length ? Math.min(...finiteBreakEven) : null,
      max: finiteBreakEven.length ? Math.max(...finiteBreakEven) : null,
      unreachable
    },
    apiMonthly: base.apiMonthly,
    endpointMonthly: [run(lo).selfHostMonthly, run(hi).selfHostMonthly]
  }
}
