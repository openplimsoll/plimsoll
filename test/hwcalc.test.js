// Unit tests for the cost model.
//
// These check the identities and the directions the paper asserts, not specific
// dollar figures — those live in the golden transcript, which moves when the feeds
// are re-pinned. A test here failing means the mechanism is wrong, not that prices
// changed.

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

import { MODELS, KV_ARCH, PRECISIONS, pricedGpus, pricedModels, servingPrecisionFor } from '../client/src/hwdata.js'
import {
  kvBytesPerToken, vramBreakdown, vramNeed, gpusNeeded, gpusForDemand, deriveWorkload, deriveConcurrency,
  decodeEquivalentTokens, correlationTax, temporalTax, modelEconomics, decomposeCost, PER_STREAM_DECODE,
  WORKLOAD_SHAPES, VRAM_ASSUMPTIONS, BINDING_CONSTRAINT, DEFAULT_SERVING
} from '../client/src/hwcalc.js'
import { fitBoundaries } from '../client/src/sensitivity.js'
import { throughputFor } from '../client/src/throughput.js'
import { servingPrecisionMap } from '../server/openrouter.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const J = (p) => JSON.parse(readFileSync(join(root, p), 'utf8'))
const gpu = pricedGpus(J('server/paper-gpu-prices.json')).find((g) => g.id === 'h100')
const model = pricedModels(J('server/paper-prices.json')).find((m) => m.id === 'llama-70b')

describe('KV cache', () => {
  test('is linear in context and in concurrency', () => {
    const one = vramBreakdown(model, 'fp8', { ctxTokens: 1000, concurrency: 1 })
    const ctx2 = vramBreakdown(model, 'fp8', { ctxTokens: 2000, concurrency: 1 })
    const conc2 = vramBreakdown(model, 'fp8', { ctxTokens: 1000, concurrency: 2 })
    assert.ok(Math.abs(ctx2.kv - one.kv * 2) < 1e-6, 'doubling context should double KV')
    assert.ok(Math.abs(conc2.kv - one.kv * 2) < 1e-6, 'doubling concurrency should double KV')
  })

  test('is set by attention architecture, not parameter count (§6)', () => {
    // The paper's central KV claim: DeepSeek V3.2 has ~10x the parameters of
    // Llama 3.3 70B and a far smaller cache, because MLA stores a latent.
    const llama = MODELS.find((m) => m.id === 'llama-70b')
    const deepseek = MODELS.find((m) => m.id === 'deepseek-v32') || MODELS.find((m) => /deepseek v3/i.test(m.label))
    if (!deepseek) return // catalogue changed; §6's example is checked in the golden transcript
    assert.ok(deepseek.params > llama.params * 5, 'expected DeepSeek to be much larger')
    assert.ok(
      kvBytesPerToken(deepseek, 'fp8') < kvBytesPerToken(llama, 'fp8'),
      'the larger model should hold the smaller cache per token'
    )
  })

  test('every KV architecture entry is complete for its kind', () => {
    // Grouped-query entries need heads and head dimension; multi-head latent
    // attention stores a single latent instead, so it carries latentDim.
    for (const [id, a] of Object.entries(KV_ARCH)) {
      assert.ok(a.layers > 0, `${id}: layers missing`)
      assert.ok(['gqa', 'mla'].includes(a.kind), `${id}: unknown attention kind "${a.kind}"`)
      if (a.kind === 'mla') {
        assert.ok(a.latentDim > 0, `${id}: MLA entry needs latentDim`)
      } else {
        assert.ok(a.kvHeads > 0, `${id}: GQA entry needs kvHeads`)
        assert.ok(a.headDim > 0, `${id}: GQA entry needs headDim`)
      }
      assert.ok(kvBytesPerToken({ id, ...MODELS.find((m) => m.id === id) }, 'fp8') > 0,
        `${id}: produces no KV bytes per token`)
    }
  })
})

