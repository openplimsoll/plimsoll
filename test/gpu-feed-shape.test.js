// The live GPU rental price must actually reach the calculation.
//
// It did not, for months. `pricedGpus()` reads `gpuFeed.gpus[id]`, which works on
// the RAW feed the server holds — keyed by id — and silently returns undefined on
// the /api/gpus RESPONSE, where `gpus` is an array the server has already priced.
// Every browser call therefore fell through to the dated constant: $2.40 against a
// live $3.33, a 39% understatement of the rental cost on every estimate the page
// produced.
//
// Nothing caught it because both paths return a plausible number, and because the
// freshness stamp reads `gpuFeed.asOf` directly. The page rendered "Rental rates
// come from 6 live marketplace queries as of 2026-12-13" above figures computed
// from a constant dated months earlier.
//
// A provenance claim the numbers do not honour is the worst defect this project can
// carry — it is the exact thing the paper accuses other people's break-evens of.
//
// The second half of this file generalises that. docs/architecture.md §3 states the
// structural lesson: a provenance label and the number it labels must be derived
// from the SAME object, or they will eventually disagree. Each case below pins a
// label to the object its value came from, so the next divergence fails here rather
// than shipping.

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { buildSync } from 'esbuild'
import { GPUS, CAPEX_AS_OF, pricedGpus, pricedModels, gpuRentalProvenance } from '../client/src/hwdata.js'
import { SOURCE_LAYERS, CONFIDENCE_META } from '../client/src/sources.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const J = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'))
const SRC = (p) => readFileSync(join(ROOT, p), 'utf8')

// The two helpers under test live in JSX modules, which node cannot import. Bundle
// each to a data: URL and import that — the alternative is asserting on source text,
// which cannot tell a correct count from a plausible one.
const loadJsx = (p) => import('data:text/javascript;base64,' + Buffer.from(
  buildSync({ entryPoints: [join(ROOT, p)], bundle: true, write: false, format: 'esm', platform: 'node', logLevel: 'silent' })
    .outputFiles[0].text
).toString('base64'))

const { feedBackedLayers } = await loadJsx('client/src/Sources.jsx')
const { ownEstimateLayers } = await loadJsx('client/src/App.jsx')

const RAW = { asOf: '2026-12-13', gpus: { h100: { median: 3.334, min: 2.1, max: 4.6, n: 6 } } }
const h100 = (feed) => pricedGpus(feed).find((g) => g.id === 'h100')

describe('the live GPU feed reaches the numbers', () => {
  test('the raw server-side feed prices live', () => {
    const g = h100(RAW)
    assert.equal(g.rentHr, 3.334)
    assert.equal(g.rentSource, 'live')
    assert.equal(g.rentAsOf, '2026-12-13')
  })

  test('the /api/gpus response shape ALSO prices live', () => {
    // The regression. This is what every browser call passes, and it used to fall
    // through to the constant.
    const apiShape = { asOf: RAW.asOf, live: true, gpus: pricedGpus(RAW) }
    const g = h100(apiShape)
    assert.equal(g.rentSource, 'live', 'the API response shape must not fall back to a constant')
    assert.equal(g.rentHr, 3.334)
  })

  test('a round trip through the API shape does not drift', () => {
    // Re-pricing an already-priced list must be a no-op, not a silent downgrade.
    const once = pricedGpus(RAW)
    const twice = pricedGpus({ gpus: once })
    assert.deepEqual(twice, once)
  })

  test('no feed still falls back to the dated constant, and says so', () => {
    const g = h100(null)
    assert.equal(g.rentSource, 'constant')
    assert.ok(g.rentHr > 0)
  })

  test('an empty or malformed feed does not invent a price', () => {
    for (const bad of [{}, { gpus: null }, { gpus: {} }, { gpus: [] }]) {
      const list = pricedGpus(bad)
      assert.ok(Array.isArray(list), 'always returns a list')
      if (list.length) assert.ok(list.every((g) => g.rentHr > 0), 'every GPU keeps a usable price')
    }
  })
})

// A partially-successful feed: six of seven Vast.ai queries answered, the H100 one
// did not (a 429, a 5xx, or simply no rentable offer — each GPU is its own fetchOne
// under Promise.allSettled). The envelope still says live, today.
const PARTIAL = {
  asOf: '2026-12-16',
  live: true,
  covered: GPUS.length - 1,
  gpus: Object.fromEntries(
    GPUS.filter((g) => g.id !== 'h100').map((g) => [g.id, { median: g.rentHr * 1.4, min: g.rentHr, max: g.rentHr * 2, n: 4 }])
  )
}

