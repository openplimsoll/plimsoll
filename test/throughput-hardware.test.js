// What the throughput model is allowed to price.
//
// The bug these tests exist for: `GPU_BANDWIDTH[gpuId] || REF_BANDWIDTH` priced
// every unrecognised id at H100 bandwidth, so a Mac, a Jetson, a typo and the
// string 'totally-made-up' all returned a figure byte-identical to a real H100's.
// Only `basis` flipped, and nothing reads `basis`. It was latent because every id
// in the GPU catalogue happens to carry a bandwidth entry — so it was waiting for
// the next card somebody added.
//
// These tests are written against the SHAPE of that failure, not the one string
// that showed it, because the lookup has more than one way back in.

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'

import { GPUS } from '../client/src/hwdata.js'
import {
  throughputFor, GPU_BANDWIDTH, REFERENCE_HARDWARE, ANCHORED_BANDWIDTH, BENCHMARKS
} from '../client/src/throughput.js'

const ask = (gpuId) => throughputFor({ activeB: 70, totalB: 70, gpuId, precision: 'fp16', numGpus: 8 })

describe('hardware the throughput model has never seen', () => {
  test('an unrecognised gpu id is refused, not quietly priced as an H100', () => {
    const h100 = ask('h100').totalTokPerSec
    assert.ok(h100 > 0, 'the reference card must still produce a figure')

    for (const unknown of ['mac-studio-m3-ultra', 'jetson-agx-orin', 'cpu-desktop', 'totally-made-up', '']) {
      assert.throws(() => ask(unknown), /no memory bandwidth on record/,
        `'${unknown}' is not hardware this model knows, so it must not return a number`)
    }
  })

  test('a known gpu id is still priced, and the cards are still told apart', () => {
    for (const id of Object.keys(GPU_BANDWIDTH)) {
      const r = ask(id)
      assert.ok(Number.isFinite(r.totalTokPerSec) && r.totalTokPerSec > 0, `${id} should price`)
    }
    // The old fallback made every unknown id an H100. Guard the inverse too: the
    // known ids must not collapse onto one number, or "it priced" means nothing.
    assert.ok(ask('a100').totalTokPerSec < ask('h100').totalTokPerSec, 'an A100 is not an H100')
    assert.ok(ask('b200').totalTokPerSec > ask('h100').totalTokPerSec, 'a B200 is not an H100')
  })

  // The second route in, and the reason the lookup checks own-ness rather than
  // truthiness: these keys resolve on any object literal.
  test('an inherited property name is not hardware either', () => {
    for (const key of ['toString', 'constructor', 'valueOf', 'hasOwnProperty', '__proto__']) {
      assert.throws(() => ask(key), TypeError,
        `'${key}' resolves on Object.prototype; a truthiness test would have accepted it`)
    }
  })

  test('a missing gpu id is refused rather than defaulted', () => {
    assert.throws(() => ask(undefined), /no memory bandwidth on record/)
    assert.throws(() => ask(null), /no memory bandwidth on record/)
  })

  // This is the test that stops the bug coming back by the route it was always
  // going to come back by: somebody adds a card to the catalogue and does not add
  // its bandwidth. Before the fix that shipped a silent H100; now it throws at
  // runtime, and this fails first with the id named.
  test('every GPU the calculator offers has a bandwidth on record', () => {
    for (const g of GPUS) {
      assert.ok(Object.hasOwn(GPU_BANDWIDTH, g.id),
        `${g.id} is in the catalogue with no GPU_BANDWIDTH entry — decode is bandwidth-bound, so it cannot be priced`)
      assert.doesNotThrow(() => ask(g.id))
    }
  })

  // Reference-only hardware stays reference-only, deliberately: see the comment on
  // REFERENCE_HARDWARE. If somebody wires these into the lookup, the figures they
  // produce are the 0.75 exponent guessing five to twenty times below its lowest
  // anchor, and this test is where that decision should be argued, not inherited.
  test('the demo myth-buster hardware is not a deployable option', () => {
    for (const h of REFERENCE_HARDWARE) {
      if (GPUS.some((g) => g.id === h.id)) continue
      assert.throws(() => ask(h.id), /no memory bandwidth on record/,
        `${h.id} is a bandwidth comparison, not a fleet the tool can size`)
    }
  })
})

describe('where the bandwidth exponent was actually fitted', () => {
  test('the anchored range comes from the benchmark rows, not from a typed-in pair', () => {
    const bws = BENCHMARKS.map((b) => GPU_BANDWIDTH[b.gpu])
    assert.equal(ANCHORED_BANDWIDTH.min, Math.min(...bws))
    assert.equal(ANCHORED_BANDWIDTH.max, Math.max(...bws))
  })

  test('a card below the lowest anchor is flagged as extrapolated, an anchored one is not', () => {
    assert.equal(ask('h100').bandwidthExtrapolated, false, 'the H100 is an anchor')
    assert.equal(ask('a100').bandwidthExtrapolated, false, 'the A100 is the lowest anchor')
    for (const id of ['rtx4090', 'rtx3090', 'l40s']) {
      assert.ok(GPU_BANDWIDTH[id] < ANCHORED_BANDWIDTH.min, `${id} should sit below the fit`)
      assert.equal(ask(id).bandwidthExtrapolated, true,
        `${id} is priced by extrapolating a 0.75 exponent that never saw low bandwidth; the result must say so`)
    }
  })
})