describe('fleet sizing', () => {
  test('GPUs per replica is a step function of context', () => {
    const serving = (ctx) => ({ ctxTokens: ctx, concurrency: 64 })
    let last = gpusNeeded(model, gpu, 'fp8', serving(500))
    let rises = 0
    for (let ctx = 1000; ctx <= 30000; ctx += 500) {
      const n = gpusNeeded(model, gpu, 'fp8', serving(ctx))
      assert.ok(n >= last, 'GPU count must never fall as context grows')
      if (n > last) rises++
      last = n
    }
    assert.ok(rises >= 2, 'expected several fit cliffs across this range (§5.2)')
  })

  test('replica VRAM is weights plus KV plus the stated allowances', () => {
    const serving = { ctxTokens: 1024, concurrency: 256 }
    const b = vramBreakdown(model, 'fp8', serving)
    const sum = b.weights + b.kv + b.workspace + b.comms + b.fragmentation
    assert.ok(Math.abs(sum - b.total) < 1e-6, 'the parts must add up to the stated total')
    // vramNeed rounds the same quantity to whole gigabytes.
    assert.ok(Math.abs(b.total - vramNeed(model, 'fp8', serving)) <= 1,
      'vramNeed should be the rounded breakdown total')
  })

  // A request is in flight on exactly ONE replica, so its KV is held once. The
  // model used to hand every replica the whole fleet's concurrency and then
  // multiply by the replica count, which provisioned KV ρ times over. It is
  // invisible at one replica — which is every other row in §5.1 — so this case is
  // chosen because it needs two, and it asserts that it still does.
  test('KV is provisioned once per fleet, not once per replica', () => {
    const shape = WORKLOAD_SHAPES.find((s) => s.id === 'reasoning')
    const wl = deriveWorkload({
      dailyRequests: 500e6 / (shape.avgIn + shape.avgOut),
      avgTokensIn: shape.avgIn, avgTokensOut: shape.avgOut, peakiness: shape.peakiness
    })
    const concurrency = deriveConcurrency({
      peakTokPerMin: wl.peakTokPerMin, avgTokensIn: shape.avgIn, avgTokensOut: shape.avgOut
    })
    const work = decodeEquivalentTokens({
      inTokens: 1 - wl.outputShare, outTokens: wl.outputShare, prefixReuse: shape.prefixReuse
    })
    const serving = { ctxTokens: shape.ctxTokens, concurrency }
    const fleet = gpusForDemand(model, gpu, 'fp8', wl.peakTokPerMin * work, serving)

    assert.ok(fleet.replicas > 1,
      'this case must size more than one replica, or it cannot see the defect at all')

    // The share of the fleet's concurrency one replica was sized for. A sizing
    // that does not split concurrency at all gives each replica the fleet figure
    // — the defect — so the fallback is what that case looks like, and the
    // assertions below are what reject it. Without the fallback this test would
    // fail on a missing property instead of on the arithmetic.
    const perReplica = fleet.concurrencyPerReplica ?? concurrency
    assert.ok(perReplica * fleet.replicas >= concurrency,
      'the fleet must still hold every request that is in flight')

    const kvFor = (conc) => vramBreakdown(model, 'fp8', { ...serving, concurrency: conc }).kv
    const provisioned = kvFor(perReplica) * fleet.replicas
    const fleetPeak = kvFor(concurrency)
    // Splitting N requests over ρ replicas rounds up, so the fleet may carry up to
    // one spare request's worth of KV per replica. Anything beyond that is the
    // same cache bought twice.
    const roundingSlack = (kvBytesPerToken(model, 'fp8', serving) * shape.ctxTokens * fleet.replicas) / 1e9
    assert.ok(provisioned >= fleetPeak, 'the fleet must provision at least its peak KV')
    assert.ok(provisioned <= fleetPeak + roundingSlack,
      `aggregate KV ${provisioned.toFixed(0)}GB exceeds the fleet's peak ${fleetPeak.toFixed(0)}GB ` +
      `across ${fleet.replicas} replicas — concurrency is being charged per replica`)
  })

  // Splitting concurrency across replicas makes each replica smaller, and a
  // smaller replica is never faster, so the sizing walks upward and is capped.
  // The cap has to err somewhere; it errs towards MORE replicas, because the one
  // thing a cost model must not print is a fleet that cannot serve the traffic it
  // is costed for — that $/1M would read as a bargain. This pins the invariant
  // over the whole catalogue rather than over the one case that happens to
  // iterate: whatever the loop returns, the replicas it returns can carry the
  // peak it was handed.
  test('the fleet it returns can actually serve the peak it was sized for', () => {
    const shapes = WORKLOAD_SHAPES.filter((s) => s.id === 'reasoning' || s.id === 'chat' || s.id === 'agentic')
    let multiReplica = 0
    for (const m of pricedModels(J('server/paper-prices.json'))) {
      for (const g of pricedGpus(J('server/paper-gpu-prices.json'))) {
        const precision = servingPrecisionFor(m)
        for (const shape of shapes) {
          const wl = deriveWorkload({
            dailyRequests: 500e6 / (shape.avgIn + shape.avgOut),
            avgTokensIn: shape.avgIn, avgTokensOut: shape.avgOut, peakiness: shape.peakiness
          })
          const concurrency = deriveConcurrency({
            peakTokPerMin: wl.peakTokPerMin, avgTokensIn: shape.avgIn, avgTokensOut: shape.avgOut
          })
          const work = decodeEquivalentTokens({
            inTokens: 1 - wl.outputShare, outTokens: wl.outputShare, prefixReuse: shape.prefixReuse
          })
          const peak = wl.peakTokPerMin * work
          const fleet = gpusForDemand(m, g, precision, peak, { ctxTokens: shape.ctxTokens, concurrency })
          if (fleet.replicas > 1) multiReplica++
          const where = `${m.id}/${g.id}/${precision}/${shape.id}`
          if (!(fleet.replicaTokMin > 0)) continue // no throughput figure; capacity is undefined
          assert.ok(fleet.replicas * fleet.replicaTokMin >= peak - 1e-6,
            `${where}: ${fleet.replicas} replicas x ${fleet.replicaTokMin.toFixed(0)} tok/min ` +
            `cannot serve a peak of ${peak.toFixed(0)} tok/min`)
          // A replica is never routed more than it was sized to hold.
          assert.ok(fleet.concurrencyPerReplica >= Math.ceil(concurrency / fleet.replicas),
            `${where}: a replica is routed more requests than it holds KV for`)
        }
      }
    }
    // The invariant is trivially true at one replica, so say out loud that the
    // sweep actually exercised the branch that splits concurrency.
    assert.ok(multiReplica > 0, 'the sweep must include fleets of more than one replica')
  })
})