describe('the GPU freshness claim describes the cards actually priced', () => {
  test('one failed query does not buy the other six a live stamp over an H100 constant', () => {
    assert.equal(PARTIAL.live, true, 'the envelope claims live — that is the trap')
    const p = gpuRentalProvenance(PARTIAL)
    assert.equal(p.live.length, GPUS.length - 1)
    assert.equal(p.allLive, false, 'a page priced off the H100 may not be called fully live')
    assert.deepEqual(p.constant.map((g) => g.id), ['h100'])
    // The card the Estimate page actually prices, and the date it carries.
    const card = p.priced.find((g) => g.id === 'h100')
    assert.equal(card.rentSource, 'constant')
    assert.equal(card.rentAsOf, CAPEX_AS_OF, 'the H100 date must be the constant\'s, not the feed\'s')
  })

  test('a feed that priced no card at all carries no date', () => {
    const p = gpuRentalProvenance({ asOf: '2026-12-16', live: true, covered: 0, gpus: {} })
    assert.equal(p.anyLive, false)
    assert.equal(p.asOf, null, 'a live date with no live card under it is the claim this file exists to stop')
  })

  test('the /api/gpus shape is read per card too, not off its envelope', () => {
    // The server priced every card from constants, then stamped the response with
    // today. Only the per-card objects know that.
    const allConstant = { asOf: '2026-12-16', live: true, covered: GPUS.length, gpus: pricedGpus(null) }
    const p = gpuRentalProvenance(allConstant)
    assert.equal(p.anyLive, false)
    assert.equal(p.asOf, null)

    const mixed = gpuRentalProvenance({ asOf: PARTIAL.asOf, live: true, gpus: pricedGpus(PARTIAL) })
    assert.equal(mixed.live.length, GPUS.length - 1)
    assert.equal(mixed.asOf, PARTIAL.asOf, 'the date comes from the cards that are live')
    assert.deepEqual(mixed.constant.map((g) => g.id), ['h100'])
  })

  test('nothing writes a GPU freshness claim from the feed envelope', () => {
    for (const file of ['client/src/App.jsx', 'client/src/Sources.jsx']) {
      assert.equal(/gpuFeed\??\.(live|covered|asOf)/.test(SRC(file)), false,
        `${file} reads a GPU freshness field off the envelope; gpuprices.js sets live = ok > 0, ` +
        'so that label can sit above a card priced from a constant. Use gpuRentalProvenance().')
    }
  })
})

describe('the Sources headline counts the grades that mean "from a dated feed"', () => {
  const grades = SOURCE_LAYERS.reduce((a, l) => ({ ...a, [l.confidence]: (a[l.confidence] || 0) + 1 }), {})

  test('`measured` is not a feed reading, by its own definition', () => {
    assert.match(CONFIDENCE_META.measured.note, /nothing earns it by being fetched/,
      'the exclusion below rests on this definition — if it changed, re-read feedBackedLayers()')
    assert.deepEqual(
      feedBackedLayers([
        { confidence: 'measured' }, { confidence: 'observed' }, { confidence: 'derived' },
        { confidence: 'published' }, { confidence: 'estimate' }
      ]).map((l) => l.confidence),
      ['observed', 'derived'])
  })

  test('the headline renders that count rather than a sum of its own', () => {
    assert.equal(/counts\.measured/.test(SRC('client/src/Sources.jsx')), false,
      'the headline sums confidence counts inline; `measured` is not a feed reading and holds 0 layers ' +
      'on purpose, so that sum silently drops the four `observed` layers. Render feedBackedLayers().')
  })

  test('the headline counts observed + derived, not measured + derived', () => {
    const counted = feedBackedLayers(SOURCE_LAYERS).length
    assert.equal(counted, (grades.observed || 0) + (grades.derived || 0))
    assert.ok(grades.observed > 0, 'the registry must still hold observed layers for this to mean anything')
    assert.notEqual(counted, (grades.measured || 0) + (grades.derived || 0),
      'the old sum dropped every `observed` layer — the four that are literally fetched from a dated feed')
  })
})

describe('the caveats panel counts estimate layers from the registry', () => {
  test('the count is the registry\'s, whatever the registry holds', () => {
    const fromRegistry = SOURCE_LAYERS.filter((l) => l.confidence === 'estimate').length
    assert.equal(ownEstimateLayers(SOURCE_LAYERS).length, fromRegistry)
    assert.ok(fromRegistry > 0, 'a vacuous pass if the registry ever holds none')
  })

  test('the prose does not carry a count of its own', () => {
    assert.equal(/\b(two|three|four|five|six|\d+) layers that are our own estimates/.test(SRC('client/src/App.jsx')), false,
      'App.jsx hardcodes how many estimate layers the Sources tab lists; it said "two" for months ' +
      'after throughput was regraded, while the page it points at said 1. Derive it from SOURCE_LAYERS.')
  })
})

describe('a curated model price carries no feed date', () => {
  const feed = J('server/paper-prices.json')
  const priced = pricedModels(feed)
  const live = priced.filter((m) => m.livePrice)
  const curated = priced.filter((m) => !m.livePrice)

  test('both branches exist in the pinned feed, or this proves nothing', () => {
    assert.ok(live.length > 0, 'no live-priced model in the pinned feed')
    assert.ok(curated.length > 0, 'no curated model in the pinned feed')
  })

  test('live models carry the feed date, curated models carry none', () => {
    for (const m of live) assert.equal(m.asOf, feed.asOf, `${m.id} is feed-priced and must carry the feed date`)
    for (const m of curated) {
      assert.equal(m.asOf, null,
        `${m.id} is priced from the hand-maintained apiPer1M constant — no feed confirmed it on ${feed.asOf} ` +
        'or on any other day, so it may not carry that date')
    }
  })
})
