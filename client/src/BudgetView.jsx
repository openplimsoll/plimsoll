import React, { useMemo, useState, useEffect, useRef } from 'react'
import { pricedModels, pricedGpus, servingPrecisionFor } from './hwdata.js'
import { WORKLOAD_SHAPES } from './hwcalc.js'
import { calculateEstimate } from './estimate.js'
import { budgetPlan, budgetVerdict, cumulative, applyBudgetEdit, ownCashflow, budgetArtefacts } from './budget.js'
import { decodeEstimateSearch, encodeEstimateSearch } from './urlState.js'

// The budget question, given its own page.
//
// It lived at the foot of the Estimate view and did not belong there. Estimate is a
// dense instrument — sliders, disclosures, a dozen levers — for someone pulling an
// answer apart. This asks three questions and gives one sentence back, and that is a
// different job for a different person: the one who has to approve the spend rather
// than design the system.
//
// It shares URL state with Estimate deliberately. A link carries the workload AND
// the constraints, so switching tabs keeps your place and a shared budget link
// reconstructs the whole thing rather than half of it.

const money = (n) => (Number.isFinite(n) ? `$${Math.round(n).toLocaleString('en-US')}` : '—')
const perDay = (n) => {
  if (!Number.isFinite(n) || n == null) return null
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B tokens/day`
  if (n >= 1e6) return `${Math.round(n / 1e6)}M tokens/day`
  return `${Math.round(n).toLocaleString('en-US')} tokens/day`
}

export default function BudgetView({ feed, gpuFeed, orInfo }) {
  const initial = useMemo(
    () => decodeEstimateSearch(typeof window !== 'undefined' ? window.location.search : ''),
    []
  )
  // ONE object, holding every field the link carries rather than the six this page
  // has controls for. The rest pass through untouched — see applyBudgetEdit.
  const [state, setState] = useState(initial)
  const edit = (patch) => setState((s) => applyBudgetEdit(s, patch, WORKLOAD_SHAPES))
  const [copied, setCopied] = useState(null)

  const { inputMode, dailyRequests, capitalNow, monthlyBudget, horizonMonths } = state

  const models = useMemo(() => pricedModels(feed), [feed])
  const gpu = useMemo(() => pricedGpus(gpuFeed).find((g) => g.id === 'h100'), [gpuFeed])
  const model = models.find((m) => m.id === state.modelId) || models[0]
  const shape = WORKLOAD_SHAPES.find((s) => s.id === state.shapeId) || WORKLOAD_SHAPES[0]

  const urlState = useMemo(
    () => ({ ...state, modelId: model?.id || state.modelId, shapeId: shape.id }),
    [state, model?.id, shape.id]
  )

  // Keep the address bar honest, without stacking history entries on every keystroke.
  const mounted = useRef(false)
  useEffect(() => {
    if (!mounted.current) { mounted.current = true; return }
    const qs = encodeEstimateSearch(urlState)
    window.history.replaceState(null, '', window.location.pathname + qs + window.location.hash)
  }, [urlState])

  // Every workload input comes from `state`, which means from the link. Pinning any
  // of them to a default here is what made this page price a different workload
  // from the one Estimate was showing for the same URL.
  const calc = useMemo(() => {
    if (!model || !gpu) return null
    const native = servingPrecisionFor(model, orInfo?.servingPrecision?.[model.id]).id
    return calculateEstimate({
      model, gpu, precision: state.precisionOverride || native, shape,
      inputMode: state.inputMode, dailyRequests: state.dailyRequests,
      avgIn: state.avgIn, avgOut: state.avgOut, peakiness: state.peakiness,
      rawPeak: state.rawPeak, rawDuty: state.rawDuty,
      cacheHitPct: state.cacheHitPct, batchPct: state.batchPct, sovereign: state.sovereign
    })
  }, [model, gpu, shape, state, orInfo])

  if (!calc) return <p className="muted">Loading prices…</p>

  const { e, own, rent } = calc
  // Owning is the only option whose money does not fall due evenly, so it is the
  // only one that needs splitting apart before the horizon arithmetic sees it.
  const ownCash = ownCashflow(own)
  const options = [
    { id: 'own', label: 'Own the GPUs', upfront: ownCash.upfront, monthly: ownCash.monthly, ceilingPerDay: e.breakEvenExceedsCapacity ? null : e.fleetCeilingPerDay },
    { id: 'rent', label: 'Rent the GPUs', upfront: 0, monthly: rent.selfHostMonthly, ceilingPerDay: e.breakEvenExceedsCapacity ? null : e.fleetCeilingPerDay },
    { id: 'api', label: 'Neocloud API', upfront: 0, monthly: e.apiMonthly, meteredPer1M: e.apiPer1M }
  ]
  const active = monthlyBudget > 0 || capitalNow > 0
  // Capped at the life of the fleet being bought, because past that the purchase
  // charged on day one has stopped buying anything — see budgetPlan.
  const plan = budgetPlan({
    options, capitalNow, monthlyBudget, horizonMonths,
    assetLifeMonths: ownCash.assetLifeMonths
  })
  // Everything below prices and prints `priced`, never the raw input, so the figure
  // on screen is the figure the horizon beneath it was computed over.
  const priced = plan.horizonMonths
  const verdict = budgetVerdict(plan, money)
  const shareUrl = `${window.location.origin}${window.location.pathname}${encodeEstimateSearch(urlState)}`
  // TWO DATES, NOT ONE. The per-month and per-token figures move with the model
  // price feed; the up-front column is purchase prices that have no feed at all.
  // The capex date is read off the same object as the capex — see ownCashflow —
  // rather than off whatever date the page happens to be holding, which is how an
  // up-front figure dated 2026-07 came to be published under the feed's today.
  const pricesAsOf = feed?.asOf || 'unknown'
  const capexAsOf = ownCash.upfrontAsOf
  // Said the way the link states it. A link in peak mode carries no request count
  // at all, so reporting one would be inventing it.
  const workloadSummary = inputMode === 'peak'
    ? `${Number(state.rawPeak).toLocaleString('en-US')} tokens/min at peak, ${state.rawDuty}% duty`
    : `${Number(dailyRequests).toLocaleString('en-US')} requests/day`

  // The three things this page hands to somebody who is not looking at it. All of
  // them are assembled in budget.js, because the panel above them promises a date
  // and two of the three used to carry none — and a promise kept in three places
  // is a promise broken in two of them.
  const share = budgetArtefacts({
    modelLabel: model.label,
    verdict,
    shareUrl,
    pricesAsOf,
    capexAsOf,
    body: [
      `| Option | Up front | Per month | Over ${priced} mo | Reachable |`,
      '|---|---|---|---|---|',
      ...plan.options.map((o) => `| ${o.label} | ${o.upfront > 0 ? money(o.upfront) : '—'} | ${money(o.monthly)} | ${money(o.totalOverHorizon)} | ${o.cashflowFeasible ? 'yes' : (o.blockedBy === 'capital' ? `needs ${money(o.capitalShort)} capital` : `${money(o.runRateShort)}/mo over`)} |`),
      '',
      `Workload: ${workloadSummary}, ${shape.label || shape.id}.`,
      `Budget: ${money(capitalNow)} capital, ${money(monthlyBudget)}/month, ${priced} months.`,
      ...(plan.horizonCapped
        ? [`Horizon asked for ${plan.horizonRequested} months and priced over ${priced}, the fleet's assumed life: beyond it the hardware is bought again and that is not modelled.`]
        : [])
    ],
    caveat: 'The purchase is charged once, on day one; the monthly is what the fleet costs to run. No resale value is credited at the end, which overstates owning. No cost of capital is modelled, which flatters it.'
  })

  const copy = (text, kind) => {
    navigator.clipboard?.writeText(text).then(
      () => { setCopied(kind); setTimeout(() => setCopied(null), 1600) },
      () => {}
    )
  }

  const curve = cumulative(plan.options, priced)
  const peak = Math.max(...curve.flatMap((c) => c.points.map((p) => p.total)), 1)

  return (
    <div className="budgetview">
      <p className="bv-lede">
        The estimate page asks what a workload costs. This asks the question a team
        actually has: <b>given what we can spend, what is open to us?</b> Owning
        hardware needs its money on day one, and a monthly figure that quietly divides
        a purchase by thirty-six months hides that.
      </p>

      <section className="panel bv-inputs">
        <label>
          <span>Model</span>
          <select value={model.id} onChange={(ev) => edit({ modelId: ev.target.value })}>
            {models.slice(0, 30).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
        </label>
        <label>
          <span>Workload shape</span>
          <select value={shape.id} onChange={(ev) => edit({ shapeId: ev.target.value })}>
            {WORKLOAD_SHAPES.map((s) => <option key={s.id} value={s.id}>{s.label || s.id}</option>)}
          </select>
          <small>
            {shape.avgIn.toLocaleString()} in / {shape.avgOut.toLocaleString()} out per request,
            peak {shape.peakiness}x. Changing the shape moves all of them.
          </small>
        </label>
        {inputMode === 'requests' ? (
          <label>
            <span>Requests per day</span>
            <input type="number" min="0" step="10000" value={dailyRequests}
              onChange={(ev) => edit({ dailyRequests: Math.max(0, +ev.target.value || 0) })} />
          </label>
        ) : (
          // The link stated the workload as a peak rather than a request count, and
          // it carries no request count to fall back on.
          <>
            <label>
              <span>Peak tokens per minute</span>
              <input type="number" min="0" step="10000" value={state.rawPeak}
                onChange={(ev) => edit({ rawPeak: Math.max(0, +ev.target.value || 0) })} />
            </label>
            <label>
              <span>Duty cycle (%)</span>
              <input type="number" min="1" max="100" step="5" value={state.rawDuty}
                onChange={(ev) => edit({ rawDuty: Math.min(100, Math.max(1, +ev.target.value || 1)) })} />
            </label>
          </>
        )}
        <label>
          <span>Capital available now</span>
          <input type="number" min="0" step="10000" value={capitalNow}
            onChange={(ev) => edit({ capitalNow: Math.max(0, +ev.target.value || 0) })} />
          <small>Often zero, and that is the point.</small>
        </label>
        <label>
          <span>Budget per month</span>
          <input type="number" min="0" step="1000" value={monthlyBudget}
            onChange={(ev) => edit({ monthlyBudget: Math.max(0, +ev.target.value || 0) })} />
        </label>
        <label>
          <span>Horizon (months)</span>
          <input type="number" min="1" max="240" step="6" value={horizonMonths}
            onChange={(ev) => edit({ horizonMonths: Math.min(240, Math.max(1, +ev.target.value || 1)) })} />
          {ownCash.assetLifeMonths > 0 && (
            <small>
              Priced over at most {ownCash.assetLifeMonths} months, the fleet's assumed
              life. Past that it has to be bought again, and nothing here models that.
            </small>
          )}
        </label>
      </section>

      {!active && (
        <p className="muted bv-empty">
          Enter a budget above. With nothing entered every option looks reachable,
          which is exactly the assumption this page exists to question.
        </p>
      )}

      {active && (
        <>
          <section className="panel bv-verdict">
            <h2>{plan.nothingFits ? 'Nothing fits this budget' : `Best fit: ${plan.best.label}`}</h2>
            <p>{verdict}</p>
            {plan.horizonCapped && (
              // Said here rather than only in the footer, because the number in the
              // input and the number everything was priced over now differ.
              <p className="muted small">
                You asked for {plan.horizonRequested} months and this is priced over {priced},
                the fleet's assumed life. Charging the purchase once is only honest while
                the purchase lasts; beyond {priced} months the hardware is bought again and
                nothing here models the second invoice.
              </p>
            )}
          </section>

          <section className="panel">
            <h3>Every option, and whether you can reach it</h3>
            <table className="budget-table">
              <thead>
                <tr>
                  <th>Option</th>
                  {/* The date belongs on the column, because this one column is the
                      only place on the page where the figures come from constants
                      rather than a feed. */}
                  <th>Up front<br /><small className="muted">as of {capexAsOf}</small></th>
                  <th>Per month<br /><small className="muted">as of {pricesAsOf}</small></th>
                  <th>Over {priced} mo</th><th>Serves</th><th>Reachable?</th>
                </tr>
              </thead>
              <tbody>
                {plan.options.map((o) => (
                  <tr key={o.id} className={o.cashflowFeasible ? '' : 'blocked'}>
                    <td>{o.label}{plan.best?.id === o.id && <span className="pill best">best fit</span>}</td>
                    <td>{o.upfront > 0 ? money(o.upfront) : '—'}</td>
                    <td>{money(o.monthly)}</td>
                    <td>{money(o.totalOverHorizon)}</td>
                    <td className="muted small">{perDay(o.servesPerDay) || '—'}</td>
                    <td>
                      {o.cashflowFeasible ? <span className="ok">yes</span> : (
                        <span className="no">
                          {o.blockedBy === 'capital' && `needs ${money(o.capitalShort)} capital`}
                          {o.blockedBy === 'run-rate' && `${money(o.runRateShort)}/mo over budget`}
                          {o.blockedBy === 'both' && `${money(o.capitalShort)} capital and ${money(o.runRateShort)}/mo short`}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p className="muted small">
              Owning is charged once, on day one. Its per-month figure is what the
              fleet costs to run after that — power, space, people and overhead —
              not the purchase divided by an amortisation window. Charging both
              would bill the hardware twice across the horizon.
            </p>
            <p className="muted small">
              The two columns are dated separately because they come from different
              places. Token and rental prices track a feed. Purchase prices do not:
              no open feed publishes what a card actually sells for, so they are
              constants dated {capexAsOf} and nothing here refreshes them. Expect
              the up-front column to be the stalest number on this page.
            </p>
          </section>

          <section className="panel">
            <h3>Cumulative spend over {priced} months</h3>
            <p className="muted small">
              Owning is capex-heavy then cheap. Renting and pay-per-token are flat.
              Which is cheapest depends entirely on how long you hold the question open.
            </p>
            <svg className="bv-chart" viewBox="0 0 640 220" role="img"
                 aria-label={`Cumulative spend over ${priced} months for ${curve.map((c) => c.label).join(', ')}`}>
              {curve.map((c, i) => (
                <polyline key={c.id} fill="none" strokeWidth="2.5"
                  stroke={['#b9d194', '#f4a340', '#8fb8e8'][i % 3]}
                  points={c.points.map((p) => `${20 + (p.month / priced) * 600},${200 - (p.total / peak) * 180}`).join(' ')} />
              ))}
              <line x1="20" y1="200" x2="620" y2="200" stroke="#8f8d81" strokeWidth="1" />
            </svg>
            <div className="bv-legend">
              {curve.map((c, i) => (
                <span key={c.id}><i style={{ background: ['#b9d194', '#f4a340', '#8fb8e8'][i % 3] }} />{c.label}</span>
              ))}
            </div>
            {plan.crossovers.filter((c) => c.withinHorizon).map((c) => {
              const a = plan.options.find((o) => o.id === c.cheaper)
              const b = plan.options.find((o) => o.id === c.than)
              return (
                <p key={`${c.cheaper}-${c.than}`} className="muted small">
                  <b>{a.label}</b> overtakes <b>{b.label}</b> at <b>month {c.atMonth}</b>.
                  Before that it does not, whatever the monthly figure suggests.
                </p>
              )
            })}
          </section>

          <section className="panel bv-share">
            <h3>Send this to whoever approves the spend</h3>
            <p className="muted small">
              All three carry the workload, the budget and both as-of dates, so the
              person reading it can reproduce the number rather than take it. Two of
              them used to carry no date at all, and they are the two most likely to
              be forwarded on their own.
            </p>
            <div className="bv-actions">
              <button onClick={() => copy(share.link, 'link')}>{copied === 'link' ? 'Copied' : 'Copy link'}</button>
              <button onClick={() => copy(share.markdown, 'md')}>{copied === 'md' ? 'Copied' : 'Copy as Markdown'}</button>
              <button onClick={() => copy(share.verdict, 'verdict')}>{copied === 'verdict' ? 'Copied' : 'Copy the verdict'}</button>
            </div>
          </section>

          <p className="muted small bv-caveat">
            {share.dateline} Owned hardware is charged once, on
            day one, and nothing is credited back when it is sold, which overstates
            what owning costs. No cost of capital is modelled, which flatters it.
            Neither is measured, and they partly offset. The horizon stops at the
            fleet's assumed life because the replacement after it is not modelled.
          </p>
        </>
      )}
    </div>
  )
}
