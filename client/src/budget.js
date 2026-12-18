// The inverse question: given a budget, what can a team actually do?
//
// The rest of this project answers "here is my workload, what will it cost?" That
// is the question a calculator naturally asks and the wrong way round for anyone
// deciding whether to start.
//
// WHY THIS IS A CORRECTION AND NOT A FEATURE. The cost model computes
// `capex / amortMonths` and reports the result as a monthly figure. That silently
// assumes the capital exists and can be spread over three years at no cost of
// capital. For a small team both halves are usually false, and nothing on screen
// said so — which means the tool would recommend buying $111,000 of GPUs to a team
// with $4,000 a month and no bank balance, and a team with $200,000 in the bank got
// exactly the same verdict. Capital availability was not an input.
//
// A finance assumption wearing a technical answer's clothes is precisely what this
// project exists to catch in other people's numbers.
//
// NOTHING HERE RE-DERIVES A COST. Every figure arrives from modelEconomics() and is
// only filtered, compared and projected. The moment this file computes a price of
// its own it starts disagreeing with the paper, which is this repository's named
// failure mode.

// How one edit on the budget page becomes the state it shares with Estimate.
//
// This lives here rather than in the view because the view got it wrong in both
// directions at once, and both failures were failures of *input* rather than of
// arithmetic — which is the same mistake as re-deriving a price, one step earlier.
//
//   Fields this page has no control for are carried through untouched. They
//   arrived in somebody's link and belong to whoever sent it. Rebuilding the state
//   from the defaults instead dropped precision, cache, batch and the sovereignty
//   requirement — a compliance constraint, not a preference — and then wrote the
//   truncated version back over the address bar.
//
//   A workload shape owns more than the resident context and prefix reuse that
//   calculateEstimate reads off the shape object. It also owns avgIn, avgOut and
//   peakiness, which Decide.jsx's selector sets the moment the shape moves. A page
//   that leaves those behind prices a different workload under the same shape name
//   — and the two pages then publish different costs for the same named shape.
//
// `shapes` is a parameter rather than an import so this file goes on depending on
// nothing: every figure here still arrives from somewhere else.
export function applyBudgetEdit(state, patch, shapes = []) {
  const next = { ...state, ...patch }
  // Only on an actual change, so a link that states its own token sizes keeps them.
  if (patch.shapeId != null && patch.shapeId !== state.shapeId) {
    const shape = shapes.find((s) => s.id === patch.shapeId)
    if (shape) {
      next.avgIn = shape.avgIn
      next.avgOut = shape.avgOut
      next.peakiness = shape.peakiness
    }
  }
  return next
}

// Owning, expressed as the money actually falls due.
//
// modelEconomics reports `selfHostMonthly` with the amortised purchase already
// inside it — (capex - residual)/amortMonths, plus overhead on that share. That is
// the right number for a cost per token and the wrong one for this page, which
// charges capex up front as well: `upfront + monthly x T` then pays for the
// hardware twice, and at the 240-month horizon the input allows, nearly eight times.
//
// THE MODELLING CHOICE IS CASH, NOT ACCOUNTING. "Up front" here means money that
// has to exist on day one, which is the distinction this whole page was built to
// make, so the purchase is charged once at month zero and the monthly is what it
// costs to run the fleet afterwards: power, space, people, and the overhead on
// those.
//
// Both terms are read off modelEconomics rather than rebuilt here. `opexExCapex` is
// the quantity hwcalc already computes for the payback figure; computing it a second
// time from `breakdown` — even by an identical formula — gives this page its own
// copy of the cost model to drift away from, which is the failure this whole file
// is a correction for.
//
// Residual value is not credited back at the end of the horizon. It is zero by
// default (RESIDUAL_VALUE, and deliberately so), and a resale cheque in month T is
// a different cash line from a cheaper month — smearing it across the horizon
// would reintroduce exactly the amortisation this function exists to undo.
//
// THE UP-FRONT FIGURE IS THE ONE NUMBER ON THIS PAGE WITH NO FEED BEHIND IT, so its
// date is carried out alongside it. Splitting owning into two cash lines also splits
// its provenance: the monthly is power, space and people, the up front is purchase
// prices that are dated constants because nothing published tracks them. Whoever
// prints `upfront` has `upfrontAsOf` in the same object and cannot reach for a
// different feed's date by accident, which is what happened.
export function ownCashflow(own) {
  if (!own || !Number.isFinite(own.opexExCapex)) {
    // Loud rather than approximate: a fallback here would quietly reintroduce the
    // second copy of the formula this function exists to delete.
    throw new TypeError('ownCashflow needs a modelEconomics result (opexExCapex is missing)')
  }
  if (!own.capexAsOf) {
    // Same refusal, for the same reason. An undated purchase price reaching a page
    // is how it ends up wearing whatever date is nearest.
    throw new TypeError('ownCashflow needs a dated capex (capexAsOf is missing)')
  }
  return {
    upfront: own.capex,
    upfrontAsOf: own.capexAsOf,
    monthly: own.opexExCapex,
    // Carried through so the caller can cap the horizon at it — see budgetPlan.
    assetLifeMonths: own.amortMonths ?? null
  }
}

