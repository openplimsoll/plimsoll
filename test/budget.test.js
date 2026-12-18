// The budget planner, and specifically the case it exists for: an option that is
// cheaper overall and impossible to pay for.
//
// Before this, `capex / amortMonths` was reported as a monthly figure, so a team
// with no capital and a team with $200,000 in the bank received the same verdict.
// The tests below are mostly about that distinction, because every other number
// here already comes from modelEconomics and is tested there.

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'
import { budgetPlan, crossovers, cumulative, budgetVerdict, applyBudgetEdit, ownCashflow, budgetArtefacts, budgetDateline } from '../client/src/budget.js'
import { WORKLOAD_SHAPES } from '../client/src/hwcalc.js'
import { pricedGpus, pricedModels, CAPEX_AS_OF } from '../client/src/hwdata.js'
import { calculateEstimate } from '../client/src/estimate.js'
import { ESTIMATE_DEFAULTS, decodeEstimateSearch, encodeEstimateSearch } from '../client/src/urlState.js'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const J = (p) => JSON.parse(readFileSync(join(root, p), 'utf8'))

// Real figures from the paper's headline fleet — Llama 3.3 70B, fp8, 3x H100 at
// 200k req/day — not fixtures chosen to flatter the feature.
//
//   own    111,000 up front + 7,629/mo
//   rent         0 up front + 9,412/mo
//   api          0 up front + 3,600/mo
//
// Which produces a result worth stating plainly: at this fleet, OWNING DOES NOT
// REPAY INSIDE THE 36 MONTHS THE MODEL AMORTISES OVER. It overtakes renting at
// month 63. The default `amortMonths: 36` therefore spreads a cost over a period
// shorter than the point at which the purchase makes sense, which is the kind of
// thing a monthly-figure-only view cannot show you.
const OWN = { id: 'own', label: 'Own the GPUs', upfront: 111000, monthly: 7629, ceilingPerDay: 963300017 }
const RENT = { id: 'rent', label: 'Rent the GPUs', upfront: 0, monthly: 9412, ceilingPerDay: 963300017 }
const API = { id: 'api', label: 'Neocloud API', upfront: 0, monthly: 3600, meteredPer1M: 0.26 }
const ALL = [OWN, RENT, API]

// An owned fleet shaped the way modelEconomics returns one: 2x H100 at the default
// workload, with the amortised purchase ALREADY inside selfHostMonthly, together
// with the 15% overhead charged on it. Built here rather than read off the live
// catalogue so the test states a defect rather than a price.
const OWN_ECONOMICS = (() => {
  const capex = 74000                  // 2 x ($28,000 card + $9,000 rest-of-node)
  const compute = capex / 36           // (capex - residual) / amortMonths, residual 0
  const power = 243, space = 124, personnel = 3000
  const baseOpex = compute + power + space + personnel
  const overhead = baseOpex * 0.15
  return {
    capex,
    // Carried because modelEconomics carries it: the purchase price has no feed, so
    // its date travels on the same object as the figure. A fixture without it is not
    // the shape the engine returns, and ownCashflow refuses it.
    capexAsOf: CAPEX_AS_OF,
    amortMonths: 36,
    breakdown: { compute, power, space, personnel, overhead },
    selfHostMonthly: baseOpex + overhead,
    // Stated independently of hwcalc's expression of it — everything but the
    // purchase, plus the overhead charged on what remains — so this fixture is a
    // check on the engine's number rather than a copy of it.
    opexExCapex: (power + space + personnel) * 1.15
  }
})()

