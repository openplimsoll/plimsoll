// EVERY CONSTANT THAT DECIDES THE VERDICT MUST HAVE A ROW IN THE SOURCE REGISTRY.
//
// Not "must have the right grade" — must be IN the registry at all. For fourteen
// layers the Sources tab, titled "where every number comes from", did not under-grade
// ops labour. It did not list it. `personnelMonthly: 3000` sat in estimate.js with no
// comment and no row, while docs/architecture.md §7 recorded staffing as roughly 86%
// of the headline self-host-versus-API gap. A wrong grade is visible and arguable; a
// missing row reads as "there is nothing here", which is the failure mode
// docs/architecture.md §3 is about.
//
// So this test deliberately does NOT name `ops-labour`, or any other row. A test that
// asserts the row somebody just added proves only that they added it. It says: take
// the constants the published estimate is actually computed from, and refuse any one
// of them that no layer claims. The next constant added to ECONOMICS_DEFAULTS fails
// here until somebody grades it, which is the whole point.
//
// It checks the reverse direction too. A `covers` entry naming a constant that has
// since been renamed or removed is a provenance claim about nothing, and it would let
// the registry keep looking complete while the real constant went ungraded.

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { ECONOMICS_DEFAULTS } from '../client/src/estimate.js'
import { SOURCE_LAYERS, CONFIDENCE_META, uncoveredInputs } from '../client/src/sources.js'

describe('every economics constant behind the verdict is graded somewhere', () => {
  test('no constant is missing from the registry', () => {
    const { ungraded } = uncoveredInputs(ECONOMICS_DEFAULTS, SOURCE_LAYERS)
    assert.deepEqual(ungraded, [],
      `${ungraded.join(', ')} feed every published estimate and no SOURCE_LAYERS row claims them. ` +
      'Add a `covers` entry to the layer that accounts for the constant, or a new layer if none does — ' +
      'and grade the new layer by what is actually behind the number, which for an assumption is `estimate`.')
  })

  test('no layer claims a constant that no longer exists', () => {
    const { stale } = uncoveredInputs(ECONOMICS_DEFAULTS, SOURCE_LAYERS)
    assert.deepEqual(stale, [],
      `the registry claims provenance for ${stale.join(', ')}, which ECONOMICS_DEFAULTS does not hold. ` +
      'A claim about a constant that was renamed or removed makes the registry look complete while ' +
      'the constant it was meant to cover goes ungraded.')
  })

  // The check above passes trivially if `covers` is empty everywhere and
  // ECONOMICS_DEFAULTS is empty too, or if uncoveredInputs() always returns nothing.
  // ingest-benchmarks.mjs once reported a claim "supported" on evidence that could
  // not have supported it, and it read like a result. So: show the checker failing.
  test('the check can actually fail', () => {
    const found = uncoveredInputs(
      { gradedHere: 1, ungradedHere: 2 },
      [{ id: 'fake', covers: ['gradedHere', 'goneHere'] }]
    )
    assert.deepEqual(found, { ungraded: ['ungradedHere'], stale: ['goneHere'] })

    assert.ok(Object.keys(ECONOMICS_DEFAULTS).length > 0,
      'ECONOMICS_DEFAULTS is empty, so the assertions above are vacuous')
    assert.ok(SOURCE_LAYERS.some((l) => (l.covers || []).length > 0),
      'no layer covers anything, so the assertions above are vacuous')
  })

  // A row that claims a constant still has to be a complete row. Grading something
  // `estimate` and leaving the limitation blank states the weakness in a field nobody
  // reads instead of in the sentence the page prints.
  test('a layer that claims a constant says what is wrong with it', () => {
    for (const l of SOURCE_LAYERS.filter((x) => (x.covers || []).length > 0)) {
      assert.ok(CONFIDENCE_META[l.confidence], `${l.id} carries an unknown grade: ${l.confidence}`)
      assert.ok((l.limitation || '').length > 40, `${l.id} covers ${l.covers.join(', ')} with no real limitation line`)
      assert.ok((l.usedFor || []).length > 0, `${l.id} covers ${l.covers.join(', ')} but says nothing about what they are used for`)
    }
  })

  // Nothing about a constant being covered twice is harmless: the Sources tab prints
  // one grade per layer, so two layers claiming the same number means a reader is
  // shown two different answers to "how good is this figure" with no way to tell
  // which applies.
  test('no constant is claimed by two layers', () => {
    const seen = new Map()
    for (const l of SOURCE_LAYERS) {
      for (const k of l.covers || []) {
        assert.equal(seen.has(k), false, `${k} is claimed by both ${seen.get(k)} and ${l.id}`)
        seen.set(k, l.id)
      }
    }
  })
})