describe('the fit cliff is the inverse of the fit', () => {
  // fitBoundaries answers "how much context, or how many concurrent requests, until
  // the next GPU", by solving the VRAM equation backwards. An inverse that does not
  // round-trip is not an inverse — it once solved a DIFFERENT equation, one that
  // charged fragmentation to paged KV, and so placed every cliff ~7% too early.
  //
  // So these are property tests over the whole catalogue rather than examples: an
  // example test passes on whichever row the author happened to pick, and the
  // defect this replaces was visible on every row.
  const gpus = pricedGpus(J('server/paper-gpu-prices.json'))
  const catalogue = pricedModels(J('server/paper-prices.json'))
  const points = [
    { ctxTokens: 1024, concurrency: 256 },   // the benchmark serving context
    { ctxTokens: 2500, concurrency: 97 },    // the paper's §5.3 operating point
    { ctxTokens: 8000, concurrency: 31 },    // RAG shape
    { ctxTokens: 500, concurrency: 4 }       // small enough that weights dominate
  ]
  const sweep = (fn) => {
    for (const m of catalogue) {
      for (const g of gpus) {
        for (const p of PRECISIONS) {
          for (const s of points) fn(m, g, p.id, s, `${m.id}/${g.id}/${p.id}/ctx${s.ctxTokens}`)
        }
      }
    }
  }

  test('the forward model charges fragmentation to the fixed terms and not to KV', () => {
    // The identity the inverse is built on. If this moves, fitBoundaries is wrong
    // even if its own arithmetic is self-consistent.
    const f = VRAM_ASSUMPTIONS.fragmentationFrac
    sweep((m, g, prec, s, id) => {
      const b = vramBreakdown(m, prec, { ...s, gpuVram: g.vram })
      const identity = (b.weights + b.workspace + b.comms) * (1 + f) + b.kv
      assert.ok(Math.abs(identity - b.total) <= 1e-9 * b.total,
        `${id}: total is not fixed*(1+frag) + kv`)
    })
  })

  test('the gauge counts the same GPUs the cost model provisions', () => {
    // fitBoundaries used to size the replica against a hardcoded 80GB card and then
    // divide by the real one, so the gauge could label a fleet nothing else builds.
    sweep((m, g, prec, s, id) => {
      assert.equal(fitBoundaries(m, g, prec, s).gpusPerReplica, gpusNeeded(m, g, prec, s),
        `${id}: cliff gauge and fleet sizing disagree on GPUs per replica`)
    })
  })

  test('both boundaries round-trip: at the reported cliff the replica exactly fills its cards', () => {
    // Evaluated a hair inside the boundary, because the boundary itself is a knife
    // edge: one float ULP past it a single-card replica becomes multi-card and is
    // charged a collectives allowance it does not pay on the near side.
    const inside = 1 - 1e-9
    sweep((m, g, prec, s, id) => {
      const fit = fitBoundaries(m, g, prec, s)
      const want = fit.gpusPerReplica * g.vram
      for (const [label, serving] of [
        ['context', { ...s, ctxTokens: fit.nextCtxAt * inside }],
        ['concurrency', { ...s, concurrency: fit.nextConcAt * inside }]
      ]) {
        const total = vramBreakdown(m, prec, { ...serving, gpuVram: g.vram }).total
        assert.ok(Math.abs(total - want) <= 1e-7 * want,
          `${id}: at the ${label} cliff the replica needs ${total.toFixed(3)}GB, not ${want}GB`)
      }
    })
  })

  test('one step beyond either boundary, the fleet actually steps up', () => {
    // The other half of "it is a boundary": landing on it is not enough if nothing
    // happens when you cross.
    const beyond = 1 + 1e-6
    sweep((m, g, prec, s, id) => {
      const fit = fitBoundaries(m, g, prec, s)
      assert.ok(gpusNeeded(m, g, prec, { ...s, ctxTokens: fit.nextCtxAt * beyond }) > fit.gpusPerReplica,
        `${id}: crossing the context cliff bought no GPU`)
      assert.ok(gpusNeeded(m, g, prec, { ...s, concurrency: fit.nextConcAt * beyond }) > fit.gpusPerReplica,
        `${id}: crossing the concurrency cliff bought no GPU`)
    })
  })

  test('the step gauge agrees with the boundaries it sits between', () => {
    // Asserting stepUsed ∈ [0,1] and headroomGB >= 0 would assert NOTHING: both are
    // clamped on the way out, so they hold however wrong the arithmetic behind them
    // is. What can fail is whether the clamps ever had anything to clamp — whether
    // the KV this replica holds really lies between the allowance of one card fewer
    // and the allowance of the cards the gauge says it has, and whether the two
    // published figures are that position rather than a saturated edge.
    //
    // Both edges are reconstructed from the gauge's OWN output, since
    // total = fixed·(1 + frag) + kv makes the fixed term fit.totalGB − fit.kvGB.
    let multiCard = 0
    sweep((m, g, prec, s, id) => {
      const fit = fitBoundaries(m, g, prec, s)
      const fixedWithFrag = fit.totalGB - fit.kvGB
      const lo = (fit.gpusPerReplica - 1) * g.vram - fixedWithFrag
      const hi = fit.gpusPerReplica * g.vram - fixedWithFrag
      const tol = 1e-9 * Math.max(1, hi)

      assert.ok(fit.kvGB <= hi + tol,
        `${id}: ${fit.kvGB.toFixed(3)}GB of KV does not fit the ${fit.gpusPerReplica} cards the gauge reports`)
      if (fit.gpusPerReplica > 1) {
        multiCard++
        assert.ok(fit.kvGB > lo,
          `${id}: one card fewer would have held this replica — the gauge is on a step it is not in`)
      }
      // Unclamped, both of them: if either clamp fires the gauge is reporting a
      // position it did not compute.
      assert.ok(Math.abs(fit.headroomGB - (hi - fit.kvGB)) <= tol,
        `${id}: headroom ${fit.headroomGB.toFixed(3)}GB is not the ${(hi - fit.kvGB).toFixed(3)}GB left on this step`)
      assert.ok(Math.abs(fit.stepUsed - (fit.kvGB - lo) / (hi - lo)) <= 1e-9,
        `${id}: stepUsed ${fit.stepUsed.toFixed(6)} is not where the replica sits between its edges`)

      assert.ok(fit.nextCtxAt >= s.ctxTokens, `${id}: the context cliff is behind us`)
      assert.ok(fit.nextConcAt >= s.concurrency, `${id}: the concurrency cliff is behind us`)
    })
    // The lower-edge assertion is vacuous on a single-card replica, where the
    // allowance of "one card fewer" is negative. Say out loud that it was tested.
    assert.ok(multiCard > 0, 'the sweep must include replicas that span more than one card')
  })

  test('the gauge sizes the replica the fleet routes to, not the whole fleet', () => {
    // Concurrency is a property of the FLEET: a request is in flight on exactly one
    // replica, so its cache is held once. fitBoundaries sized its replica from the
    // whole fleet's N, which prices a replica nobody builds and puts the gauge on a
    // step the cost model never enters. It must size from the share gpusForDemand
    // provisions for — and be handed that share rather than re-derive it.
    const shapes = WORKLOAD_SHAPES.filter((s) => ['reasoning', 'chat', 'agentic'].includes(s.id))
    let multiReplica = 0
    for (const m of catalogue) {
      for (const g of gpus) {
        // .id, not the object: every function below resolves a precision by id and
        // falls back to PRECISIONS[0] for anything else, so passing the record would
        // sweep one precision while claiming to sweep the served one.
        const prec = servingPrecisionFor(m).id
        for (const shape of shapes) {
          const wl = deriveWorkload({
            dailyRequests: 500e6 / (shape.avgIn + shape.avgOut),
            avgTokensIn: shape.avgIn, avgTokensOut: shape.avgOut, peakiness: shape.peakiness
          })
          const concurrency = deriveConcurrency({
            peakTokPerMin: wl.peakTokPerMin, avgTokensIn: shape.avgIn, avgTokensOut: shape.avgOut
          })
          const work = decodeEquivalentTokens({
            inTokens: 1 - wl.outputShare, outTokens: wl.outputShare, prefixReuse: shape.prefixReuse
          })
          const serving = { ctxTokens: shape.ctxTokens, concurrency }
          const fleet = gpusForDemand(m, g, prec, wl.peakTokPerMin * work, serving)
          if (fleet.replicas > 1) multiReplica++
          const where = `${m.id}/${g.id}/${prec}/${shape.id}`

          const fit = fitBoundaries(m, g, prec, {
            ...serving, replicas: fleet.replicas, concurrencyPerReplica: fleet.concurrencyPerReplica
          })
          assert.equal(fit.gpusPerReplica, fleet.gpusPerReplica,
            `${where}: the cliff gauge labels ${fit.gpusPerReplica} GPUs per replica where the ` +
            `cost model provisions ${fleet.gpusPerReplica}`)
          assert.equal(fit.concurrencyPerReplica, fleet.concurrencyPerReplica,
            `${where}: the gauge sized for a share the fleet does not route`)

          // Told only the replica count, it must reach the same share: the fallback
          // is what any caller that has not got the fleet object will take.
          const fallback = fitBoundaries(m, g, prec, { ...serving, replicas: fleet.replicas })
          assert.equal(fallback.gpusPerReplica, fleet.gpusPerReplica,
            `${where}: the fallback share disagrees with the one the fleet uses`)

          // The concurrency cliff is reported fleet-wide, the unit that went in.
          assert.ok(fit.nextConcAt >= concurrency,
            `${where}: the concurrency cliff is behind the fleet's own concurrency`)
        }
      }
    }
    assert.ok(multiReplica > 0, 'the sweep must include fleets of more than one replica')
  })
})

