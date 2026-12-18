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

// The render sites under test live in JSX modules, which node cannot import, so
// they get bundled — together with react-dom's static renderer — and imported from
// a data: URL. That buys the thing a grep cannot: the cases below ASK THE PANEL
// WHAT IT SAYS and check the dates and counts in the answer. A regex over source
// text fails on the one expression that has already been fixed and passes on the
// next way of writing the same wrong claim.
const BUNDLE = buildSync({
  stdin: {
    contents: `
      import React from 'react'
      import { renderToStaticMarkup } from 'react-dom/server'
      import { Caveats, ownEstimateLayers } from './client/src/App.jsx'
      import Sources, { liveStatus, feedBackedLayers } from './client/src/Sources.jsx'
      const PANELS = { Caveats, Sources }
      export const render = (name, props) => renderToStaticMarkup(React.createElement(PANELS[name], props))
      export { liveStatus, feedBackedLayers, ownEstimateLayers }
    `,
    resolveDir: ROOT,
    loader: 'js'
  },
  bundle: true, write: false, format: 'esm', platform: 'node',
  // react-dom's node build reaches for node:stream through a CommonJS require,
  // which an ESM bundle has no `require` for. The banner supplies one. Its
  // browser build needs no require and was tried first — it leaves a handle open
  // that never closes, so the test process hangs instead of failing, which is
  // worse than either outcome.
  banner: { js: `import { createRequire as __cr } from 'node:module'; const require = __cr(${JSON.stringify(join(ROOT, 'package.json'))});` },
  define: { 'process.env.NODE_ENV': '"production"' },
  logLevel: 'silent'
}).outputFiles[0].text

const { render, liveStatus, feedBackedLayers, ownEstimateLayers } =
  await import('data:text/javascript;base64,' + Buffer.from(BUNDLE).toString('base64'))