describe('budget planning', () => {
  test('capital you do not have rules an option out, however good its monthly looks', () => {
    // The exact failure this file exists for. Over 72 months owning IS cheapest —
    // and it needs $111,000 on day one, which a team without capital does not have.
    const plan = budgetPlan({ options: [OWN, RENT], capitalNow: 0, monthlyBudget: 12000, horizonMonths: 72 })

    const own = plan.options.find((o) => o.id === 'own')
    assert.equal(own.cashflowFeasible, false)
    assert.equal(own.blockedBy, 'capital')
    assert.equal(own.capitalShort, 111000)

    // Still cheapest in total, which is why the old answer was wrong rather than
    // merely incomplete: an amortised monthly figure would have recommended it.
    assert.equal(own.totalFeasible, true)
    assert.ok(own.totalOverHorizon < plan.best.totalOverHorizon)
    assert.equal(plan.outOfReach[0].id, 'own')
    assert.equal(plan.best.id, 'rent')
  })

  test('with the capital, the same inputs pick owning', () => {
    const plan = budgetPlan({ options: [OWN, RENT], capitalNow: 150000, monthlyBudget: 12000, horizonMonths: 72 })
    assert.equal(plan.best.id, 'own')
    assert.equal(plan.outOfReach.length, 0)
  })

  test('at the amortisation window the model uses, owning has NOT repaid', () => {
    // The finding this file surfaced. `amortMonths` defaults to 36 and owning does
    // not overtake renting until month 63, so the default spreads a cost over a
    // period shorter than the point at which the purchase pays for itself.
    const plan = budgetPlan({ options: [OWN, RENT], capitalNow: 500000, monthlyBudget: 12000, horizonMonths: 36 })
    assert.equal(plan.best.id, 'rent')
    const cross = plan.crossovers.find((c) => c.cheaper === 'own' && c.than === 'rent')
    assert.equal(cross.atMonth, 63)
    assert.equal(cross.withinHorizon, false, 'the crossover lies beyond the horizon')
  })

  test('a run-rate that is too low is reported separately from a capital wall', () => {
    // These need different responses — serve less, versus raise money — so they
    // must not collapse into one "unaffordable". Capital is ample here, so the only
    // thing that can rule an option out is its run-rate.
    const plan = budgetPlan({ options: ALL, capitalNow: 500000, monthlyBudget: 8000, horizonMonths: 36 })

    // rent is 9,412 a month against an 8,000 budget: short on run-rate, not capital.
    const rent = plan.options.find((o) => o.id === 'rent')
    assert.equal(rent.blockedBy, 'run-rate')
    assert.equal(rent.runRateShort, 1412)
    assert.equal(rent.capitalShort, 0)

    // own costs 111,000 up front, which this team HAS, and 7,629 a month, which it
    // can also cover — so a capital-heavy option is reachable while a capital-free
    // one is not. That inversion is the thing a monthly-only view cannot express.
    const own = plan.options.find((o) => o.id === 'own')
    assert.equal(own.cashflowFeasible, true)
    assert.equal(own.blockedBy, null)
  })

  test('short of both is reported as both', () => {
    const plan = budgetPlan({ options: [OWN], capitalNow: 1000, monthlyBudget: 100, horizonMonths: 12 })
    const own = plan.options[0]
    assert.equal(own.blockedBy, 'both')
    assert.equal(own.capitalShort, 110000)
    assert.equal(own.runRateShort, 7529)
    assert.equal(plan.nothingFits, true)
  })

  test('the horizon changes the answer, which is the point', () => {
    const short = budgetPlan({ options: [OWN, RENT], capitalNow: 150000, monthlyBudget: 12000, horizonMonths: 6 })
    const long = budgetPlan({ options: [OWN, RENT], capitalNow: 150000, monthlyBudget: 12000, horizonMonths: 72 })
    // Same budget, same hardware, opposite answers. A team planning six months and
    // a team planning six years should not be told the same thing.
    assert.equal(short.best.id, 'rent')
    assert.equal(long.best.id, 'own')
  })

  test('pay-per-token scales with spend; a fleet does not', () => {
    const plan = budgetPlan({ options: ALL, capitalNow: 150000, monthlyBudget: 7200, horizonMonths: 36 })
    const api = plan.options.find((o) => o.id === 'api')
    const own = plan.options.find((o) => o.id === 'own')
    // Double the API budget, double the tokens. The fleet serves its ceiling either
    // way, and costs the same whether saturated or idle.
    const half = budgetPlan({ options: ALL, capitalNow: 150000, monthlyBudget: 3600, horizonMonths: 36 })
    void plan
    const apiHalf = half.options.find((o) => o.id === 'api')
    assert.ok(Math.abs(api.servesPerDay / apiHalf.servesPerDay - 2) < 0.01)
    assert.equal(own.servesPerDay, OWN.ceilingPerDay)
  })

  test('crossover is where cumulative spend actually overtakes', () => {
    // own: 111000 + 7629m, api: 3600m -> equal at 111000 / (7629-3600)... but own is
    // DEARER monthly here, so it never overtakes and must not be reported.
    // own is dearer up front AND dearer monthly than the API here, so it never
    // overtakes and must not be reported as if it might.
    const none = crossovers([OWN, API], 36)
    assert.equal(none.length, 0, 'an option that is dearer both ways never crosses')

    // Dearer up front, cheaper monthly: that shape does cross.
    const [c] = crossovers([OWN, RENT], 120)
    assert.equal(c.cheaper, 'own')
    assert.equal(c.than, 'rent')
    assert.equal(c.atMonth, 63)
    assert.equal(c.withinHorizon, true)
  })

  test('cumulative spend starts at the capex and grows by the run-rate', () => {
    const [own] = cumulative([OWN], 3)
    assert.deepEqual(own.points.map((p) => p.total), [111000, 118629, 126258, 133887])
  })

  test('the verdict names the financing wall rather than burying it', () => {
    const plan = budgetPlan({ options: [OWN, RENT], capitalNow: 0, monthlyBudget: 12000, horizonMonths: 72 })
    const v = budgetVerdict(plan)
    assert.match(v, /Rent the GPUs is the best fit/)
    assert.match(v, /financing question, not a technical one/)
    assert.match(v, /\$111,000 of capital you do not have/)
    assert.match(v, /owning hardware is not on the table/)
  })

  test('when nothing fits it says what would change that', () => {
    const plan = budgetPlan({ options: [OWN], capitalNow: 0, monthlyBudget: 10, horizonMonths: 12 })
    const v = budgetVerdict(plan)
    assert.match(v, /Nothing fits this budget/)
    assert.match(v, /Serving less, or a smaller model/)
  })

  // The budget page used to compute its own inputs, which is the same failure as
  // computing its own arithmetic one step earlier: it hardcoded avgIn, avgOut and
  // peakiness to the landing defaults while letting the user pick a workload shape,
  // and it rebuilt the shared URL state from those defaults too. The three tests
  // below are the three halves of that — the shape, the link, and the capex.

  test('picking a workload shape moves everything the shape owns, as the estimate page does', () => {
    const w = WORKLOAD_SHAPES.find((s) => s.id === 'agentic')
    const agentic = applyBudgetEdit({ ...ESTIMATE_DEFAULTS }, { shapeId: 'agentic' }, WORKLOAD_SHAPES)
    assert.equal(agentic.avgIn, w.avgIn)
    assert.equal(agentic.avgOut, w.avgOut)
    assert.equal(agentic.peakiness, w.peakiness)
    // 12,000 in against the landing default of 2,000: a 4.5x understatement of the
    // token volume, which is what made the two pages disagree by up to 16.6x.
    assert.notEqual(agentic.avgIn, ESTIMATE_DEFAULTS.avgIn)

    // The one shape the project singles out as running flat at 100% duty. Holding
    // it at the default peakiness prices it at 40% duty and buys a third GPU.
    assert.equal(applyBudgetEdit({ ...ESTIMATE_DEFAULTS }, { shapeId: 'batch' }, WORKLOAD_SHAPES).peakiness, 1)

    // Every shape, so a seventh cannot be added and silently left unwired.
    for (const s of WORKLOAD_SHAPES) {
      const next = applyBudgetEdit({ ...ESTIMATE_DEFAULTS, shapeId: 'none' }, { shapeId: s.id }, WORKLOAD_SHAPES)
      assert.deepEqual([next.avgIn, next.avgOut, next.peakiness], [s.avgIn, s.avgOut, s.peakiness])
    }

    // An edit that is not a shape change leaves the token sizes alone, so a link
    // that states its own survives a change of budget.
    const held = applyBudgetEdit({ ...agentic }, { monthlyBudget: 9000 }, WORKLOAD_SHAPES)
    assert.equal(held.avgIn, w.avgIn)
  })

  test('a budget edit preserves every field the link carried', () => {
    const link = '?model=deepseek-v3&req=750000&in=12000&out=600&shape=agentic&prec=int4' +
      '&cache=45&batch=20&sov=1&peakiness=4&cap=150000&mo=20000&hz=48'
    const decoded = decodeEstimateSearch(link)
    assert.equal(Object.keys(decoded).length, Object.keys(ESTIMATE_DEFAULTS).length)

    // What the page writes back over the address bar after one edit.
    const edited = applyBudgetEdit(decoded, { horizonMonths: 12 }, WORKLOAD_SHAPES)
    const roundTripped = decodeEstimateSearch(encodeEstimateSearch(edited))
    assert.deepEqual(roundTripped, { ...decoded, horizonMonths: 12 })

    // Named one by one because these are the seven that used to vanish, and
    // sovereignty is a compliance constraint rather than a preference.
    for (const k of ['avgIn', 'avgOut', 'peakiness', 'cacheHitPct', 'batchPct', 'sovereign', 'precisionOverride']) {
      assert.deepEqual(roundTripped[k], decoded[k], `${k} must survive a visit to the budget page`)
    }
  })

  test('the purchase price is charged once over the horizon, not again inside every month', () => {
    const cash = ownCashflow(OWN_ECONOMICS)
    assert.equal(Math.round(OWN_ECONOMICS.selfHostMonthly), 6236)
    assert.equal(Math.round(cash.upfront), 74000)
    // 6,236 less the 2,056 of amortised purchase and the 309 of overhead on it.
    assert.equal(Math.round(cash.monthly), 3872)

    const asOption = { id: 'own', label: 'Own the GPUs', ...cash }
    const fixed = budgetPlan({ options: [asOption], capitalNow: 1e6, monthlyBudget: 1e6, horizonMonths: 36 })
    const doubled = budgetPlan({
      options: [{ id: 'own', label: 'Own the GPUs', upfront: OWN_ECONOMICS.capex, monthly: OWN_ECONOMICS.selfHostMonthly }],
      capitalNow: 1e6, monthlyBudget: 1e6, horizonMonths: 36
    })
    // Exactly the purchase, plus the overhead charged on it, counted a second time.
    const doubleCounted = doubled.options[0].totalOverHorizon - fixed.options[0].totalOverHorizon
    assert.ok(Math.abs(doubleCounted - OWN_ECONOMICS.capex * 1.15) < 1,
      `the old shape overcharged by ${doubleCounted}, which should be the capex plus its overhead`)

    // And the error grew with the horizon, which is why it had to be the cash
    // split rather than a fudge: at the input's maximum it billed the fleet eight
    // times over.
    const long = (o) => budgetPlan({ options: [o], capitalNow: 1e9, monthlyBudget: 1e8, horizonMonths: 240 })
    const longDoubleCounted = long({ id: 'own', label: 'Own the GPUs', upfront: OWN_ECONOMICS.capex, monthly: OWN_ECONOMICS.selfHostMonthly })
      .options[0].totalOverHorizon - long(asOption).options[0].totalOverHorizon
    assert.ok(longDoubleCounted > OWN_ECONOMICS.capex * 7)

    // The consequence a reader sees: against a rented fleet owning now overtakes
    // inside the horizon, where the doubled monthly pushed the crossover to month
    // 62 and the page printed no crossover at all.
    const rent = { id: 'rent', label: 'Rent the GPUs', upfront: 0, monthly: 7429 }
    const [cross] = crossovers([asOption, rent], 36)
    assert.equal(cross.atMonth, 21)
    assert.equal(cross.withinHorizon, true)
    assert.equal(crossovers([{ id: 'own', label: 'Own the GPUs', upfront: OWN_ECONOMICS.capex, monthly: OWN_ECONOMICS.selfHostMonthly }, rent], 36)[0].withinHorizon, false)
  })

  test('the monthly the page charges is the engine\'s own number, not a second copy of it', () => {
    // The two can only agree by construction. ownCashflow reads modelEconomics'
    // opexExCapex rather than rebuilding it out of `breakdown`, because an
    // algebraically identical second formula is a copy of the cost model that
    // nothing would notice drifting.
    const gpu = pricedGpus(J('server/paper-gpu-prices.json')).find((g) => g.id === 'h100')
    const model = pricedModels(J('server/paper-prices.json')).find((m) => m.id === 'llama-70b')
    const { own } = calculateEstimate({
      model, gpu, precision: 'fp8', shape: WORKLOAD_SHAPES[0],
      inputMode: 'requests', dailyRequests: 200000, avgIn: 2000, avgOut: 500,
      peakiness: 2.5, cacheHitPct: 0, batchPct: 0, sovereign: false
    })
    const cash = ownCashflow(own)
    assert.equal(cash.monthly, own.opexExCapex)
    assert.equal(cash.upfront, own.capex)

    // And that number is what it claims to be: the fleet without its purchase.
    const b = own.breakdown
    const expected = (b.power + b.space + b.personnel) * 1.15
    assert.ok(Math.abs(cash.monthly - expected) < 1e-6,
      `the running cost should be everything but the purchase: ${cash.monthly} vs ${expected}`)
    assert.ok(cash.monthly < own.selfHostMonthly, 'the amortised purchase must come out')

    // An object that is not a modelEconomics result is refused rather than
    // approximated, which is the only way the single source stays single.
    assert.throws(() => ownCashflow({ capex: 1, breakdown: b, selfHostMonthly: 2 }), /opexExCapex/)
  })

  test('the horizon stops at the life of the fleet being bought', () => {
    // Past the amortisation window the purchase charged on day one has bought
    // nothing: with no refresh term, a 240-month plan runs a $74,000 fleet for
    // seventeen years on one invoice. Pricing 36 and saying so is the smaller claim.
    const cash = ownCashflow(OWN_ECONOMICS)
    const asOption = { id: 'own', label: 'Own the GPUs', ...cash }
    const plan = budgetPlan({
      options: [asOption, RENT], capitalNow: 1e6, monthlyBudget: 1e6,
      horizonMonths: 240, assetLifeMonths: cash.assetLifeMonths
    })
    assert.equal(cash.assetLifeMonths, 36)
    assert.equal(plan.horizonMonths, 36, 'priced over the asset life')
    assert.equal(plan.horizonRequested, 240, 'and it still reports what was asked for')
    assert.equal(plan.horizonCapped, true)
    const own = plan.options.find((o) => o.id === 'own')
    assert.equal(Math.round(own.totalOverHorizon), Math.round(cash.upfront + cash.monthly * 36))

    // A horizon inside the life is priced as asked, and reports no cap.
    const inside = budgetPlan({
      options: [asOption, RENT], capitalNow: 1e6, monthlyBudget: 1e6,
      horizonMonths: 24, assetLifeMonths: cash.assetLifeMonths
    })
    assert.equal(inside.horizonMonths, 24)
    assert.equal(inside.horizonCapped, false)

    // Callers that pass no asset life — the public API among them — are unchanged.
    const uncapped = budgetPlan({ options: [asOption], capitalNow: 1e6, monthlyBudget: 1e6, horizonMonths: 240 })
    assert.equal(uncapped.horizonMonths, 240)
    assert.equal(uncapped.horizonCapped, false)
    assert.equal(uncapped.assetLifeMonths, null)
  })

  test('the up-front figure is dated by the constants it is built from, not by the price feed', () => {
    // The page's only date used to be the LiteLLM model-price feed's, and its
    // headline "up front" number is built entirely from the GPU purchase-price
    // constants — which hwdata.js says in as many words must not be presented as
    // live. So the page published a figure dated 2026-07 under a December date.
    const gpuFeed = J('server/paper-gpu-prices.json')
    const feed = J('server/paper-prices.json')
    const gpu = pricedGpus(gpuFeed).find((g) => g.id === 'h100')
    const model = pricedModels(feed).find((m) => m.id === 'llama-70b')
    const { own } = calculateEstimate({
      model, gpu, precision: 'fp8', shape: WORKLOAD_SHAPES[0],
      inputMode: 'requests', dailyRequests: 200000, avgIn: 2000, avgOut: 500,
      peakiness: 2.5, cacheHitPct: 0, batchPct: 0, sovereign: false
    })
    const cash = ownCashflow(own)

    // The label and the number come off ONE object, which is the rule the whole
    // repository turns on: read them off two and they eventually disagree.
    assert.equal(cash.upfront, own.capex)
    assert.equal(cash.upfrontAsOf, own.capexAsOf)
    assert.equal(cash.upfrontAsOf, CAPEX_AS_OF)

    // And they are genuinely different dates, which is the only reason any of this
    // matters. If these ever coincide the test still holds, but the risk is gone.
    assert.notEqual(CAPEX_AS_OF, feed.asOf)
    assert.notEqual(CAPEX_AS_OF, gpuFeed.asOf)

    // BOTH FEED SHAPES, because the budget page runs on the browser one: an array
    // the server has already priced. That path returned the catalogue untouched,
    // and it is the path that silently lost the live rental price for months.
    for (const shape of [gpuFeed, { gpus: pricedGpus(gpuFeed) }, null, {}]) {
      const h = pricedGpus(shape).find((g) => g.id === 'h100')
      assert.equal(h.capexAsOf, CAPEX_AS_OF, 'a GPU must carry the date of its purchase price')
    }

    // An undated purchase price is refused rather than published under whichever
    // date happens to be in scope — which is exactly how this defect arose.
    assert.throws(() => ownCashflow({ ...own, capexAsOf: undefined }), /capexAsOf/)
  })

  test('every artefact the share panel hands over carries both dates', () => {
    const shareUrl = 'https://plimsoll.example/?model=llama-70b&cap=0&mo=12000'
    const art = budgetArtefacts({
      modelLabel: 'Llama 3.3 70B',
      verdict: 'Neocloud API is the best fit: $0 up front and $3,960 a month.',
      body: ['| Option | Up front |', '|---|---|', '| Own the GPUs | $74,000 |'],
      shareUrl,
      pricesAsOf: '2026-12-13',
      capexAsOf: CAPEX_AS_OF
    })

    // The panel promises a date above three buttons. Two of them emitted none: a
    // bare URL, and a sentence of dollar figures. Those are the two a spend
    // approver forwards, which is where a number travels furthest from its caveats.
    for (const name of ['link', 'markdown', 'verdict']) {
      assert.match(art[name], /2026-12-13/, `${name} must say when the token prices were true`)
      assert.match(art[name], /2026-07/, `${name} must say when the purchase prices were true`)
    }

    // One date over both would have been the quicker fix and the wrong one: it
    // would date a 2026-07 purchase price to December.
    assert.doesNotMatch(budgetDateline('2026-12-13', CAPEX_AS_OF), /purchase prices as of 2026-12-13/)
    // Nothing is invented when a date is genuinely absent.
    assert.match(budgetDateline(null, null), /unknown[\s\S]*unknown/)

    // Copy link is still a link: the URL is the first line and survives a paste
    // into anything that autolinks.
    assert.equal(art.link.split('\n')[0], shareUrl)
    // The verdict names its model and links back, because on its own it was three
    // dollar figures about nothing in particular.
    assert.match(art.verdict, /Llama 3\.3 70B/)
    assert.ok(art.verdict.includes(shareUrl), 'the verdict must carry a way back to the page')
    assert.ok(art.markdown.includes('| Own the GPUs | $74,000 |'), 'the table still travels')
  })

  test('a zero or nonsense horizon does not produce Infinity or NaN', () => {
    for (const horizonMonths of [0, -5, 0.4]) {
      const plan = budgetPlan({ options: ALL, capitalNow: 1000, monthlyBudget: 1000, horizonMonths })
      assert.equal(plan.horizonMonths, 1)
      for (const o of plan.options) {
        assert.ok(Number.isFinite(o.totalOverHorizon), 'total must stay finite')
      }
      assert.doesNotMatch(budgetVerdict(plan), /NaN|Infinity/)
    }
  })
})
