import React, { useMemo, useState, useEffect, useRef } from 'react'
import { pricedModels, pricedGpus, servingPrecisionFor } from './hwdata.js'
import { WORKLOAD_SHAPES } from './hwcalc.js'
import { calculateEstimate } from './estimate.js'
import { budgetPlan, budgetVerdict, cumulative } from './budget.js'
import { decodeEstimateSearch, encodeEstimateSearch, ESTIMATE_DEFAULTS } from './urlState.js'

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
  const [modelId, setModelId] = useState(initial.modelId)
  const [shapeId, setShapeId] = useState(initial.shapeId)
  const [dailyRequests, setDailyRequests] = useState(initial.dailyRequests)
  const [capitalNow, setCapitalNow] = useState(initial.capitalNow)
  const [monthlyBudget, setMonthlyBudget] = useState(initial.monthlyBudget)
  const [horizonMonths, setHorizonMonths] = useState(initial.horizonMonths)
  const [copied, setCopied] = useState(null)

  const models = useMemo(() => pricedModels(feed), [feed])
  const gpu = useMemo(() => pricedGpus(gpuFeed).find((g) => g.id === 'h100'), [gpuFeed])
  const model = models.find((m) => m.id === modelId) || models[0]
  const shape = WORKLOAD_SHAPES.find((s) => s.id === shapeId) || WORKLOAD_SHAPES[0]

  const urlState = useMemo(() => ({
    ...ESTIMATE_DEFAULTS,
    modelId: model?.id, shapeId: shape.id, inputMode: 'requests', dailyRequests,
    capitalNow, monthlyBudget, horizonMonths
  }), [model?.id, shape.id, dailyRequests, capitalNow, monthlyBudget, horizonMonths])

  // Keep the address bar honest, without stacking history entries on every keystroke.
  const mounted = useRef(false)
  useEffect(() => {
    if (!mounted.current) { mounted.current = true; return }
    const qs = encodeEstimateSearch(urlState)
    window.history.replaceState(null, '', window.location.pathname + qs + window.location.hash)
  }, [urlState])

  const calc = useMemo(() => {
    if (!model || !gpu) return null
    const precision = servingPrecisionFor(model, orInfo?.servingPrecision?.[model.id]).id
    return calculateEstimate({
      model, gpu, precision, shape, inputMode: 'requests',
      dailyRequests, avgIn: ESTIMATE_DEFAULTS.avgIn, avgOut: ESTIMATE_DEFAULTS.avgOut,
      peakiness: ESTIMATE_DEFAULTS.peakiness, rawPeak: ESTIMATE_DEFAULTS.rawPeak,
      rawDuty: ESTIMATE_DEFAULTS.rawDuty, cacheHitPct: 0, batchPct: 0, sovereign: false
    })
  }, [model, gpu, shape, dailyRequests, orInfo])

  if (!calc) return <p className="muted">Loading prices…</p>

  const { e, own, rent } = calc
  const options = [
    { id: 'own', label: 'Own the GPUs', upfront: own.capex, monthly: own.selfHostMonthly, ceilingPerDay: e.breakEvenExceedsCapacity ? null : e.fleetCeilingPerDay },
    { id: 'rent', label: 'Rent the GPUs', upfront: 0, monthly: rent.selfHostMonthly, ceilingPerDay: e.breakEvenExceedsCapacity ? null : e.fleetCeilingPerDay },
    { id: 'api', label: 'Neocloud API', upfront: 0, monthly: e.apiMonthly, meteredPer1M: e.apiPer1M }
  ]
  const active = monthlyBudget > 0 || capitalNow > 0
  const plan = budgetPlan({ options, capitalNow, monthlyBudget, horizonMonths })
  const verdict = budgetVerdict(plan, money)
  const shareUrl = `${window.location.origin}${window.location.pathname}${encodeEstimateSearch(urlState)}`

  // What somebody forwards internally. Leads with the sentence, carries the table,
  // and keeps the as-of date and the link — a budget pasted into a thread without
  // its date is a number nobody can check.
  const asMarkdown = () => [
    `## Can we afford to serve ${model.label}?`,
    '',
    verdict,
    '',
    `| Option | Up front | Per month | Over ${horizonMonths} mo | Reachable |`,
    '|---|---|---|---|---|',
    ...plan.options.map((o) => `| ${o.label} | ${o.upfront > 0 ? money(o.upfront) : '—'} | ${money(o.monthly)} | ${money(o.totalOverHorizon)} | ${o.cashflowFeasible ? 'yes' : (o.blockedBy === 'capital' ? `needs ${money(o.capitalShort)} capital` : `${money(o.runRateShort)}/mo over`)} |`),
    '',
    `Workload: ${Number(dailyRequests).toLocaleString('en-US')} requests/day, ${shape.label || shape.id}.`,
    `Budget: ${money(capitalNow)} capital, ${money(monthlyBudget)}/month, ${horizonMonths} months.`,
    `Prices as of ${feed?.asOf || 'unknown'}. Owned hardware is amortised to zero — no resale modelled. No cost of capital modelled.`,
    `Reproduce: ${shareUrl}`
  ].join('\n')

  const copy = (text, kind) => {
    navigator.clipboard?.writeText(text).then(
      () => { setCopied(kind); setTimeout(() => setCopied(null), 1600) },
      () => {}
    )
  }

  const curve = cumulative(plan.options, horizonMonths)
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
          <select value={model.id} onChange={(ev) => setModelId(ev.target.value)}>
            {models.slice(0, 30).map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
          </select>
        </label>
        <label>
          <span>Workload shape</span>
          <select value={shape.id} onChange={(ev) => setShapeId(ev.target.value)}>
            {WORKLOAD_SHAPES.map((s) => <option key={s.id} value={s.id}>{s.label || s.id}</option>)}
          </select>
        </label>
        <label>
          <span>Requests per day</span>
          <input type="number" min="0" step="10000" value={dailyRequests}
            onChange={(ev) => setDailyRequests(Math.max(0, +ev.target.value || 0))} />
        </label>
        <label>
          <span>Capital available now</span>
          <input type="number" min="0" step="10000" value={capitalNow}
            onChange={(ev) => setCapitalNow(Math.max(0, +ev.target.value || 0))} />
          <small>Often zero, and that is the point.</small>
        </label>
        <label>
          <span>Budget per month</span>
          <input type="number" min="0" step="1000" value={monthlyBudget}
            onChange={(ev) => setMonthlyBudget(Math.max(0, +ev.target.value || 0))} />
        </label>
        <label>
          <span>Horizon (months)</span>
          <input type="number" min="1" max="240" step="6" value={horizonMonths}
            onChange={(ev) => setHorizonMonths(Math.min(240, Math.max(1, +ev.target.value || 1)))} />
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
          </section>

          <section className="panel">
            <h3>Every option, and whether you can reach it</h3>
            <table className="budget-table">
              <thead>
                <tr>
                  <th>Option</th><th>Up front</th><th>Per month</th>
                  <th>Over {horizonMonths} mo</th><th>Serves</th><th>Reachable?</th>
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
          </section>

          <section className="panel">
            <h3>Cumulative spend over {horizonMonths} months</h3>
            <p className="muted small">
              Owning is capex-heavy then cheap. Renting and pay-per-token are flat.
              Which is cheapest depends entirely on how long you hold the question open.
            </p>
            <svg className="bv-chart" viewBox="0 0 640 220" role="img"
                 aria-label={`Cumulative spend over ${horizonMonths} months for ${curve.map((c) => c.label).join(', ')}`}>
              {curve.map((c, i) => (
                <polyline key={c.id} fill="none" strokeWidth="2.5"
                  stroke={['#b9d194', '#f4a340', '#8fb8e8'][i % 3]}
                  points={c.points.map((p) => `${20 + (p.month / horizonMonths) * 600},${200 - (p.total / peak) * 180}`).join(' ')} />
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
              Every link carries the workload, the budget and the as-of date, so the
              person reading it can reproduce the number rather than take it.
            </p>
            <div className="bv-actions">
              <button onClick={() => copy(shareUrl, 'link')}>{copied === 'link' ? 'Copied' : 'Copy link'}</button>
              <button onClick={() => copy(asMarkdown(), 'md')}>{copied === 'md' ? 'Copied' : 'Copy as Markdown'}</button>
              <button onClick={() => copy(verdict, 'verdict')}>{copied === 'verdict' ? 'Copied' : 'Copy the verdict'}</button>
            </div>
          </section>

          <p className="muted small bv-caveat">
            Prices as of {feed?.asOf || 'unknown'}. Owned hardware is amortised to
            zero — no resale value is modelled, which overstates what owning costs.
            No cost of capital is modelled, which flatters it. Neither is measured,
            and they partly offset.
          </p>
        </>
      )}
    </div>
  )
}
