import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

import {
  ESTIMATE_DEFAULTS, decodeEstimateSearch, encodeEstimateSearch,
  FIT_DEFAULTS, decodeFitSearch, encodeFitSearch, fitBoxFor
} from '../client/src/urlState.js'
import { whatFitsOn } from '../client/src/fit.js'
import { GPUS, MODELS, PRECISIONS, pricedGpus, pricedModels, servingPrecisionFor } from '../client/src/hwdata.js'
import { TRAFFIC_SHAPES, WORKLOAD_SHAPES } from '../client/src/hwcalc.js'
import { calculateEstimate } from '../client/src/estimate.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const readJson = (p) => JSON.parse(readFileSync(join(root, p), 'utf8'))
const models = pricedModels(readJson('server/paper-prices.json'))
const gpu = pricedGpus(readJson('server/paper-gpu-prices.json')).find((g) => g.id === 'h100')

// Compute the Decide view's economic estimate from a URL-restorable state object.
function estimateForState(s) {
  const model = models.find((m) => m.id === s.modelId) || models[0]
  const shape = WORKLOAD_SHAPES.find((w) => w.id === s.shapeId) || WORKLOAD_SHAPES[0]
  const precision = s.precisionOverride || servingPrecisionFor(model).id
  return calculateEstimate({
    model, gpu, precision, shape, ...s
  }).e
}

describe('shareable estimate URL state', () => {
  test('default state encodes to an empty query string and empty search restores defaults', () => {
    assert.equal(encodeEstimateSearch(ESTIMATE_DEFAULTS), '')
    assert.deepEqual(decodeEstimateSearch(''), ESTIMATE_DEFAULTS)
  })

  test('hand-written query string restores model and workload inputs', () => {
    const decoded = decodeEstimateSearch('?model=qwen-72b&req=500000&in=4000&out=800')
    assert.equal(decoded.modelId, 'qwen-72b')
    assert.equal(decoded.dailyRequests, 500000)
    assert.equal(decoded.avgIn, 4000)
    assert.equal(decoded.avgOut, 800)
  })

  test('round-trip in requests mode produces readable params and preserves the estimate', () => {
    const custom = {
      ...ESTIMATE_DEFAULTS,
      modelId: 'deepseek-v3',
      shapeId: 'agentic',
      dailyRequests: 750000,
      avgIn: 12000,
      avgOut: 600,
      peakiness: 4,
      cacheHitPct: 45,
      batchPct: 20,
      precisionOverride: 'int4'
    }

    const qs = encodeEstimateSearch(custom)
    assert.ok(qs.startsWith('?'))
    assert.ok(qs.includes('model=deepseek-v3'))
    assert.ok(qs.includes('req=750000'))
    assert.ok(qs.includes('in=12000'))
    assert.ok(qs.includes('out=600'))

    const restored = decodeEstimateSearch(qs)
    assert.deepEqual(restored, custom)

    const before = estimateForState(custom)
    const after = estimateForState(restored)
    assert.equal(after.numGpus, before.numGpus)
    assert.equal(after.selfHostMonthly, before.selfHostMonthly)
    assert.equal(after.apiMonthly, before.apiMonthly)
    assert.equal(after.selfHostPer1M, before.selfHostPer1M)
    assert.equal(after.apiPer1M, before.apiPer1M)
    assert.equal(after.breakEvenDuty, before.breakEvenDuty)
    assert.equal(after.winsSelfHost, before.winsSelfHost)
  })

  test('round-trip in peak mode with sovereignty preserves the estimate', () => {
    const custom = {
      ...ESTIMATE_DEFAULTS,
      modelId: 'qwen-72b',
      shapeId: 'coding',
      inputMode: 'peak',
      rawPeak: 250000,
      rawDuty: 65,
      avgIn: 8000,
      avgOut: 1500,
      sovereign: true,
      precisionOverride: 'fp16'
    }

    const qs = encodeEstimateSearch(custom)
    const restored = decodeEstimateSearch(qs)
    assert.deepEqual(restored, custom)

    const before = estimateForState(custom)
    const after = estimateForState(restored)
    assert.equal(after.numGpus, before.numGpus)
    assert.equal(after.selfHostMonthly, before.selfHostMonthly)
    assert.equal(after.apiMonthly, before.apiMonthly)
    assert.equal(after.breakEvenDuty, before.breakEvenDuty)
  })

  test('the landing defaults are the workload shape they claim to be', () => {
    const chat = WORKLOAD_SHAPES.find((w) => w.id === ESTIMATE_DEFAULTS.shapeId)
    assert.ok(chat, 'the default shapeId must name a real shape')
    assert.equal(ESTIMATE_DEFAULTS.avgIn, chat.avgIn)
    assert.equal(ESTIMATE_DEFAULTS.avgOut, chat.avgOut)
    assert.equal(ESTIMATE_DEFAULTS.peakiness, chat.peakiness)

    // Decide applies a shape's token sizes only when its control is clicked, so
    // the test that matters is what clicking the ALREADY-SELECTED shape does. It
    // used to rewrite the URL to ?in=1000&out=400 and move the neocloud bill 41%
    // without changing one word of what the page claimed to be showing.
    const clicked = {
      ...ESTIMATE_DEFAULTS, avgIn: chat.avgIn, avgOut: chat.avgOut, peakiness: chat.peakiness
    }
    assert.equal(encodeEstimateSearch(clicked), '',
      'selecting the shape that is already selected must not change the URL')

    const before = estimateForState(ESTIMATE_DEFAULTS)
    const after = estimateForState(clicked)
    for (const key of ['numGpus', 'selfHostMonthly', 'apiMonthly', 'breakEvenDuty', 'winsSelfHost']) {
      assert.deepEqual(after[key], before[key], `selecting the selected shape moved ${key}`)
    }
  })

  test('a capital-only budget keeps its horizon in the link', () => {
    const state = { ...ESTIMATE_DEFAULTS, capitalNow: 250000, monthlyBudget: 0, horizonMonths: 240 }
    const qs = encodeEstimateSearch(state)
    assert.ok(qs.includes('hz=240'),
      `a zero monthly budget is a budget, not an absent one — got "${qs}"`)
    assert.equal(decodeEstimateSearch(qs).horizonMonths, 240)
  })

  test('invalid or out-of-range query parameters fall back safely', () => {
    const decoded = decodeEstimateSearch(
      '?model=unknown-model&shape=bogus&mode=invalid&req=-10&in=abc&duty=500&cache=200&peakiness=99&prec=fp4'
    )
    assert.equal(decoded.modelId, ESTIMATE_DEFAULTS.modelId)
    assert.equal(decoded.shapeId, ESTIMATE_DEFAULTS.shapeId)
    assert.equal(decoded.inputMode, ESTIMATE_DEFAULTS.inputMode)
    assert.equal(decoded.dailyRequests, 0)
    assert.equal(decoded.avgIn, ESTIMATE_DEFAULTS.avgIn)
    assert.equal(decoded.rawDuty, 100)
    assert.equal(decoded.cacheHitPct, 95)
    assert.equal(decoded.peakiness, ESTIMATE_DEFAULTS.peakiness)
    assert.equal(decoded.precisionOverride, null)
  })
})

