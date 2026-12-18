// The second-source cross-check carries its own date.
//
// docs/architecture.md §3: a provenance label and the number it labels must be
// derived from the same object, or they will eventually disagree. /api/decide ships
// `secondSource` — medians over the WEEKLY OpenRouter snapshot — inside a payload
// whose only date, `pricesAsOf`, is the 6-HOURLY LiteLLM feed's. A caller reading
// one date over two feeds of different vintages is told that an OpenRouter median
// `freshness()` would call stale at 34 days old was priced today, and the "2 feeds
// agree" badge on the Estimate page inherits exactly that.
//
// So the vintage is derived from `snap`, the object the medians came from, and
// travels with them: as fields, and inside the note, because the note is the part
// that gets quoted away from the fields beside it.

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { crossCheck, freshness } from '../server/openrouter.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

// A snapshot dated deliberately unlike any price-feed date in the repository, so a
// date copied from the wrong object cannot coincide with the right answer.
const snapshotOf = (fetchedAt) => ({
  fetchedAt,
  endpoints: {
    'llama-70b': {
      orId: 'meta-llama/llama-3.3-70b-instruct',
      quantization: { mixed: false, distinctPrecisions: 1, byPrecision: { fp8: { medianIn: 0.2 } } },
      providers: [
        { provider: 'A', in: 0.2, out: 0.4, uptime30m: 99.5 },
        { provider: 'B', in: 0.24, out: 0.48, uptime30m: 99.9 }
      ]
    }
  }
})

// Dates far enough either side of the weekly cadence that the expected staleness is
// not in doubt whenever this runs.
const iso = (daysAgo) => new Date(Date.now() - daysAgo * 86400000).toISOString().slice(0, 10)

describe('crossCheck dates its own numbers', () => {
  test('the date is the snapshot\'s, not whatever the caller is holding', () => {
    const snap = snapshotOf('2026-11-02')
    const cc = crossCheck('llama-70b', 0.22, snap)
    assert.equal(cc.asOf, snap.fetchedAt)
    // The LiteLLM price passed in alongside is from a different feed on a
    // different cadence. Nothing in the block may be dated by it.
    assert.notEqual(cc.asOf, '2026-12-13', 'the committed price-feed date must not be able to leak in here')
    assert.equal(cc.ageDays, freshness(snap).ageDays, 'age comes from the same object as the date')
  })

  test('a stale snapshot says so, and a fresh one says that', () => {
    const old = crossCheck('llama-70b', 0.22, snapshotOf(iso(34)))
    assert.equal(old.stale, true)
    assert.ok(old.ageDays >= 34)

    const recent = crossCheck('llama-70b', 0.22, snapshotOf(iso(2)))
    assert.equal(recent.stale, false)
    assert.ok(recent.ageDays <= 3)
  })

  test('the note carries the vintage, because the note is what gets quoted', () => {
    // Agreement is the dangerous case: "two independent price feeds agree within
    // 1.5x" reads like a fact about today, and reached /api/decide's caveats and
    // the Estimate page's badge with no vintage attached at all.
    const agreeing = crossCheck('llama-70b', 0.22, snapshotOf(iso(40)))
    assert.equal(agreeing.agrees, true, 'this fixture must agree, or the branch under test is not the one running')
    assert.ok(agreeing.note.includes(agreeing.asOf), `the note states no date: ${agreeing.note}`)
    assert.match(agreeing.note, /past its weekly refresh/, 'a 40-day-old snapshot is past the weekly cadence and the note must say so')

    const disagreeing = crossCheck('llama-70b', 2.5, snapshotOf(iso(2)))
    assert.equal(disagreeing.agrees, false, 'this fixture must disagree, or the branch under test is not the one running')
    assert.ok(disagreeing.note.includes(disagreeing.asOf), `the note states no date: ${disagreeing.note}`)
  })

  test('a snapshot with no date claims none', () => {
    const cc = crossCheck('llama-70b', 0.22, { ...snapshotOf('2026-11-02'), fetchedAt: undefined })
    assert.equal(cc.asOf, null, 'an undated snapshot may not borrow a date from anywhere else')
    assert.equal(cc.ageDays, null)
  })

  test('the committed snapshot reaches this path, so the cases above are not hypothetical', () => {
    const snap = JSON.parse(readFileSync(join(ROOT, 'server', 'openrouter-snapshot.json'), 'utf8'))
    const ids = Object.keys(snap.endpoints || {})
    assert.ok(ids.length > 0, 'no endpoints in the committed snapshot')
    const cc = crossCheck(ids[0], 0.2, snap)
    assert.ok(cc, 'the committed snapshot must produce a cross-check')
    assert.equal(cc.asOf, snap.fetchedAt)
  })
})
