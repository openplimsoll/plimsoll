// One engine, two surfaces — proved rather than asserted.
//
// docs/architecture.md §4 says a surface may FORMAT a number but may not compute
// one, and re-deriving your own INPUTS is the same failure. /api/decide broke that
// twice at once: it hardcoded avgTokensIn 2000 / avgTokensOut 500 / peakiness 3
// while the page takes all three from the selected shape, so `shape=chat` and
// `shape=agentic` came back byte-identical from the API and different from the
// browser — including, for some workloads, a different VERDICT.
//
// The earlier version of this check rebuilt what it expected the page to compute
// and compared the API against that. That is a weaker claim than it looks: a
// rebuild can agree with the API and both can disagree with the page. So this file
// runs the PAGE'S OWN entry point — client/src/estimate.js `calculateEstimate`,
// which is the function Decide.jsx renders from — against the endpoint's own
// entry point, over the same committed feeds, for EVERY shape in the catalogue.
//
// The feeds are the dated paper snapshots rather than the live ones, so a price
// moving upstream cannot turn this into a flaky test about arithmetic that did
// not change.

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

import { computeDecision, computeBudget } from '../server/api.js'
import { calculateEstimate } from '../client/src/estimate.js'
import { WORKLOAD_SHAPES } from '../client/src/hwcalc.js'
import { pricedGpus, pricedModels, servingPrecisionFor } from '../client/src/hwdata.js'
import { servingPrecisionMap } from '../server/openrouter.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const readJson = (p) => JSON.parse(readFileSync(join(root, p), 'utf8'))
const feed = readJson('server/paper-prices.json')
const gpuFeed = readJson('server/paper-gpu-prices.json')
const orSnap = readJson('server/openrouter-snapshot.json')

// api.js's own rounding, so a parity failure is a real divergence and not a
// difference in how many decimals each side prints.
const round2 = (n) => (isFinite(n) ? Math.round(n * 100) / 100 : null)

const MODEL_ID = 'llama-70b'
const DAILY_REQUESTS = 200000

// What the browser holds after the shape selector fires. Decide.jsx's onChange is
// `setAvgIn(w.avgIn); setAvgOut(w.avgOut); setPeakiness(w.peakiness)` — the whole
// profile, which is the half the endpoint used to drop.
function pageEstimate(shape, { sovereign = false } = {}) {
  const model = pricedModels(feed).find((m) => m.id === MODEL_ID)
  const gpu = pricedGpus(gpuFeed).find((g) => g.id === 'h100')
  const native = servingPrecisionFor(model, servingPrecisionMap(orSnap)[model.id])
  return calculateEstimate({
    model, gpu, shape, precision: native.id,
    inputMode: 'requests', dailyRequests: DAILY_REQUESTS,
    avgIn: shape.avgIn, avgOut: shape.avgOut, peakiness: shape.peakiness,
    rawPeak: 0, rawDuty: 0, cacheHitPct: 0, batchPct: 0, sovereign
  })
}

const apiDecision = (shape, extra = {}) =>
  computeDecision(
    { model: MODEL_ID, shape: shape.id, dailyRequests: String(DAILY_REQUESTS), ...extra },
    feed, gpuFeed, orSnap
  )