// Two tests, and the gap between them is the whole point.
//
//   cashflow-feasible — you can actually pay for it as it falls due. Capex has to
//                       come out of capital you hold TODAY.
//   total-feasible    — it is affordable across the horizon in aggregate.
//
// An option is routinely total-feasible and NOT cashflow-feasible: over three years
// owning may cost less than renting, and still be impossible because the money is
// needed in month one. That case is the one every amortised figure hides.
//
// THE HORIZON IS CAPPED AT THE ASSET'S LIFE, AND THAT IS A MODELLING CHOICE.
//
// Charging the purchase once at month zero is right for as long as the purchase
// lasts, and only that long. Past `assetLifeMonths` — the window hwcalc writes the
// hardware down over — the fleet has to be bought again, and a plan that charges
// `upfront + monthly x T` with no refresh term runs it free from month 37 onward:
// at the 240 months the input allows, one $74,000 invoice would buy twenty years of
// hardware. That is the same class of answer as a payback longer than the asset,
// which hwcalc.js already refuses to quote (`paybackMonths`, nulled past
// `amortMonths`) for exactly this reason.
//
// The alternative was a refresh term — re-charging capex every life-span. It was
// not taken, because every other number here is linear in T and a step function
// would make `crossovers` and `cumulative` wrong in a way neither currently is, and
// because a replacement in year four is a forecast about hardware nobody can price
// today. Refusing to answer beyond the asset's life is the smaller claim.
//
// The horizon the caller ASKED for is reported alongside, and not written back over
// the shared link: the caller's input is the caller's, and quietly rewriting it is
// the sibling of the bug this page already had.
export function budgetPlan({ options, capitalNow = 0, monthlyBudget = 0, horizonMonths = 36, assetLifeMonths = null }) {
  const requested = Math.max(1, Math.round(horizonMonths))
  const life = Number.isFinite(assetLifeMonths) && assetLifeMonths >= 1
    ? Math.round(assetLifeMonths)
    : null
  const horizonCapped = life != null && requested > life
  const T = horizonCapped ? life : requested
  const C = Math.max(0, capitalNow)
  const M = Math.max(0, monthlyBudget)
  const totalBudget = C + M * T

  const assessed = options.map((o) => {
    const upfront = Math.max(0, o.upfront || 0)
    const monthly = Math.max(0, o.monthly || 0)
    const totalOverHorizon = upfront + monthly * T

    const capitalShort = Math.max(0, upfront - C)
    const runRateShort = Math.max(0, monthly - M)
    const cashflowFeasible = capitalShort === 0 && runRateShort === 0
    const totalFeasible = totalOverHorizon <= totalBudget

    // Why it is out, in the order a reader can act on. Capital first: a run-rate
    // problem can sometimes be solved by serving less, a capital wall cannot.
    const blockedBy = cashflowFeasible ? null
      : capitalShort > 0 && runRateShort > 0 ? 'both'
        : capitalShort > 0 ? 'capital' : 'run-rate'

    return {
      ...o,
      upfront,
      monthly,
      totalOverHorizon,
      cashflowFeasible,
      totalFeasible,
      blockedBy,
      capitalShort,
      runRateShort,
      // Spare run-rate, which is what a team actually feels month to month.
      headroomMonthly: M - monthly,
      // What this option can serve for the money, which is NOT symmetric:
      // pay-per-token scales with spend, a fleet is a step function that costs the
      // same whether you saturate it or not.
      servesPerDay: o.meteredPer1M > 0
        ? (M / o.meteredPer1M) * 1e6 / 30
        : (o.ceilingPerDay ?? null)
    }
  })

  const affordable = assessed.filter((o) => o.cashflowFeasible)
  // Cheapest across the horizon among those actually reachable. Ranking on monthly
  // alone would prefer a cheap run-rate that never repays its capex.
  const best = affordable.length
    ? affordable.reduce((a, b) => (b.totalOverHorizon < a.totalOverHorizon ? b : a))
    : null

  // An option that is cheaper overall and cannot be paid for. Naming these is most
  // of the value: it turns "self-host wins" into "self-host wins and you cannot
  // afford it yet, and here is the number you would need."
  const outOfReach = assessed
    .filter((o) => !o.cashflowFeasible && o.totalFeasible)
    .sort((a, b) => a.totalOverHorizon - b.totalOverHorizon)

  return {
    horizonMonths: T,          // what was actually priced
    horizonRequested: requested,
    horizonCapped,             // true when the two differ, so the page can say so
    assetLifeMonths: life,
    capitalNow: C,
    monthlyBudget: M,
    totalBudget,
    options: assessed.sort((a, b) => a.totalOverHorizon - b.totalOverHorizon),
    affordable,
    best,
    outOfReach,
    crossovers: crossovers(assessed, T),
    nothingFits: affordable.length === 0
  }
}

