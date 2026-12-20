// THE PAGE EXPLAINED ITS OWN FLEET WRONG IN ONE OF THE TWO REGIMES.
//
// The lead sentence under "Why this answer" reads the largest term out of the cost
// breakdown — that much was already fixed once, after the page asserted "personnel
// and idle dominate" over a bill that was 72% compute. The compute branch then
// carried a second, unconditional claim: that the fleet was large "because the
// weights have to fit, not because your traffic demands it."
//
// That is true on a VRAM floor and false above it. At 4,000,000 requests a day the
// page sized a 140-GPU fleet from ten replicas of fourteen cards — set by traffic
// through the throughput model — and told the reader the opposite, three lines under
// a rail line that said so correctly. A sentence that is only wrong in one regime is
// not catchable by a test that renders one page, which is why this one is here and
// not in page-renders.test.js.
//
// Decide.jsx is JSX, so it is transformed with the same esbuild the build uses and
// run with its imports stubbed — the pattern share-links.test.js established for
// Answer.jsx. Only `gapLeadFor` is exercised, and it touches none of the stubs.

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { transformSync } from 'esbuild'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { modelEconomics, deriveWorkload } from '../client/src/hwcalc.js'
import { pricedGpus, pricedModels } from '../client/src/hwdata.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const J = (p) => JSON.parse(readFileSync(join(ROOT, p), 'utf8'))
const gpu = pricedGpus(J('server/paper-gpu-prices.json')).find((g) => g.id === 'h100')
const model = pricedModels(J('server/paper-prices.json')).find((m) => m.id === 'llama-70b')
// The third regime needs a model that fits on ONE card, which no 70B does.
const small = pricedModels(J('server/paper-prices.json')).find((m) => m.id === 'qwen3-30b-a3b')

// Every import Decide.jsx makes, stubbed. `gapLeadFor` reads none of them, and an
// unstubbed import throws rather than resolving to undefined — a module that half
// loads is how a test like this comes to exercise nothing.
function loadDecide() {
  const { code } = transformSync(readFileSync(join(ROOT, 'client/src/Decide.jsx'), 'utf8'), {
    loader: 'jsx', format: 'cjs', jsx: 'transform', jsxFactory: 'h', jsxFragment: 'Fragment'
  })
  const mod = { exports: {} }
  const req = () => new Proxy({}, { get: () => () => null })
  new Function('require', 'module', 'exports', 'h', 'Fragment', code)(
    req, mod, mod.exports, () => null, Symbol('Fragment')
  )
  return mod.exports
}

const economicsFor = (dailyRequests, opts = {}) => {
  const { m = model, ...over } = opts
  const w = deriveWorkload({ dailyRequests, avgTokensIn: 2000, avgTokensOut: 500, peakiness: 3 })
  return modelEconomics(m, gpu, 'fp8', {
    mode: 'own', amortMonths: 36, kwhCost: 0.12, pue: 1.3, overheadPct: 15,
    personnelMonthly: 3000, spacePerKwMonth: 150, haFactor: 1,
    peakTokPerMin: w.peakTokPerMin, dutyPct: w.dutyPct, outputShare: w.outputShare,
    ...over
  })
}

describe('the page explains the fleet it actually sized', () => {
  const { gapLeadFor } = loadDecide()

  test('Decide.jsx still exports the helper this file tests', () => {
    // Without this the destructure above yields undefined and every assertion
    // below throws on the first call — a failure that reads like a broken test
    // rather than a missing export.
    assert.equal(typeof gapLeadFor, 'function', 'Decide.jsx no longer exports gapLeadFor')
  })

  test('the three regimes this distinguishes all occur at these inputs', () => {
    // If two of these landed in the same regime the assertions below would check
    // the same branch twice and pass without testing the distinction at all.
    assert.equal(economicsFor(200000).binding, 'vram')
    assert.equal(economicsFor(4000000).binding, 'throughput')
    assert.equal(economicsFor(200000, { m: small }).binding, 'demand')
  })

  test('a VRAM-floored fleet is explained by fit, not by traffic', () => {
    const e = economicsFor(200000)
    const lead = gapLeadFor(e)
    assert.match(lead.body, /have to fit/, 'the floored case should name the fit')
    assert.doesNotMatch(lead.body, /replicas of it/, 'nothing was added for throughput here')
  })

  test('a throughput-bound fleet is not explained by fit', () => {
    const e = economicsFor(4000000)
    const lead = gapLeadFor(e)
    assert.equal(lead.k, 'compute', 'this volume is compute-led; the test needs that branch')
    assert.doesNotMatch(
      lead.body,
      /not because your traffic demands it/,
      `the fleet is ${e.replicas} replicas set by demand, and this sentence denies it: "${lead.body}"`
    )
    assert.match(lead.body, new RegExp(`${e.replicas} replicas`),
      'it should say how many replicas the traffic bought')
    assert.match(lead.body, /throughput model/,
      'and that the figure therefore rests on the fitted throughput model')
  })

  test('a one-card fleet is explained by neither fit nor traffic', () => {
    // Reachable only with personnelMonthly at 0: a single card is cheap enough
    // that the default staffing outweighs it, and this sentence is the compute
    // branch. The guard below says so, rather than letting the assertions pass
    // vacuously against whichever term happened to lead.
    const e = economicsFor(200000, { m: small, personnelMonthly: 0 })
    assert.equal(e.binding, 'demand', 'this configuration should be the one-card regime')
    const lead = gapLeadFor(e)
    assert.equal(lead.k, 'compute',
      'with staffing at zero the one-card bill is compute-led; the test needs that branch')
    assert.doesNotMatch(lead.body, /have to fit/,
      'nothing is floored by fit on one card, and saying so sends the reader looking for a saving that is not there')
    assert.doesNotMatch(lead.body, /replicas of it/, 'one replica was not bought by traffic')
    assert.match(lead.body, /smaller workload would buy exactly the same hardware/,
      'it should say that the floor is the card, not the workload')
  })
})