// ROUND-TRIP FIDELITY BY CONSTRUCTION, NOT BY EXAMPLE.
//
// Round-trip used to be checked with two hand-written states, and the fields those
// two happened to leave at their defaults are exactly where the losses were: `hz`
// was dropped whenever the monthly budget was zero, because the guard asked
// whether a sibling field was truthy rather than whether this field differed from
// its own default. Two examples cannot find that; a sweep that crosses every
// model, every shape, both input modes, sovereignty both ways and a set of
// deliberately falsy and deliberately extreme values finds it on the first run.
//
// Every assertion below compares all fields at once, so a field added to
// ESTIMATE_DEFAULTS and forgotten in the encoder is a failure rather than a gap.

const VALUE_SETS = [
  { label: 'the landing defaults', values: {} },
  {
    label: 'zero wherever a zero is a legal input',
    values: {
      dailyRequests: 0, avgIn: 0, avgOut: 0, rawPeak: 0, rawDuty: 1,
      cacheHitPct: 0, batchPct: 0, capitalNow: 0, monthlyBudget: 0, horizonMonths: 1
    }
  },
  {
    label: 'a capital-only budget over a long horizon',
    values: { capitalNow: 500000, monthlyBudget: 0, horizonMonths: 240 }
  },
  {
    label: 'a monthly-only budget over a short horizon',
    values: { capitalNow: 0, monthlyBudget: 40000, horizonMonths: 12 }
  },
  {
    label: 'at the top of every clamp',
    values: {
      dailyRequests: 1e9, avgIn: 128000, avgOut: 32000, rawPeak: 5e7, rawDuty: 100,
      cacheHitPct: 95, batchPct: 100, capitalNow: 1e9, monthlyBudget: 1e8, horizonMonths: 240
    }
  }
]

const PRECISION_CHOICES = [null, ...PRECISIONS.map((p) => p.id)]
const FIELDS = Object.keys(ESTIMATE_DEFAULTS)