// Where cumulative spend on one option overtakes another, month by month.
//
// This is the number a flat monthly comparison cannot show. Owning is capex-heavy
// then cheap; renting and pay-per-token are flat. Which is cheapest therefore
// depends entirely on how long you hold the question open — and a team planning six
// months and a team planning three years should not get the same answer.
export function crossovers(options, horizonMonths) {
  const out = []
  for (const a of options) {
    for (const b of options) {
      if (a.id === b.id) continue
      // Only interesting where a costs more upfront and less per month: that is the
      // shape that crosses. Anything else never overtakes and is not reported.
      if (!(a.upfront > b.upfront && a.monthly < b.monthly)) continue
      const month = (a.upfront - b.upfront) / (b.monthly - a.monthly)
      if (!Number.isFinite(month) || month <= 0) continue
      out.push({
        cheaper: a.id,
        than: b.id,
        atMonth: Math.ceil(month),
        withinHorizon: month <= horizonMonths
      })
    }
  }
  return out.sort((x, y) => x.atMonth - y.atMonth)
}

// Cumulative spend per option, for plotting and for the exported summary.
export function cumulative(options, horizonMonths) {
  const T = Math.max(1, Math.round(horizonMonths))
  return options.map((o) => ({
    id: o.id,
    label: o.label,
    points: Array.from({ length: T + 1 }, (_, m) => ({
      month: m,
      total: (o.upfront || 0) + (o.monthly || 0) * m
    }))
  }))
}