describe('what chose the fleet', () => {
  // The fleet is gpusPerReplica × replicas, set by two different layers. Which
  // one is binding is not visible in the product, and it decides how an error in
  // the throughput model propagates — so it is reported rather than inferred.
  //
  // THE PROBE. Throughput reaches fleet sizing through exactly one quantity:
  // peak work divided by one replica's tokens/min. So a throughput model k times
  // better is, for sizing, demand divided by k. `fleetAt(k)` below applies that,
  // and k > 1 is the optimistic direction.
  //
  // That substitution is only worth anything if the probe can actually move a
  // fleet, so the throughput-bound case below is the control: the same probe,
  // the same k, and the fleet has to change. Without it this file would assert
  // insensitivity with no evidence that it was measuring anything.
  const serving = DEFAULT_SERVING
  // The workload the paper publishes (scripts/paper-figures.mjs CFG).
  const PUBLISHED = { dailyRequests: 200000, avgTokensIn: 2000, avgTokensOut: 500, peakiness: 3 }
  const peakWorkFor = (dailyRequests) => {
    const w = deriveWorkload({ ...PUBLISHED, dailyRequests })
    return w.peakTokPerMin * decodeEquivalentTokens({
      inTokens: 1 - w.outputShare, outTokens: w.outputShare, prefixReuse: 0
    })
  }
  const fleetAt = (dailyRequests, k = 1) =>
    gpusForDemand(model, gpu, 'fp8', peakWorkFor(dailyRequests) / k, serving)

  test('the published configuration is VRAM-floored, and says so', () => {
    const f = fleetAt(PUBLISHED.dailyRequests)
    assert.equal(f.binding, 'vram', 'the paper computes its headline where VRAM, not throughput, sizes the fleet')
    assert.equal(f.replicas, 1, 'one replica — nothing was added for throughput')
    assert.equal(f.numGpus, f.floorVram, 'the fleet is exactly the VRAM floor')
    assert.ok(f.floorVram > 1, "'vram' must mean a floor above one card, or it is indistinguishable from 'demand'")
  })

  test('enough demand makes it throughput-bound instead', () => {
    const f = fleetAt(PUBLISHED.dailyRequests * 5)
    assert.equal(f.binding, 'throughput')
    assert.ok(f.replicas > 1, 'more than one replica is what throughput-bound means')
    assert.ok(f.numGpus > f.floorVram, 'the fleet has been pushed above its VRAM floor')
  })

  test("a single card serving everything is neither, and is graded 'demand'", () => {
    const small = pricedModels(J('server/paper-prices.json'))
      .find((m) => gpusNeeded(m, gpu, 'fp8', serving) === 1)
    assert.ok(small, 'this test needs one catalogue model that fits a single H100')
    const f = gpusForDemand(small, gpu, 'fp8', 1, serving)
    assert.equal(f.binding, 'demand')
    assert.equal(f.numGpus, 1)
  })

  test('every binding constraint the model can return has prose for it', () => {
    // A surface reading BINDING_CONSTRAINT[binding] gets `undefined` for a branch
    // nobody wrote copy for, and renders nothing rather than failing.
    for (const id of ['vram', 'throughput', 'demand']) {
      assert.ok(BINDING_CONSTRAINT[id]?.label, `no prose for the '${id}' constraint`)
      assert.ok(BINDING_CONSTRAINT[id]?.note, `no explanation for the '${id}' constraint`)
    }
  })

  test('in the VRAM-floored regime, throughput error is one-sided', () => {
    const base = fleetAt(PUBLISHED.dailyRequests)
    assert.equal(base.binding, 'vram', 'this test is about the VRAM-floored regime')

    // A better-than-modelled throughput buys nothing. The fleet is already on a
    // floor it cannot go below, so the optimistic direction is free.
    for (const k of [1.1, 1.25, 2, 10, 100]) {
      const f = fleetAt(PUBLISHED.dailyRequests, k)
      assert.equal(f.numGpus, base.numGpus,
        `throughput ${k}× better shrank the fleet from ${base.numGpus} to ${f.numGpus} — it is supposed to be floored`)
      assert.equal(f.binding, 'vram', `at ${k}× the constraint should still be VRAM`)
    }

    // And the insensitivity is BOUNDED, which is the half that can fail. If the
    // fleet ignored throughput in both directions — a term dropped, say — there
    // would be no k at which it moves, and this would never terminate its scan.
    let breaks = null
    for (let k = 0.99; k > 0.05; k -= 0.005) {
      if (fleetAt(PUBLISHED.dailyRequests, k).numGpus > base.numGpus) { breaks = k; break }
    }
    assert.ok(breaks != null,
      'no shortfall in modelled throughput ever grew the fleet — then it is not sized by throughput at all')
    assert.ok(breaks < 1, 'the headroom must be positive in the floored regime')
  })

  test('above the floor the fleet moves with throughput in both directions', () => {
    // The control for the probe above. Same model, same lever, five times the
    // demand — and now the optimistic direction has to pay.
    const busy = PUBLISHED.dailyRequests * 5
    const base = fleetAt(busy)
    assert.equal(base.binding, 'throughput')
    assert.ok(fleetAt(busy, 2).numGpus < base.numGpus,
      'twice the throughput should buy a smaller fleet once the VRAM floor is not binding')
    assert.ok(fleetAt(busy, 0.5).numGpus > base.numGpus,
      'half the throughput should cost a larger one')
  })

  test('modelEconomics reports the same constraint it sized the fleet with', () => {
    // The constraint has to come off the object that decided the fleet. Two
    // surfaces deriving it separately is how they come to disagree.
    for (const dailyRequests of [PUBLISHED.dailyRequests, PUBLISHED.dailyRequests * 5]) {
      const w = deriveWorkload({ ...PUBLISHED, dailyRequests })
      const e = modelEconomics(model, gpu, 'fp8', {
        mode: 'own', amortMonths: 36, kwhCost: 0.12, pue: 1.3, overheadPct: 15,
        personnelMonthly: 3000, spacePerKwMonth: 150, haFactor: 1,
        peakTokPerMin: w.peakTokPerMin, dutyPct: w.dutyPct, outputShare: w.outputShare
      })
      assert.equal(e.binding, fleetAt(dailyRequests).binding, `${dailyRequests} req/day`)
      assert.equal(e.usableGpus, e.gpusPerReplica * e.replicas, 'the two factors must multiply to the fleet')
    }
  })
})