describe('the API and the page answer the same question for every workload shape', () => {
  for (const shape of WORKLOAD_SHAPES) {
    test(`${shape.id}: same inputs in, same answer out`, () => {
      const api = apiDecision(shape)
      const page = pageEstimate(shape)
      assert.equal(api.error, undefined, api.error)

      // The inputs. These are what #93 is about: the endpoint derived them itself.
      assert.equal(api.workload.shape, shape.id)
      assert.equal(api.workload.peakTokPerMin, Math.round(page.peakTokPerMin), 'peak traffic')
      assert.equal(api.workload.dutyPct, round2(page.dutyPct), 'duty cycle')
      assert.equal(api.workload.outputShare, round2(page.outputShare), 'prefill/decode split')
      assert.equal(api.workload.dailyTokens, Math.round(page.derived.dailyTokens), 'daily volume')
      assert.equal(api.workload.monthlyTokens, Math.round(page.e.monthlyTokens), 'monthly volume')

      // The answer those inputs buy. Concurrency is not published, so the fleet is
      // how a divergence in it would show: concurrency multiplies KV, KV decides
      // GPUs per replica, and the fleet is the cost.
      assert.equal(api.selfHost.basis, page.mode, 'rent-or-own basis')
      assert.equal(api.selfHost.gpus, page.e.numGpus, 'fleet size')
      assert.equal(api.selfHost.vramGB, page.e.vram, 'VRAM per replica')
      assert.equal(api.selfHost.capexUSD, round2(page.e.capex), 'capex')
      assert.equal(api.selfHost.monthlyUSD, round2(page.e.selfHostMonthly), 'self-host monthly')
      assert.equal(api.selfHost.own.monthlyUSD, round2(page.own.selfHostMonthly), 'own monthly')
      assert.equal(api.selfHost.rent.monthlyUSD, round2(page.rent.selfHostMonthly), 'rent monthly')
      assert.equal(api.selfHost.own.monthlyExCapexUSD, round2(page.own.opexExCapex), 'own running cost')
      assert.equal(api.selfHost.fleetCeilingPerDay, Math.round(page.e.fleetCeilingPerDay), 'fleet capacity')
      // What chose that fleet. It is a label, so a divergence here would never
      // show up in a number — the two surfaces would quietly explain the same
      // GPU count by different layers.
      assert.equal(api.selfHost.boundBy, page.e.binding, 'binding constraint')
      assert.equal(api.selfHost.replicas * api.selfHost.gpusPerReplica + api.selfHost.redundantGpus,
        api.selfHost.gpus, 'the published factors must account for every GPU billed')
      assert.equal(api.neocloud.monthlyUSD, round2(page.e.apiMonthly), 'neocloud monthly')

      // And the word on top of them, which is what made this a bug rather than a
      // discrepancy: the two surfaces recommended opposite things.
      assert.equal(api.verdict, page.economicWinner === 'self' ? 'self-host' : 'neocloud')
    })
  }

  // Without this, every assertion above could hold while the shape was still being
  // ignored — six identical workloads match six identical page estimates only if
  // the page ignores the shape too, but a reader cannot tell that from a green
  // suite. Six distinct answers is the evidence that the parity means something.
  test('the six shapes really do produce six different answers', () => {
    const signatures = WORKLOAD_SHAPES.map((s) => {
      const w = apiDecision(s).workload
      return `${w.peakTokPerMin}/${w.dutyPct}/${w.outputShare}`
    })
    assert.equal(new Set(signatures).size, WORKLOAD_SHAPES.length,
      `shapes must not collapse onto one workload: ${signatures.join(' ')}`)
  })

  // The regression, stated as the thing that must no longer be true. 2000/500/3 is
  // exactly what the endpoint used to assume whatever the caller asked for.
  test('no shape is still being answered at the old hardcoded 2000/500/3 profile', () => {
    for (const shape of WORKLOAD_SHAPES) {
      const api = apiDecision(shape).workload
      const old = calculateEstimate({
        model: pricedModels(feed).find((m) => m.id === MODEL_ID),
        gpu: pricedGpus(gpuFeed).find((g) => g.id === 'h100'),
        shape, precision: 'fp8', inputMode: 'requests', dailyRequests: DAILY_REQUESTS,
        avgIn: 2000, avgOut: 500, peakiness: 3,
        rawPeak: 0, rawDuty: 0, cacheHitPct: 0, batchPct: 0, sovereign: false
      })
      if (shape.avgIn === 2000 && shape.avgOut === 500 && shape.peakiness === 3) continue
      assert.notEqual(api.peakTokPerMin, Math.round(old.peakTokPerMin),
        `${shape.id} is still priced at the hardcoded profile`)
    }
  })

  // A sovereign deployment doubles the fleet for HA. It is worth its own case
  // because `sovereign` is the parameter that used to be read as false whatever
  // the caller wrote, which made this the one divergence that changed the verdict
  // word as well as the numbers.
  test('a sovereign deployment matches the page too, in every spelling', () => {
    const shape = WORKLOAD_SHAPES.find((s) => s.id === 'chat')
    const page = pageEstimate(shape, { sovereign: true })
    for (const spelling of ['true', '1', 'yes', 'on', 'Y', 'TRUE']) {
      const api = apiDecision(shape, { sovereign: spelling })
      assert.equal(api.error, undefined, `${spelling}: ${api.error}`)
      assert.equal(api.sovereign, true, spelling)
      assert.equal(api.verdict, 'self-host-required', spelling)
      assert.equal(api.selfHost.gpus, page.e.numGpus, `${spelling}: fleet size`)
      assert.equal(api.selfHost.capexUSD, round2(page.e.capex), `${spelling}: capex`)
    }
    // And the non-sovereign fleet is genuinely smaller, so the case above is not
    // passing because sovereignty does nothing.
    const plain = apiDecision(shape)
    assert.ok(plain.selfHost.gpus < page.e.numGpus, 'HA must actually double the fleet')
  })
})