// Cross everything, rotating peakiness and precision through their own catalogues
// so each value of each is exercised without a fifth nested loop.
function sweep(visit) {
  let n = 0
  for (const model of MODELS) {
    for (const shape of WORKLOAD_SHAPES) {
      for (const inputMode of ['requests', 'peak']) {
        for (const sovereign of [false, true]) {
          for (const { label, values } of VALUE_SETS) {
            const state = {
              ...ESTIMATE_DEFAULTS,
              modelId: model.id,
              shapeId: shape.id,
              inputMode,
              sovereign,
              peakiness: TRAFFIC_SHAPES[n % TRAFFIC_SHAPES.length].id,
              precisionOverride: PRECISION_CHOICES[n % PRECISION_CHOICES.length],
              ...values
            }
            n++
            visit(state, `${model.id}/${shape.id}/${inputMode}/sov=${sovereign}/${label}`)
          }
        }
      }
    }
  }
  return n
}

describe('a shared link reconstructs the sharer’s state, field by field', () => {
  test('decode returns exactly the fields the defaults declare', () => {
    assert.deepEqual(Object.keys(decodeEstimateSearch('')).sort(), [...FIELDS].sort())
  })

  test('encode → decode is the identity for every state in the sweep', () => {
    const lost = []
    const seen = { modelId: new Set(), shapeId: new Set(), inputMode: new Set(), sovereign: new Set(), peakiness: new Set(), precisionOverride: new Set(), horizonMonths: new Set() }
    const cases = sweep((state, where) => {
      for (const key of Object.keys(seen)) seen[key].add(state[key])
      const qs = encodeEstimateSearch(state)
      const restored = decodeEstimateSearch(qs)
      for (const key of FIELDS) {
        if (!Object.is(restored[key], state[key])) {
          lost.push(`${where} — ${key}: ${JSON.stringify(state[key])} → ${JSON.stringify(restored[key])} via "${qs}"`)
        }
      }
    })

    assert.deepEqual(lost.slice(0, 12), [],
      `\n${lost.length} field(s) did not survive a share link:\n  ${lost.slice(0, 12).join('\n  ')}\n`)

    // A sweep that silently stopped crossing things would pass vacuously.
    assert.equal(cases, MODELS.length * WORKLOAD_SHAPES.length * 2 * 2 * VALUE_SETS.length)
    assert.equal(seen.modelId.size, MODELS.length)
    assert.equal(seen.shapeId.size, WORKLOAD_SHAPES.length)
    assert.equal(seen.inputMode.size, 2)
    assert.equal(seen.sovereign.size, 2)
    assert.equal(seen.peakiness.size, TRAFFIC_SHAPES.length)
    assert.equal(seen.precisionOverride.size, PRECISION_CHOICES.length)
    assert.ok(seen.horizonMonths.size >= 3, 'the sweep must vary the horizon')
  })

  test('the reconstructed state prices the same workload, not merely the same fields', () => {
    // Field identity could in principle hold while the estimate differed, if a
    // field were restored into a shape the calculator reads differently. Price a
    // sample of the sweep on both sides and compare every published output.
    const OUTPUTS = ['numGpus', 'selfHostMonthly', 'apiMonthly', 'selfHostPer1M', 'apiPer1M', 'breakEvenDuty', 'winsSelfHost']
    let priced = 0
    const moved = []
    let n = 0
    sweep((state, where) => {
      // Every 23rd case: enough to cross modes, shapes and value sets without
      // running the full cost model thousands of times.
      if (n++ % 23 !== 0) return
      priced++
      const before = estimateForState(state)
      const after = estimateForState(decodeEstimateSearch(encodeEstimateSearch(state)))
      for (const key of OUTPUTS) {
        if (!Object.is(after[key], before[key])) {
          moved.push(`${where} — ${key}: ${before[key]} → ${after[key]}`)
        }
      }
    })

    assert.deepEqual(moved.slice(0, 12), [],
      `\n${moved.length} figure(s) changed on the recipient's page:\n  ${moved.slice(0, 12).join('\n  ')}\n`)
    assert.ok(priced >= 100, `expected a real sample, priced only ${priced} cases`)
  })
})

// ── The fit page's share link ────────────────────────────────────────────────
//
// Same contract as the estimate's, for the same reason: a shared answer that
// reconstructs a different one is worse than a broken link, because it renders.
// The sweep here is over the whole box space rather than a sample, since a fit
// state is five fields and the catalogue of cards is seven.