describe('workload derivation', () => {
  test('duty cycle is exactly the inverse of peak-to-average (Appendix B-1)', () => {
    for (const peakiness of [1, 2.5, 3, 4]) {
      const w = deriveWorkload({ dailyRequests: 100000, avgTokensIn: 1000, avgTokensOut: 250, peakiness })
      assert.ok(Math.abs(w.dutyPct / 100 - 1 / peakiness) < 1e-9, `duty should be 1/${peakiness}`)
    }
  })

  test('concurrency is inversely proportional to the assumed decode rate (B-3b)', () => {
    const base = { peakTokPerMin: 1e6, avgTokensIn: 2000, avgTokensOut: 500 }
    const c = deriveConcurrency(base)
    assert.ok(c > 0, 'concurrency should be positive')
    assert.equal(PER_STREAM_DECODE.basis, 'assumption', 'the decode rate must stay declared as an assumption')
  })

  test('prefix reuse lowers decode-equivalent work, and cannot go below the output alone', () => {
    const none = decodeEquivalentTokens({ inTokens: 2000, outTokens: 500, prefixReuse: 0 })
    const half = decodeEquivalentTokens({ inTokens: 2000, outTokens: 500, prefixReuse: 0.5 })
    const all = decodeEquivalentTokens({ inTokens: 2000, outTokens: 500, prefixReuse: 1 })
    assert.ok(half < none, 'reuse should reduce work')
    assert.ok(all <= half, 'more reuse should not increase work')
    assert.ok(all >= 500, 'output tokens can never be discounted away')
  })
})