describe('/api/budget charges the hardware once, and sizes it by what it can serve', () => {
  const QS = {
    model: MODEL_ID, shape: 'chat', dailyRequests: String(DAILY_REQUESTS),
    capitalNow: '150000', monthlyBudget: '12000', horizonMonths: '36'
  }

  test('owning is capex on day one plus the running cost, never both', () => {
    const budget = computeBudget(QS, feed, gpuFeed, orSnap)
    const decision = computeDecision(QS, feed, gpuFeed, orSnap)
    const own = budget.options.find((o) => o.id === 'own')
    const page = pageEstimate(WORKLOAD_SHAPES.find((s) => s.id === 'chat'))

    // The same two numbers #89 charges the budget page: the purchase at month
    // zero, and hwcalc's opexExCapex for every month after it.
    assert.equal(own.upfrontUSD, decision.selfHost.capexUSD)
    assert.equal(own.monthlyUSD, round2(page.own.opexExCapex))
    assert.equal(own.totalOverHorizonUSD, round2(own.upfrontUSD + own.monthlyUSD * 36))

    // The amortised monthly still carries the purchase, which is why it cannot be
    // the one quoted beside an upfront charge.
    assert.ok(own.monthlyUSD < decision.selfHost.own.monthlyUSD)
    const removedOverAmortisation = (decision.selfHost.own.monthlyUSD - own.monthlyUSD) * 36
    assert.ok(removedOverAmortisation >= decision.selfHost.capexUSD * 0.9,
      'the whole amortisation must come out, not part of it')
    assert.ok(removedOverAmortisation <= decision.selfHost.capexUSD * 1.5,
      'and only the amortisation, plus the overhead levied on it')
  })

  test('servesPerDay is physical capacity for a fleet, not a cost crossover', () => {
    const budget = computeBudget(QS, feed, gpuFeed, orSnap)
    const decision = computeDecision(QS, feed, gpuFeed, orSnap)
    const page = pageEstimate(WORKLOAD_SHAPES.find((s) => s.id === 'chat'))

    for (const id of ['own', 'rent']) {
      const o = budget.options.find((x) => x.id === id)
      assert.equal(o.servesPerDay, Math.round(page.e.fleetCeilingPerDay),
        `${id}: the page reads fleetCeilingPerDay here`)
    }
    // The field it used to read is a different quantity, and the gap is large
    // enough to invert which option serves more.
    assert.notEqual(decision.selfHost.fleetCeilingPerDay, decision.selfHost.breakEvenTokensPerDay)
  })
})