// Rendered markup, as a reader sees it: tags dropped, entities back to characters.
//
// One pass over all of them, not a chain of replacements. A chain that decodes
// `&amp;` in one step and `&#x27;` in another turns `&amp;#x27;` into an
// apostrophe the markup never contained — the text would then differ from what
// the page shows, which is the one thing this helper must not do.
const ENTITIES = { '&#x27;': "'", '&quot;': '"', '&lt;': '<', '&gt;': '>', '&nbsp;': ' ', '&amp;': '&' }
const textOf = (html) => html
  .replace(/<[^>]+>/g, ' ')
  .replace(/&(?:#x27|quot|lt|gt|nbsp|amp);/g, (m) => ENTITIES[m])
  .replace(/\s+/g, ' ').trim()

// Every ISO date the text claims, however it is phrased.
const datesIn = (s) => [...s.matchAll(/\b\d{4}-\d{2}(?:-\d{2})?\b/g)].map((m) => m[0])

// Every quantity the text claims, digits or the words prose reaches for instead.
// "the two layers" has to count as a 2, or rewriting a hardcoded figure in words
// walks straight past the check.
const NUMBER_WORDS = { single: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 }
const countsIn = (s) => [...s.matchAll(/\b(\d+|single|one|two|three|four|five|six|seven|eight|nine|ten)\b/gi)]
  .map((m) => NUMBER_WORDS[m[1].toLowerCase()] ?? Number(m[1]))

// The text of each <tag>…</tag> in rendered markup, closing tag included, so a
// block stops where it really stops rather than running into the next section.
const blocks = (html, tag) => html
  .split(new RegExp(`<${tag}[^>]*>`))
  .slice(1)
  .map((seg) => textOf(seg.split(`</${tag}>`)[0]))

// One block of a rendered panel, found by what it is about rather than by
// position, so reordering the page does not silently skip the assertion.
function onlyBlockAbout(html, tag, about) {
  const found = blocks(html, tag).filter((t) => t.includes(about))
  assert.equal(found.length, 1,
    `expected exactly one <${tag}> mentioning ${JSON.stringify(about)}, found ${found.length}`)
  return found[0]
}
const caveatBullet = (html, about) => onlyBlockAbout(html, 'li', about)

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

  // The check above only knows the expression that was wrong last time. These two
  // render the real panels and read the claim back, so a NEW way of writing the
  // same wrong claim fails here too.
  //
  // The envelope's date is the tell. Each feed below carries `asOf: '2026-12-16'`
  // on the envelope, and the cards underneath carry something else or nothing. Any
  // date in the rendered claim that no priced card holds is the bug, in whatever
  // sentence it is dressed.
  const FEEDS = {
    'six of seven queries answered': PARTIAL,
    'the envelope says live, no card priced live': { asOf: '2026-12-16', live: true, covered: GPUS.length, gpus: {} },
    'no feed at all': null
  }

  for (const [label, feed] of Object.entries(FEEDS)) {
    test(`the caveats panel claims no date the cards do not carry — ${label}`, () => {
      const p = gpuRentalProvenance(feed)
      const allowed = new Set([...p.priced.map((g) => g.rentAsOf), p.capexAsOf].filter(Boolean))
      const bullet = caveatBullet(render('Caveats', { history: null, gpuFeed: feed }), 'GPU rental')

      for (const d of datesIn(bullet)) {
        assert.ok(allowed.has(d),
          `the panel dates its GPU rental claim ${d}, which no card it priced carries ` +
          `(the cards hold ${[...allowed].join(', ') || 'no date at all'}). Sentence: ${bullet}`)
      }
      // Naming the fallbacks is the other half: "6 live queries" over an unnamed
      // H100 priced from a constant is true and still misleads. Only when SOME
      // card is live — a sentence that says every card is a constant has already
      // covered them all.
      if (p.anyLive) {
        for (const g of p.constant) {
          assert.ok(bullet.includes(g.name),
            `${g.name} is priced from a dated constant and the panel does not say so. Sentence: ${bullet}`)
        }
      }
      if (!p.anyLive) {
        assert.equal(bullet.includes('2026-12-16'), false,
          'no card priced live, yet the envelope\'s date reached the reader anyway')
      }
    })

    test(`the Sources gpu-rental line matches the cards — ${label}`, () => {
      const p = gpuRentalProvenance(feed)
      const st = liveStatus({ feed: null, gpuFeed: feed, history: null, coverage: null })['gpu-rental']
      const allowed = new Set([...p.priced.map((g) => g.rentAsOf), p.capexAsOf].filter(Boolean))

      for (const d of datesIn(st.text)) {
        assert.ok(allowed.has(d), `the gpu-rental layer is stamped ${d}, which no priced card carries: ${st.text}`)
      }
      // `ok` drives the green/amber dot. A fleet priced partly off constants is
      // not green, whatever the envelope says.
      assert.equal(st.ok, feed ? p.allLive : false,
        `the gpu-rental status reads ${st.ok} with ${p.live.length} of ${p.priced.length} cards live: ${st.text}`)
      if (p.anyLive) {
        for (const g of p.constant) {
          assert.ok(st.text.includes(g.name), `${g.name} fell back to a constant and the layer status omits it: ${st.text}`)
        }
      }
    })
  }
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

  // Rendered, not grepped: these are the three numbers the sentence puts in front
  // of a reader, in the order it puts them, whatever words sit between them.
  test('the rendered sentence states those numbers and no others', () => {
    const html = render('Sources', { feed: J('server/paper-prices.json'), gpuFeed: PARTIAL, history: null })
    const headline = onlyBlockAbout(html, 'p', 'are our own estimates')
    assert.deepEqual(
      countsIn(headline),
      [(grades.observed || 0) + (grades.derived || 0), SOURCE_LAYERS.length, grades.estimate || 0],
      `the Sources headline reads "${headline}", which is not what the registry holds ` +
      `(observed ${grades.observed}, derived ${grades.derived}, estimate ${grades.estimate}, ${SOURCE_LAYERS.length} layers)`)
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

  // And the rendered form, which does not care how the sentence is phrased: every
  // quantity in the bullet — digits or words, "the two layers" included — must be
  // the number the Sources tab actually lists.
  test('the rendered bullet states the registry\'s count, in digits or in words', () => {
    const estimates = ownEstimateLayers(SOURCE_LAYERS).length
    const bullet = caveatBullet(render('Caveats', { history: null, gpuFeed: PARTIAL }), 'Every number is traceable')
    const claimed = countsIn(bullet)
    assert.ok(claimed.length > 0, 'the bullet states no count at all — it should still name how many estimate layers there are')
    for (const n of claimed) {
      assert.equal(n, estimates,
        `the caveats bullet claims ${n} estimate layers; the registry holds ${estimates}, ` +
        `and the Sources tab it points at renders that. Sentence: ${bullet}`)
    }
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