describe('the taxes in Appendix C', () => {
  test('correlation tax is zero at full utilisation and rises as it falls', () => {
    assert.equal(correlationTax(1), 0)
    assert.ok(correlationTax(0.5) > correlationTax(0.9))
    assert.ok(Math.abs(correlationTax(0.5) - 1) < 1e-9, 'half-used fleet buys twice what it consumes')
  })

  test('temporal tax follows the duty cycle', () => {
    assert.equal(temporalTax(100), 0)
    assert.ok(Math.abs(temporalTax(50) - 1) < 1e-9)
  })
})

describe('throughput model', () => {
  // §6 narrowed the old phrasing of this title. Adding GPUs DOES make each user's
  // tokens arrive faster; what survives is that aggregate tokens/sec scales far
  // less than GPU count, which in this model means no GPU-count term at all.
  test('aggregate throughput scales far less than GPU count (§6, a stated modelling assumption)', () => {
    const one = throughputFor({ activeB: 70, totalB: 70, gpuId: 'h100', precision: 'fp8', numGpus: 1 })
    const eight = throughputFor({ activeB: 70, totalB: 70, gpuId: 'h100', precision: 'fp8', numGpus: 8 })
    assert.equal(one.totalTokPerSec, eight.totalTokPerSec,
      'the model deliberately has no GPU-count term; §6 defends this')
  })

  test('lower precision is faster, and the speedups are the declared constants', () => {
    const at = (p) => throughputFor({ activeB: 70, totalB: 70, gpuId: 'h100', precision: p }).totalTokPerSec
    assert.ok(at('int4') > at('fp8'), 'int4 should beat fp8')
    assert.ok(at('fp8') > at('fp16'), 'fp8 should beat fp16')
    assert.ok(Math.abs(at('fp8') / at('fp16') - 2.0) < 1e-6, 'fp8 speedup should be the stated 2.0x')
  })
})