describe('shareable fit URL state', () => {
  const FIT_VALUES = [
    { ctxTokens: 1024, concurrency: 1, precision: null, vramGB: null },
    { ctxTokens: 4096, concurrency: 8, precision: null, vramGB: null },
    { ctxTokens: 32768, concurrency: 64, precision: 'int4', vramGB: null },
    { ctxTokens: 8192, concurrency: 16, precision: 'fp16', vramGB: 192 },
    { ctxTokens: 2048, concurrency: 256, precision: 'fp8', vramGB: 48 }
  ]

  test('default state encodes to an empty query string and empty search restores defaults', () => {
    assert.equal(encodeFitSearch(FIT_DEFAULTS), '')
    assert.deepEqual(decodeFitSearch(''), FIT_DEFAULTS)
  })

  test('every box in the catalogue survives a round trip, with every field', () => {
    let cases = 0
    const lost = []
    const seen = { gpuId: new Set(), cards: new Set(), precision: new Set(), vramGB: new Set() }
    for (const gpu of GPUS) {
      for (const cards of [1, 2, 3, 4, 8, 19]) {
        for (const values of FIT_VALUES) {
          const state = { gpuId: gpu.id, cards, ...values }
          const restored = decodeFitSearch(encodeFitSearch(state))
          cases++
          for (const key of Object.keys(FIT_DEFAULTS)) {
            seen[key]?.add(state[key])
            if (!Object.is(restored[key], state[key])) {
              lost.push(`${gpu.id}×${cards} ${JSON.stringify(values)} — ${key}: ${state[key]} → ${restored[key]}`)
            }
          }
        }
      }
    }
    assert.deepEqual(lost.slice(0, 10), [], `\n${lost.length} field(s) lost:\n  ${lost.slice(0, 10).join('\n  ')}\n`)
    assert.equal(cases, GPUS.length * 6 * FIT_VALUES.length)
    assert.equal(seen.gpuId.size, GPUS.length)
    assert.equal(seen.cards.size, 6)
  })

  test('the reconstructed state answers the same question, not merely the same fields', () => {
    // Field identity is the weaker claim. What a recipient actually sees is the
    // fit table, so compare that.
    for (const gpu of GPUS) {
      for (const cards of [1, 3, 8]) {
        for (const values of FIT_VALUES) {
          const state = { gpuId: gpu.id, cards, ...values }
          const restored = decodeFitSearch(encodeFitSearch(state))
          const before = whatFitsOn(fitBoxFor(state), state)
          const after = whatFitsOn(fitBoxFor(restored), restored)
          assert.equal(after.fitCount, before.fitCount, `${gpu.id}×${cards}: fit count moved`)
          assert.equal(after.box.replicaVram, before.box.replicaVram, `${gpu.id}×${cards}: addressable memory moved`)
          assert.deepEqual(
            after.results.filter((r) => r.fits).map((r) => `${r.modelId}@${r.precision}`),
            before.results.filter((r) => r.fits).map((r) => `${r.modelId}@${r.precision}`),
            `${gpu.id}×${cards} ${JSON.stringify(values)}: a different set of models fits`
          )
        }
      }
    }
  })

  test('a hand-edited query is validated, not trusted', () => {
    // These URLs are meant to be hand-editable, so every one of them is reachable.
    // A box of zero cards or negative memory must land on something answerable
    // rather than on a page that renders an empty table as if it were a finding.
    const bad = decodeFitSearch('?box=no-such-card&cards=0&fctx=-5&fconc=0&vram=-80&fprec=fp3')
    assert.equal(bad.gpuId, FIT_DEFAULTS.gpuId)
    assert.equal(bad.cards, 1)
    assert.ok(bad.ctxTokens >= 1)
    assert.ok(bad.concurrency >= 1)
    assert.equal(bad.vramGB, null)
    assert.equal(bad.precision, null)
    assert.ok(whatFitsOn(fitBoxFor(bad), bad), 'a hand-mangled link must still answer')
  })

  test('the fit and estimate links do not read each other’s parameters', () => {
    // Both views write the query string on the same path. A name shared between
    // them would mean one silently reinterpreting the other's value.
    const fitQs = encodeFitSearch({ ...FIT_DEFAULTS, gpuId: 'h200', cards: 4, ctxTokens: 32768, concurrency: 64, precision: 'int4' })
    const estQs = encodeEstimateSearch({ ...ESTIMATE_DEFAULTS, modelId: 'qwen-72b', precisionOverride: 'int4', avgIn: 32768 })
    const names = (qs) => new Set([...new URLSearchParams(qs).keys()])
    const shared = [...names(fitQs)].filter((k) => names(estQs).has(k))
    assert.deepEqual(shared, [], `fit and estimate share URL parameter names: ${shared.join(', ')}`)
    // And the fit link survives being pasted with the estimate's parameters still on it.
    assert.deepEqual(decodeFitSearch(fitQs + '&' + estQs.slice(1)), decodeFitSearch(fitQs))
  })
})