// One sentence a founder can act on, which is the actual deliverable. A table of
// numbers is what they already could not interpret.
export function budgetVerdict(plan, fmt = (n) => `$${Math.round(n).toLocaleString('en-US')}`) {
  const { best, outOfReach, nothingFits, monthlyBudget, capitalNow, horizonMonths } = plan
  if (nothingFits) {
    const closest = plan.options[0]
    const why = closest.blockedBy === 'capital'
      ? `${fmt(closest.capitalShort)} more capital`
      : closest.blockedBy === 'run-rate'
        ? `${fmt(closest.runRateShort)} more a month`
        : `${fmt(closest.capitalShort)} more capital and ${fmt(closest.runRateShort)} more a month`
    return `Nothing fits this budget. The closest is ${closest.label}, which needs ${why}. ` +
      `Serving less, or a smaller model, moves this more than any hardware choice.`
  }

  const parts = [
    `${best.label} is the best fit: ${fmt(best.upfront)} up front and ${fmt(best.monthly)} a month, ` +
    `${fmt(best.totalOverHorizon)} over ${horizonMonths} months.`
  ]

  if (best.headroomMonthly > 0) {
    parts.push(`That leaves ${fmt(best.headroomMonthly)} a month spare.`)
  }

  const blocked = outOfReach[0]
  if (blocked && blocked.totalOverHorizon < best.totalOverHorizon) {
    const gap = fmt(best.totalOverHorizon - blocked.totalOverHorizon)
    const need = blocked.blockedBy === 'capital'
      ? `${fmt(blocked.capitalShort)} of capital you do not have`
      : blocked.blockedBy === 'run-rate'
        ? `${fmt(blocked.runRateShort)} more a month than you have`
        : `more capital and a higher run-rate than you have`
    // The sentence the amortised figure was hiding.
    parts.push(
      `${blocked.label} would be ${gap} cheaper over the same period, but it needs ${need}. ` +
      `That is a financing question, not a technical one.`
    )
  }

  const cross = plan.crossovers.find((c) => c.withinHorizon)
  if (cross) {
    const a = plan.options.find((o) => o.id === cross.cheaper)
    const b = plan.options.find((o) => o.id === cross.than)
    parts.push(`${a.label} overtakes ${b.label} on cost at month ${cross.atMonth}; before that it does not.`)
  }

  if (capitalNow === 0) {
    parts.push('With no capital, owning hardware is not on the table whatever the monthly figure says.')
  }

  return parts.join(' ')
}

// WHAT LEAVES THE PAGE, AND WHAT IT HAS TO CARRY WITH IT.
//
// The share panel hands over three artefacts under one promise — "every link
// carries the workload, the budget and the as-of date" — and two of them carried no
// date at all. `Copy link` emitted a bare URL; `Copy the verdict` emitted a sentence
// of dollar figures with no model, no date and no way back to the page. Those are
// precisely the two a spend approver forwards.
//
// A shared artefact is the most decontextualised form an estimate takes: the reader
// has the figure without the page, the caveats, or anyone to ask. So the as-of dates
// travel with it or the artefact is worse than nothing — a confident number with no
// way to check it (docs/architecture.md §6, .github/REVIEW.md §7).
//
// TWO DATES, BECAUSE THERE ARE TWO SOURCES AND NEITHER STANDS IN FOR THE OTHER.
// Token prices come from a feed that moves. Purchase prices are dated constants, as
// hwdata.js says in as many words, because no open feed publishes street prices for
// GPUs — and the "up front" column is built entirely from them. Stamping that column
// with the model-price feed's date is not a rounding of the truth, it is a claim
// about the capex that is false by several months.
//
// Assembled here rather than in the view because three buttons emitting three
// strings is three chances to leave one undated, and only the first was ever
// noticed. One function, one test, three artefacts.
export function budgetDateline(pricesAsOf, capexAsOf) {
  return `Token prices as of ${pricesAsOf || 'unknown'}; hardware purchase prices as of ` +
    `${capexAsOf || 'unknown'}, a dated constant rather than a live feed.`
}

export function budgetArtefacts({
  modelLabel, verdict, body = [], shareUrl, pricesAsOf, capexAsOf, caveat = ''
}) {
  const dateline = budgetDateline(pricesAsOf, capexAsOf)
  const reproduce = `Reproduce: ${shareUrl}`
  return {
    dateline,
    // Still a link, now one that says when the numbers behind it were true. On its
    // own a URL reproduces today's feed, which is a different claim from the figure
    // the sender was looking at.
    link: `${shareUrl}\n${dateline}`,
    // The sentence somebody pastes into a thread, which is where this page's output
    // actually ends up. It names the model for the same reason it carries the dates:
    // out of context it was three dollar figures about nothing in particular.
    verdict: [`${modelLabel}: ${verdict}`, dateline, reproduce].join('\n'),
    markdown: [
      `## Can we afford to serve ${modelLabel}?`,
      '',
      verdict,
      '',
      ...body,
      '',
      caveat ? `${dateline} ${caveat}` : dateline,
      reproduce
    ].join('\n')
  }
}