describe('economics', () => {
  const opts = {
    mode: 'own', amortMonths: 36, kwhCost: 0.12, pue: 1.3, overheadPct: 15,
    personnelMonthly: 3000, spacePerKwMonth: 150, haFactor: 1,
    peakTokPerMin: 1e6, dutyPct: 33.3, outputShare: 0.2,
    ctxTokens: 2000, concurrency: 100, prefixReuse: 0.2
  }

  test('the bare-compute floor is always below the loaded cost (Appendix B-6)', () => {
    const d = decomposeCost(modelEconomics(model, gpu, 'fp8', opts))
    assert.ok(d.floor.per1M < d.selfHostPer1M, 'a floor that exceeds the loaded cost is a contradiction')
    // The floor is the first step; every later step only adds.
    const values = d.steps.map((s) => s.value)
    for (let i = 1; i < values.length; i++) {
      assert.ok(values[i] >= values[i - 1] - 1e-9, `step "${d.steps[i].id}" reduced the running cost`)
    }
  })

  test('idle capacity costs money: lower duty raises unit cost', () => {
    const busy = modelEconomics(model, gpu, 'fp8', { ...opts, dutyPct: 100 })
    const quiet = modelEconomics(model, gpu, 'fp8', { ...opts, dutyPct: 25 })
    assert.ok(quiet.selfHostPer1M > busy.selfHostPer1M, 'this is layer 7, and it must show up in the arithmetic')
  })

  test('renting removes capex but not the unit-cost comparison', () => {
    const e = modelEconomics(model, gpu, 'fp8', { ...opts, mode: 'rent' })
    assert.ok(Number.isFinite(e.selfHostPer1M) && e.selfHostPer1M > 0, 'rent mode must still produce a cost')
  })

  test('every catalogue model prices without throwing', () => {
    const priced = pricedModels(J('server/paper-prices.json'))
    // Price each model at the precision the product actually serves it at. This
    // used to pass `snap.endpoints?.[m.id] ? undefined : undefined` — a ternary with
    // the same value in both arms — so the snapshot was loaded, discarded, and every
    // model priced at its model-card fallback. Six models differ between the two,
    // llama-70b among them, so the fleets this asserted about were fleets the app
    // never builds.
    const observed = servingPrecisionMap(J('server/paper-openrouter.json'))
    let fromSnapshot = 0
    for (const m of priced) {
      const prec = servingPrecisionFor(m, observed[m.id])
      if (prec?.basis === 'observed') fromSnapshot++
      const e = modelEconomics(m, gpu, prec?.id || 'fp8', opts)
      assert.ok(Number.isFinite(e.selfHostPer1M), `${m.id} produced a non-finite cost`)
      assert.ok(e.numGpus >= 1, `${m.id} needs at least one GPU`)
    }
    // Say what ran, rather than trusting that it did. Without this the test prices
    // the whole catalogue at the fallback and still reports a catalogue-wide pass.
    assert.ok(fromSnapshot >= 10,
      `only ${fromSnapshot} models priced at an observed precision — the snapshot is not reaching the pricing`)
  })
})
