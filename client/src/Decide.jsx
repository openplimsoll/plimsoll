import React, { useEffect, useMemo, useRef, useState } from 'react'
import { GPUS, PRECISIONS, pricedGpus, pricedModels, servingPrecisionFor } from './hwdata.js'
import { modelEconomics, apiPricing, decomposeCost, fmtGB, WORKLOAD_SHAPES, BINDING_CONSTRAINT } from './hwcalc.js'
import { calculateEstimate } from './estimate.js'
import { frontierModels } from './pricing.js'
import Decomposition, { Levers } from './Decomposition.jsx'
import Thesis from './Thesis.jsx'
import { money, compact } from './calc.js'
import {
  Workspace, Config, Rail, Section, Field, Slider, Segmented,
  Verdict, LineItem, RailGroup, BottomLine, Note, Disclosure, ThroughputBadge
} from './ui/Workspace.jsx'
import Answer from './Answer.jsx'
import Findings from './Findings.jsx'
import Cliff from './Cliff.jsx'
import Parity from './Parity.jsx'
import HardwareDB from './HardwareDB.jsx'
import Sovereign from './Sovereign.jsx'
import Catalog from './Catalog.jsx'
import Sources from './Sources.jsx'
import { decodeEstimateSearch, encodeEstimateSearch } from './urlState.js'
import { buildShareLinks } from './shareLinks.js'
import { estimateSummary, estimateMarkdown } from './estimateExport.js'

// NOTE FOR ANYONE EDITING THIS FILE. It contains several sibling components
// (Top10Chart, CostDutyChart, PriceProvenance, FrontierCompare) plus module-level
// export helpers. Three separate times, a value has been moved from module
// scope into Decide()'s state while a sibling kept referencing the old name. Vite
// builds it clean and the page renders BLANK with a ReferenceError at runtime.
// If you change what Decide() owns, grep this whole file for the name and pass it
// as a prop — and load the page before pushing, because the build will not tell you.

function downloadEstimate(ctx) {
  const { model, e, mode, monthlyTokens, dutyPct, peakTokPerMin, feed, second, precision, precisionBasis, sovereign, url } = ctx
  const blob = new Blob([JSON.stringify({
    model: { id: model.id, label: model.label, params: model.params, licence: model.license },
    workload: { peakTokPerMin, dutyPct, monthlyTokens },
    // `boundBy` travels with `gpus` because this file leaves the page. A fleet
    // figure read out of a downloaded JSON has no rail beside it saying which
    // layer picked it, and the two regimes carry different risk.
    selfHost: {
      basis: mode, gpus: e.numGpus, monthlyUSD: e.selfHostMonthly, per1MUSD: e.selfHostPer1M, capexUSD: e.capex,
      boundBy: e.binding, boundByNote: BINDING_CONSTRAINT[e.binding].note,
      replicas: e.replicas, gpusPerReplica: e.gpusPerReplica
    },
    neocloud: { monthlyUSD: e.apiMonthly, effectivePer1MUSD: e.apiPer1M },
    breakEven: { dutyPct: e.breakEvenDuty > 1 ? null : e.breakEvenDuty * 100, tokensPerDay: Number.isFinite(e.breakEvenTokensPerDay) ? e.breakEvenTokensPerDay : null, paybackMonths: e.paybackMonths },
    secondSource: second || null,
    pricesAsOf: feed?.asOf || null,
    url: url || null,
    precision,
    precisionBasis,
    sovereignRequired: !!sovereign,
    caveat: 'Throughput is fitted to third-party vLLM serving benchmarks, not measured in-house. Prices are published list prices.'
  }, null, 2)], { type: 'application/json' })
  const a = document.createElement('a')
  a.href = URL.createObjectURL(blob)
  a.download = `plimsoll-${model.id}.json`
  a.click()
  URL.revokeObjectURL(a.href)
}

// WHICH TERM LEADS THE EXPLANATION, AND WHAT IT IS ALLOWED TO SAY.
//
// This used to assert "personnel and idle dominate; the rental is the small part"
// unconditionally. At the defaults personnel is ~2% and compute ~72%, so the page
// contradicted the number printed directly above it. It now reads the largest term
// out of the breakdown instead of claiming to know it in advance.
//
// The compute line then repeated the same mistake one level down: it went on to
// say the fleet was large "because the weights have to fit, not because your
// traffic demands it", which is true on a VRAM floor and false above it. On a
// 140-GPU throughput-bound fleet the page told the reader the opposite of what had
// sized it, three lines under a rail line saying so. The engine now reports which
// layer bound the fleet, so this reads it rather than guessing.
//
// Exported and pure so the claim can be tested without a browser: a sentence that
// is only correct in one regime is not catchable by a test that renders one page.
//
// There are three regimes, not two, and the third needs its own sentence. On a
// single card nothing binds: the weights and KV fit with room over, and the traffic
// would buy the same one card at any smaller volume. Saying "the weights have to
// fit" there invites the reader to look for a saving by shrinking the model, and
// there is none to find — one card is the floor under every configuration.
//
// The branch is hard to reach on this page, and that is worth stating rather than
// leaving for whoever wonders why the test below looks contrived. This sentence
// only appears when compute is the LARGEST term in the bill, and a one-card fleet
// is cheap enough that the default $3,000/mo of staffing outweighs it. It needs a
// one-GPU model and personnelMonthly driven to 0 together — a real configuration
// (someone already paying an ops team out of another budget) but not a common one.
export function gapLeadFor(e) {
  const b = e.breakdown || {}
  const total = e.selfHostMonthly || 0
  const share = (v) => (total > 0 ? (v || 0) / total : 0)
  const terms = [
    { k: 'compute', pct: share(b.compute), title: 'The hardware is the cost here.',
      body: `Renting or amortising ${e.numGpus} GPUs is ${(share(b.compute) * 100).toFixed(0)}% of the self-host bill — more than people, power and space combined. ` + (
        e.binding === 'throughput'
          ? `The fleet is large because your traffic needs ${e.replicas} replicas of it, so this figure rests on the fitted throughput model.`
          : e.binding === 'demand'
            ? `This is one card — the smallest fleet that serves anything — so neither fit nor traffic is holding it up, and a smaller workload would buy exactly the same hardware.`
            : `The fleet is this size because the weights and their KV cache have to fit, not because your traffic demands it.`) },
    { k: 'personnel', pct: share(b.personnel), title: 'People, not silicon, are the cost here.',
      body: `Staffing is ${(share(b.personnel) * 100).toFixed(0)}% of the self-host bill. An inference engineer costs more per year than the hardware underneath them, and that line does not shrink when your traffic does.` },
    { k: 'overhead', pct: share(b.overhead), title: 'Overhead dominates this configuration.',
      body: `Everything that is not compute, power or space is ${(share(b.overhead) * 100).toFixed(0)}% of the bill.` }
  ]
  return terms.sort((x, y) => y.pct - x.pct)[0]
}

// Peak-to-average ratio presets. Peakiness and duty cycle are the same knob from
// two ends (duty = 1/peakiness), so stating traffic shape in plain terms gives us
// the duty cycle for free — see deriveWorkload().
const SHAPES = [
  { id: 1,   label: 'Flat — batch/offline', hint: 'runs 24×7 at a steady rate' },
  { id: 2.5, label: 'Business hours',       hint: 'weekday working-hours peak' },
  { id: 4,   label: 'Consumer-spiky',       hint: 'sharp evening/launch peaks' }
]

export default function Decide({ onNavigate, feed, gpuFeed, history, orInfo }) {
  const [initialUrl] = useState(() =>
    typeof window !== 'undefined' ? decodeEstimateSearch(window.location.search) : decodeEstimateSearch('')
  )
  const [modelId, setModelId] = useState(initialUrl.modelId)
  const [sovereign, setSovereign] = useState(initialUrl.sovereign)
  // Budget constraints. Shareable like every other input, so a estimate sent to a
  // finance lead carries the constraints it was computed under.
  const [capitalNow, setCapitalNow] = useState(initialUrl.capitalNow)
  const [monthlyBudget, setMonthlyBudget] = useState(initialUrl.monthlyBudget)
  const [horizonMonths, setHorizonMonths] = useState(initialUrl.horizonMonths)
  // In-page navigation for the CTAs. These used to call onNavigate() with view
  // names the router does not have ('hardware', 'sources', 'sovereign'), which
  // unmounted the page. The destinations are disclosures further down this same
  // page, so the correct action is to open one and scroll, not to route.
  const [revealed, setRevealed] = useState({})
  const reveal = (key) => setRevealed((r) => ({ ...r, [key]: (r[key] || 0) + 1 }))
  // Workload can be stated the way people actually know it (requests + prompt
  // sizes) or, for those who think in fleet terms, directly as peak and duty.
  // Workload SHAPE. v6 added six shapes and the finding that shape moves the answer
  // further than model choice, and then the product went on running one hardcoded
  // profile — prefix reuse pinned at zero while the API side had a live cache slider,
  // and 1,024 tokens of context on a catalogue advertising 128K. That is the same
  // one-sided ledger the paper criticises, so the shape now drives the headline.
  const [shapeId, setShapeId] = useState(initialUrl.shapeId)
  const shape = WORKLOAD_SHAPES.find((w) => w.id === shapeId) || WORKLOAD_SHAPES[0]
  const [inputMode, setInputMode] = useState(initialUrl.inputMode)
  const [dailyRequests, setDailyRequests] = useState(initialUrl.dailyRequests)
  const [avgIn, setAvgIn] = useState(initialUrl.avgIn)
  const [avgOut, setAvgOut] = useState(initialUrl.avgOut)
  const [peakiness, setPeakiness] = useState(initialUrl.peakiness)
  const [rawPeak, setRawPeak] = useState(initialUrl.rawPeak)
  const [rawDuty, setRawDuty] = useState(initialUrl.rawDuty)
  // API-side levers every real team pulls, and no other calculator models.
  const [cacheHitPct, setCacheHit] = useState(initialUrl.cacheHitPct)
  const [batchPct, setBatch] = useState(initialUrl.batchPct)
  const [copiedKind, setCopiedKind] = useState(null)

  const copyEstimate = (ctx, kind = 'summary') => {
    const text = kind === 'markdown' ? estimateMarkdown(ctx) : estimateSummary(ctx)
    navigator.clipboard?.writeText(text).then(
      () => {
        setCopiedKind(kind)
        setTimeout(() => setCopiedKind((prev) => (prev === kind ? null : prev)), 1600)
      },
      () => {}
    )
  }

  const models = useMemo(() => pricedModels(feed), [feed])
  // Second-source detail for the selected model, from the weekly OpenRouter
  // snapshot. The ratio is computed here so the snapshot endpoint stays
  // independent of the live price feed.
  const second = useMemo(() => {
    const b = orInfo?.byModel?.[modelId]
    const mine = models.find((x) => x.id === modelId)?.price?.in
    if (!b?.medianIn || !mine) return null
    const ratio = Math.round((mine / b.medianIn) * 100) / 100
    // `b` came out of this snapshot, so the snapshot's date is this block's date.
    // Without it the badge below sat under the page's LiteLLM price stamp and
    // inherited a date belonging to the other feed.
    return { ...b, openrouterMedianIn: b.medianIn, ratio, agrees: ratio <= 1.5 && ratio >= 1 / 1.5, asOf: orInfo?.fetchedAt || null, stale: !!orInfo?.stale }
  }, [orInfo, modelId, models])
  // H100 stays the reference card here; live rental price when the feed reached us.
  const GPU = useMemo(() => pricedGpus(gpuFeed).find((g) => g.id === 'h100'), [gpuFeed])
  const top10 = models.slice(0, 10)
  const model = models.find((m) => m.id === modelId) || models[0]

  // Serving precision. This was a module constant pinned to fp16, which meant every
  // headline number scored models at a precision most of them were never released
  // in — and models engineered to fit one card were charged for twenty. It now
  // follows the model unless the user overrides it.
  const native = servingPrecisionFor(model, orInfo?.servingPrecision?.[model.id])
  const [precisionOverride, setPrecisionOverride] = useState(initialUrl.precisionOverride)
  const PRECISION = precisionOverride || native.id
  const prevModelIdRef = useRef(modelId)
  useEffect(() => {
    if (prevModelIdRef.current !== modelId) {
      prevModelIdRef.current = modelId
      setPrecisionOverride(null)
    }
  }, [modelId])

  const estimateUrlState = useMemo(() => ({
    modelId, shapeId, inputMode, dailyRequests, avgIn, avgOut,
    peakiness, rawPeak, rawDuty, cacheHitPct, batchPct, sovereign, precisionOverride,
    capitalNow, monthlyBudget, horizonMonths
  }), [
    modelId, shapeId, inputMode, dailyRequests, avgIn, avgOut,
    peakiness, rawPeak, rawDuty, cacheHitPct, batchPct, sovereign, precisionOverride,
    capitalNow, monthlyBudget, horizonMonths
  ])
  const didMountUrlSyncRef = useRef(false)
  useEffect(() => {
    if (typeof window === 'undefined') return
    if (!didMountUrlSyncRef.current) {
      didMountUrlSyncRef.current = true
      return
    }
    const qs = encodeEstimateSearch(estimateUrlState)
    const next = window.location.pathname + qs + window.location.hash
    const cur = window.location.pathname + window.location.search + window.location.hash
    if (next !== cur) {
      window.history.replaceState(null, '', next)
    }
  }, [estimateUrlState])

  const calculation = useMemo(() => calculateEstimate({
    model, gpu: GPU, precision: PRECISION, shape, inputMode, dailyRequests,
    avgIn, avgOut, peakiness, rawPeak, rawDuty, cacheHitPct, batchPct, sovereign
  }), [
    model, GPU, PRECISION, shape, inputMode, dailyRequests, avgIn, avgOut,
    peakiness, rawPeak, rawDuty, cacheHitPct, batchPct, sovereign
  ])
  const {
    derived, peakTokPerMin, dutyPct, outputShare, concurrency, baseOpts,
    mode, e, ratio, economicWinner, monthlyTokens, own, rent
  } = calculation

  const decomp = useMemo(() => decomposeCost(e), [e])

  const gapLead = useMemo(() => gapLeadFor(e), [e])

  // The multiple is quoted against the neocloud bill, and modelEconomics returns
  // Infinity for it whenever that bill is zero — which is not bad input, because
  // "what does idle cost?" is a question this page is meant to answer. It is only
  // a bug when the sentence formats it: toFixed() on Infinity is the literal
  // string, and the most-read line on the site read "about Infinity× the
  // neocloud bill". A multiple that does not exist is a state to describe.
  const hasRatio = isFinite(ratio)
  const noTokensLine = `this workload serves no billable tokens, so the neocloud bill is ${money(e.apiMonthly)} and there is no multiple to quote`

  let verdict, cls, reason
  if (sovereign) {
    verdict = 'Self-host — it’s required'
    cls = 'v-sov'
    reason = hasRatio
      ? `Your data can’t leave your infrastructure, so a neocloud API is off the table. Expect to pay roughly ${ratio.toFixed(0)}× what the same model costs on a neocloud — that gap is the price of control.`
      : `Your data can’t leave your infrastructure, so a neocloud API is off the table. At ${compact(peakTokPerMin)}/min peak and ${dutyPct}% duty, ${noTokensLine} — but the fleet is still ${money(e.selfHostMonthly)}/mo, paid whether or not it serves anything.`
  } else if (economicWinner === 'api') {
    verdict = 'Use a neocloud API'
    cls = 'v-api'
    reason = hasRatio
      ? `At ${compact(peakTokPerMin)}/min peak and ${dutyPct}% duty, self-host (${mode === 'own' ? 'owned' : 'rented'} — the cheaper basis) would still cost about ${ratio.toFixed(1)}× the neocloud bill. Self-host is a fixed cost sized for peak; you’re idle ${100 - dutyPct}% of the time, so pay-per-token wins.`
      : `At ${compact(peakTokPerMin)}/min peak and ${dutyPct}% duty, ${noTokensLine}. Self-host is a fixed cost sized for peak — ${money(e.selfHostMonthly)}/mo buys the fleet whether or not it serves anything — so pay-per-token wins by default.`
  } else {
    verdict = `Self-host it — ${mode === 'own' ? 'own' : 'rent'} the GPUs`
    cls = 'v-self'
    reason = `Your sustained load is high enough that self-host’s fixed cost (${mode === 'own' ? 'owned' : 'rented'} is cheaper here) beats pay-per-token — the neocloud bill would be about ${(1 / ratio).toFixed(1)}× your self-host cost. Break-even sits around ${(e.breakEvenDuty * 100).toFixed(0)}% duty.`
  }

  const workloadSummary = inputMode === 'requests'
    ? `${compact(dailyRequests)} req/day`
    : `${compact(peakTokPerMin)} tok/min peak at ${dutyPct.toFixed(0)}% duty`

  const estimateUrl = `${window.location.origin}${window.location.pathname}${encodeEstimateSearch(estimateUrlState)}`
  const shareLinks = buildShareLinks({
    estimateUrl,
    model: model.label,
    verdict: sovereign ? 'Self-host required by data residency' : economicWinner === 'self' ? 'Self-host wins' : 'Neocloud wins',
    selfHostMonthly: money(e.selfHostMonthly),
    apiMonthly: money(e.apiMonthly),
    apiLabel: sovereign ? 'neocloud estimate (excluded)' : 'neocloud',
    workload: workloadSummary,
    asOf: feed?.asOf || 'unknown'
  })

  return (
    <>
      <Thesis model={model} d={decomp} />

      {/* inputMode and peakTokPerMin are what let the headline sentence describe the
          mode it is actually in. Omit them and Answer's peak branch is unreachable
          from the running app — inputMode arrives undefined, the requests phrasing
          is taken, and a peak-mode page states a workload it is not costing. Both
          come out of `calculation` above, the same values the verdict line is
          computed from, so the sentence and the verdict cannot disagree. */}
      <Answer
        model={model} models={models} e={e} mode={mode}
        economicWinner={economicWinner} sovereign={sovereign}
        dailyRequests={dailyRequests} setDailyRequests={setDailyRequests}
        avgIn={avgIn} setAvgIn={setAvgIn} avgOut={avgOut} setAvgOut={setAvgOut}
        peakiness={peakiness} setPeakiness={setPeakiness}
        modelId={modelId} setModelId={setModelId}
        inputMode={inputMode} peakTokPerMin={peakTokPerMin}
        dutyPct={dutyPct} monthlyTokens={monthlyTokens}
      />

      <Findings history={history} model={model} onNavigate={onNavigate} precision={PRECISION} />

      <Workspace>
      <Config>
        <Section
          title="Workload shape"
          note="Shape moves the answer further than model choice does — it sets the prefill-to-decode ratio, how much prefix is reusable, and how much context is resident per request."
        >
          <Segmented
            label="This looks most like"
            value={shapeId}
            onChange={(id) => {
              const w = WORKLOAD_SHAPES.find((x) => x.id === id)
              setShapeId(id)
              if (w) { setAvgIn(w.avgIn); setAvgOut(w.avgOut); setPeakiness(w.peakiness) }
            }}
            options={WORKLOAD_SHAPES.map((w) => ({ id: w.id, label: w.label }))}
          />
          <p className="src ws-full">{shape.note}</p>
          <p className="src ws-full">
            Resident context <b>{shape.ctxTokens.toLocaleString()}</b> tokens ·
            prefix reuse <b>{Math.round(shape.prefixReuse * 100)}%</b> ·
            derived concurrency <b>{concurrency}</b> requests in flight at peak.
            These drive KV cache, and therefore how many GPUs a replica needs.
          </p>
        </Section>

        <Section
          title="Serving precision"
          note="How the weights are held in memory. This is the lever that moves a model across the VRAM boundary — and the VRAM boundary decides your whole cost structure."
        >
          <Segmented
            label="Serve at"
            value={PRECISION}
            onChange={setPrecisionOverride}
            options={PRECISIONS.map((p) => ({ id: p.id, label: p.label }))}
          />
          <p className="src ws-full">
            <b>{model.label}</b> defaults to <b>{PRECISIONS.find((p) => p.id === native.id)?.label}</b>
            {native.basis === 'published'
              ? ' — the precision its weights were released in.'
              : ' — inferred from its release generation, not read off a model card. Treat this one as an estimate and override it if you know better.'}
            {precisionOverride && precisionOverride !== native.id &&
              <> You are overriding it, so this is no longer a like-for-like comparison against an API median.</>}
          </p>
          <p className="src ws-full">
            {PRECISIONS.find((p) => p.id === PRECISION)?.note}
          </p>
        </Section>

        <Section
          title="Workload"
          note="State it however you know it. Requests and token sizes convert exactly to peak and duty cycle — they are the same thing viewed from two ends."
        >
          <Segmented
            label="Describe traffic by"
            value={inputMode}
            onChange={setInputMode}
            options={[{ id: 'requests', label: 'Requests & tokens' }, { id: 'peak', label: 'Peak & duty cycle' }]}
          />

          {inputMode === 'requests' ? (
            <>
              <Field label="Requests per day">
                <input type="number" step="10000" min="0" value={dailyRequests}
                  onChange={(ev) => setDailyRequests(Math.max(0, +ev.target.value || 0))} />
              </Field>
              <Field label="Avg input tokens" unit="/ req" hint="Prompt plus retrieved context">
                <input type="number" step="100" min="0" value={avgIn}
                  onChange={(ev) => setAvgIn(Math.max(0, +ev.target.value || 0))} />
              </Field>
              <Field label="Avg output tokens" unit="/ req" hint="The reply">
                <input type="number" step="50" min="0" value={avgOut}
                  onChange={(ev) => setAvgOut(Math.max(0, +ev.target.value || 0))} />
              </Field>
              <Field label="Traffic shape" hint={SHAPES.find((s) => s.id === peakiness)?.hint}>
                <select value={peakiness} onChange={(ev) => setPeakiness(+ev.target.value)}>
                  {SHAPES.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
                </select>
              </Field>
              <div className="ws-derived">
                <b>{compact(derived.dailyTokens)}</b> tokens/day ({Math.round(outputShare * 100)}% output)
                {' · '}peak <b>{compact(peakTokPerMin)}</b> tok/min{' · '}duty <b>{dutyPct.toFixed(0)}%</b>
                <em>
                  A peak-to-average ratio of {peakiness}× means you sit at peak {dutyPct.toFixed(0)}% of
                  the time. That idle time is what self-host pays for and the API does not.
                </em>
              </div>
            </>
          ) : (
            <>
              <Field label="Peak demand" unit="tok/min" hint="Sizes the self-host fleet">
                <input type="number" step="10000" value={rawPeak}
                  onChange={(ev) => setRawPeak(+ev.target.value || 0)} />
              </Field>
              <Slider label="Duty cycle" value={rawDuty} min={1} max={100}
                onChange={setRawDuty} format={(v) => v + '%'}
                hint="How much of the time you actually need peak" />
            </>
          )}
        </Section>

        <Section
          title="What it actually costs to run this yourself"
          note="Open weights are free. This is the part that isn't — your cost built up from bare metal, one term at a time."
        >
          <div className="ws-full">
            <Decomposition d={decomp} model={model} mode={mode} />
          </div>
        </Section>

        <Section
          title="Model"
          note="Pick the open model you would run. The bars compare self-host (cheaper of rent or own) against the neocloud price at your workload."
          actions={
            <select className="ws-inline-select" value={modelId} onChange={(ev) => setModelId(ev.target.value)}>
              {models.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          }
        >
          <div className="ws-full">
            <Top10Chart models={top10} baseOpts={baseOpts} selectedId={modelId} servingPrecision={orInfo?.servingPrecision}
              onSelect={setModelId} dutyPct={dutyPct} gpu={GPU} />
          </div>
          {!model.commercial && (
            <div className="licwarn ws-full">
              ⚠ <b>{model.label}</b> ships under a <b>non-commercial licence ({model.license})</b> — you would
              need a paid licence to self-host it in a product. Fine for research or internal evaluation, but a
              neocloud that has licensed it may be your only compliant option.
            </div>
          )}
        </Section>

        <Section
          title="API-side discounts"
          note="Two levers every real team pulls, and no other calculator models. Both reduce the API bill only — self-host cost is fixed."
        >
          <Slider label="Prompt cache hit rate" value={cacheHitPct} min={0} max={95}
            onChange={setCacheHit} format={(v) => v + '%'}
            hint="Share of input tokens served from cache" />
          <Slider label="Batch API share" value={batchPct} min={0} max={100}
            onChange={setBatch} format={(v) => v + '%'}
            hint="Latency-tolerant traffic at the standard 50% discount" />
          <div className="ws-field wide">
            <label className="ws-check">
              <input type="checkbox" checked={sovereign} onChange={(ev) => setSovereign(ev.target.checked)} />
              My data must stay in-house (sovereignty / compliance)
            </label>
            <span className="ws-hint">Removes the API option by policy and adds HA redundancy. Without it the fleet carries no spare — and at roughly one failure per 50,000 GPU-hours, an 8-GPU node-year passes that mark.</span>
            {sovereign && (
              <div className="sov-intercept">
                <b>You just chose the {isFinite(e.ratio) ? `${e.ratio.toFixed(0)}×` : 'most expensive'} rung. Was it the one you needed?</b>
                <p>
                  Self-hosting is the only <b>physical</b> guarantee — the data cannot leave
                  because there is nowhere for it to go. Every cheaper option is a{' '}
                  <b>contractual</b> one, and contracts now cover more than most teams assume:
                  <b> Zero Data Retention</b> is widely available at no premium, and it says
                  your prompts are never stored, logged or trained on.
                </p>
                <p className="sov-intercept-q">
                  If your requirement is “not trained on” or “stays in our region”, a cheaper
                  rung already satisfies it. If a regulator demands physical custody, or your
                  own contracts forbid the data leaving at all, this premium is the right call —
                  but it should be a decision, not a default.
                </p>
                <button className="link" onClick={() => reveal('sovereign')}>
                  See all five rungs, priced →
                </button>
              </div>
            )}
          </div>
        </Section>

        <Section title="Price provenance" note="Where this model's price came from, and whether a second independent feed agrees.">
          <div className="ws-full">
            <PriceProvenance model={model} e={e} precision={PRECISION} cacheHitPct={cacheHitPct}
              batchPct={batchPct} outputShare={outputShare} second={second} />
          </div>
        </Section>

        <Section title="Break-even by duty cycle" note={`Self-host is a flat line (fixed, ${mode === 'own' ? 'owned' : 'rented'}). The neocloud bill rises with your duty cycle. Where they cross is your break-even; the dashed line is where you are now.`}>
          <div className="ws-full">
            <CostDutyChart e={e} peakTokPerMin={peakTokPerMin} dutyPct={dutyPct} mode={mode} />
          </div>
        </Section>

        <Section title="Versus a frontier API" note={`Same ${compact(monthlyTokens)} tokens/month priced on the closed frontier models. Self-hosting an open model is really being weighed against this, not against the same model on a neocloud.`}>
          <div className="ws-full">
            <FrontierCompare feed={feed} e={e} outputShare={outputShare}
              cacheHitPct={cacheHitPct} batchPct={batchPct}
              selfHostMonthly={e.selfHostMonthly} mode={mode} embedded />
          </div>
        </Section>


        <Section title="What moves this — and which way">
          <div className="ws-full">
            <Levers history={history} />
          </div>
        </Section>

        <Section title="Why this answer" note="The mechanism behind every block of this cost is on The chain. These are the two facts specific to your workload.">
          <ul className="src ws-full">
            <li><b>Peak sizes the hardware, duty sizes the bill.</b> You provision {e.numGpus} GPUs for your peak but only use them {dutyPct.toFixed(0)}% of the time. Idle capacity is usually the largest single term in the gap.</li>
            <li>
              <b>This fleet is {BINDING_CONSTRAINT[e.binding].label}.</b>{' '}
              {e.binding === 'throughput'
                ? <>Peak demand needs {e.replicas} replicas of {e.gpusPerReplica} GPU{e.gpusPerReplica > 1 ? 's' : ''}, so the fitted throughput model — the least-evidenced input here — is what sets the bill, and it moves it in both directions.</>
                : <>One replica of {e.gpusPerReplica} GPU{e.gpusPerReplica > 1 ? 's' : ''} already covers your peak, so the fleet sits on a floor set by {e.binding === 'vram' ? 'what the weights and KV cache have to fit into' : 'needing at least one card'}. A better-than-modelled throughput cannot make it smaller — which means the weakest input in this tool can only be wrong against you here, not for you.</>}
            </li>
            <li><b>{gapLead.title}</b> {gapLead.body}</li>
            {!model.commercial && <li><b>Licence matters.</b> {model.label} is non-commercial — legality, not cost, may decide this.</li>}
          </ul>
          <div className="cta ws-full">
            <button className="link" onClick={() => onNavigate('chain')}>Why serving costs what it does →</button>
            <button className="link" onClick={() => reveal('hardware')}>Tune the full TCO →</button>
            <button className="link" onClick={() => reveal('sources')}>Where these numbers come from →</button>
          </div>
        </Section>
      </Config>

      <Rail>
        <div className="rail-scroll">
          <Verdict
            tone={sovereign ? 'warn' : economicWinner === 'self' ? 'self' : 'api'}
            label={model.label}
            headline={verdict}
          >
            {reason}
          </Verdict>

          {sovereign && (
            <RailGroup title="Walled-garden premium">
              <LineItem
                label="What you're paying"
                sub="for a physical guarantee, not a contractual one"
                value={isFinite(e.ratio) ? e.ratio.toFixed(0) + '×' : '—'}
                strong tone="warn"
              />
              <LineItem label="Zero Data Retention" sub="contractual, widely available" value="no premium" />
              <LineItem label="In-region provider" sub="satisfies data residency" value="provider spread" />
            </RailGroup>
          )}

          <RailGroup title="Monthly cost">
            <LineItem
              label={`Self-host (${mode === 'own' ? 'owned' : 'rented'})`}
              sub={<>{e.numGpus}× H100, {BINDING_CONSTRAINT[e.binding].short} · fixed 24×7 <ThroughputBadge /></>}
              value={money(e.selfHostMonthly)}
              strong={economicWinner === 'self'}
              tone={economicWinner === 'self' ? 'good' : null}
            />
            {/* The fleet figure above is a product of two layers, and which one
                moved it decides how much the weakest input in this tool matters
                here. A reader seeing "2× H100" should not have to work that out. */}
            <LineItem
              label="What chose the fleet"
              sub={BINDING_CONSTRAINT[e.binding].note}
              value={BINDING_CONSTRAINT[e.binding].label}
              tone={e.binding === 'throughput' ? 'warn' : null}
            />
            <LineItem
              label="Neocloud API"
              sub={`${compact(monthlyTokens)} tok/mo · pay per token`}
              value={money(e.apiMonthly)}
              strong={economicWinner === 'api'}
              tone={economicWinner === 'api' ? 'good' : null}
            />
          </RailGroup>

          <RailGroup title="Unit economics">
            <LineItem label={<>Self-host $/1M <ThroughputBadge /></>} value={'$' + (e.selfHostPer1M < 1000 ? e.selfHostPer1M.toFixed(2) : compact(e.selfHostPer1M))} />
            <LineItem label="Neocloud $/1M" sub="effective, after discounts" value={'$' + e.apiPer1M.toFixed(3)} />
            <LineItem label="Model VRAM" sub={`${PRECISION} · ${e.numGpus}× 80GB`} value={fmtGB(e.vram)} />
          </RailGroup>

          <RailGroup title="Break-even">
            <LineItem label="Duty cycle" value={e.breakEvenDuty > 1 ? 'never' : (e.breakEvenDuty * 100).toFixed(0) + '%'} />
            <LineItem label="Sustained volume"
              value={Number.isFinite(e.breakEvenTokensPerDay) ? compact(e.breakEvenTokensPerDay) + '/day'
                : e.breakEvenExceedsCapacity ? 'beyond this fleet' : '—'} />
            <LineItem label="Hardware payback"
              value={mode === 'own' ? (e.paybackMonths ? e.paybackMonths.toFixed(0) + ' mo' : 'never') : 'n/a (rented)'} />
          </RailGroup>

          {second?.agrees === false && (
            <Note tone="warn">
              <b>Two price feeds disagree by {second.ratio}× on this model.</b> Treat its cost as
              uncertain and check the provider you would actually use.
            </Note>
          )}
          {second?.quantization?.mixed && (
            <Note>
              Served at {second.quantization.distinctPrecisions} different precisions. You picked{' '}
              {PRECISION} for self-hosting, so a cheap API listing may be a heavily quantized one.
            </Note>
          )}
          {!model.commercial && (
            <Note tone="warn">
              <b>{model.license} is non-commercial.</b> A paid licence is required to self-host this in a product.
            </Note>
          )}
        </div>

        <BottomLine
          label={sovereign ? 'Self-host — required' : economicWinner === 'self' ? 'Self-host' : 'Neocloud API'}
          value={money(sovereign ? e.selfHostMonthly : Math.min(e.selfHostMonthly, e.apiMonthly)) + '/mo'}
          sub={`${money(sovereign ? e.selfHostPer1M : Math.min(e.selfHostPer1M, e.apiPer1M))}/1M · prices as of ${feed?.asOf || '—'}`}
          actions={
            <>
              <button onClick={() => copyEstimate({ model, e, mode, monthlyTokens, dutyPct, peakTokPerMin, feed, precision: PRECISION, precisionBasis: native.label, sovereign, url: estimateUrl, workload: workloadSummary }, 'summary')}>
                {copiedKind === 'summary' ? 'Copied' : 'Copy summary'}
              </button>
              <button onClick={() => copyEstimate({ model, e, mode, monthlyTokens, dutyPct, peakTokPerMin, feed, precision: PRECISION, precisionBasis: native.label, sovereign, url: estimateUrl, workload: workloadSummary }, 'markdown')}>
                {copiedKind === 'markdown' ? 'Copied' : 'Copy as Markdown'}
              </button>
              <button onClick={() => downloadEstimate({ model, e, mode, monthlyTokens, dutyPct, peakTokPerMin, feed, second, precision: PRECISION, precisionBasis: native.label, sovereign, url: estimateUrl })}>
                Download JSON
              </button>
              <a href={shareLinks.x} target="_blank" rel="noopener noreferrer" aria-label="Share estimate on X (opens in a new tab)">
                X
              </a>
              <a href={shareLinks.linkedin} target="_blank" rel="noopener noreferrer" aria-label="Share estimate on LinkedIn (opens in a new tab)">
                LinkedIn
              </a>
              <a href={shareLinks.reddit} target="_blank" rel="noopener noreferrer" aria-label="Share estimate on Reddit (opens in a new tab)">
                Reddit
              </a>
              <a href={shareLinks.hackerNews} target="_blank" rel="noopener noreferrer" aria-label="Share estimate on Hacker News (opens in a new tab)">
                Hacker News
              </a>
            </>
          }
        />
      </Rail>
      </Workspace>

<div className="print-footer">
  <span>
    Estimate URL: <a href={estimateUrl}>{estimateUrl}</a>
  </span>
  <span>Prices as of {feed?.asOf || 'unknown'}</span>
</div>

{/* Everything that used to be its own tab, folded in as depth. A visitor
    who wants the answer never sees these; a practitioner opens the one
    they need without leaving the page. */}
<div className="folded">
        <Disclosure
          id="advanced-assumptions"
          openSignal={revealed.hardware || 0}
          title="Advanced assumptions"
          note="GPU, precision, amortisation, power, colo, staffing — every constant behind the self-host side, editable."
          badge="was Hardware & TCO"
        >
          <HardwareDB feed={feed} gpuFeed={gpuFeed} embedded servingPrecision={orInfo?.servingPrecision} />
        </Disclosure>

        <Disclosure
          id="data-residency"
          openSignal={revealed.sovereign || 0}
          title="If your data cannot leave"
          note="The priced ladder from standard API through Zero Data Retention to your own hardware — and which rung your requirement actually needs."
          badge="was Sovereign"
        >
          <Sovereign feed={feed} gpuFeed={gpuFeed} history={history} orInfo={orInfo} embedded />
        </Disclosure>

        <Disclosure
          id="cliff"
          openSignal={revealed.cliff || 0}
          title="Where your next GPU comes from"
          note="Fleet size is a ceiling function, so cost is piecewise constant — context is free until it is a cliff. This finds the edge and measures how sensitive you are to each input."
          badge="new"
        >
          <Cliff model={model} gpu={GPU} precision={PRECISION} baseOpts={baseOpts} />
        </Disclosure>

        <Disclosure
          id="parity"
          openSignal={revealed.parity || 0}
          title="If you host it yourself, measure what they measure"
          note="What a neocloud publishes about its own serving — and the two things no provider self-reports, measured for the market by a gateway under conditions the buyer never sees."
          badge="new"
        >
          <Parity orInfo={orInfo} />
        </Disclosure>

        <Disclosure
          id="catalogue"
          openSignal={revealed.catalog || 0}
          title="Every model in the catalogue"
          note="Open-weight models with live pricing, the provider spread behind each one, licence and context."
          badge="was Models"
        >
          <Catalog feed={feed} embedded />
        </Disclosure>

        <Disclosure
          id="provenance"
          openSignal={revealed.sources || 0}
          title="Where every number comes from"
          note="Each data layer with its source, refresh cadence, confidence grade and limitations — plus what we don't have."
          badge="was Sources"
        >
          <Sources feed={feed} gpuFeed={gpuFeed} history={history} orInfo={orInfo} />
        </Disclosure>
      </div>
    </>
  )
}


// Interactive top-10 comparison: log-scaled $/1M bars (cheaper self-host vs neocloud).
function Top10Chart({ models, baseOpts, selectedId, onSelect, dutyPct, gpu, servingPrecision }) {
  const rows = models.map((m) => {
    // Each model at the precision it actually ships in — the comparison is between
    // models as released, not between models forced to a common reference format.
    const prec = servingPrecisionFor(m, servingPrecision?.[m.id]).id
    const eR = modelEconomics(m, gpu, prec, { ...baseOpts, mode: 'rent' })
    const eO = modelEconomics(m, gpu, prec, { ...baseOpts, mode: 'own' })
    const e = eO.selfHostMonthly < eR.selfHostMonthly ? eO : eR
    return { m, e, basis: e === eO ? 'own' : 'rent' }
  })
  const vals = rows.flatMap(({ e }) => [e.selfHostPer1M, e.apiPer1M]).filter((v) => isFinite(v) && v > 0)
  const lg = (v) => Math.log10(Math.max(v, 0.01))
  const lo = lg(Math.min(...vals)), hi = lg(Math.max(...vals))
  const w = (v) => (hi > lo ? Math.max(3, ((lg(v) - lo) / (hi - lo)) * 100) : 50) + '%'

  return (
    <div className="top10">
      {rows.map(({ m, e, basis }, i) => (
        <button key={m.id} className={'t10row' + (m.id === selectedId ? ' sel' : '')} onClick={() => onSelect(m.id)} title="Click to load in the 3D view">
          <div className="t10label"><span className="t10rank">{i + 1}</span>{m.label}</div>
          <div className="t10bars">
            <div className="cbar"><div className="fill self" style={{ width: w(e.selfHostPer1M) }} /><span className="cval">${e.selfHostPer1M < 1000 ? e.selfHostPer1M.toFixed(2) : compact(e.selfHostPer1M)} ({basis}) <ThroughputBadge /></span></div>
            <div className="cbar"><div className="fill api" style={{ width: w(e.apiPer1M) }} /><span className="cval">${e.apiPer1M.toFixed(2)}{m.livePrice ? ' •' : ''}</span></div>
          </div>
          <div className={'t10win ' + (e.winsSelfHost ? 'w-self' : 'w-api')}>{e.winsSelfHost ? 'self-host' : 'neocloud'}</div>
        </button>
      ))}
      <div className="legend">
        $/1M tokens (log scale) · <span className="dot self" /> self-host (cheaper of rent/own, {dutyPct}% duty)
        <span className="dot api" /> neocloud · <b>•</b> = live price
      </div>
    </div>
  )
}

// Monthly cost vs duty cycle: self-host flat (fixed), neocloud linear (variable).
function CostDutyChart({ e, peakTokPerMin, dutyPct, mode }) {
  const W = 640, H = 250, padL = 58, padR = 18, padT = 16, padB = 34
  const neoAt = (d) => (peakTokPerMin * (d / 100) * 43200 / 1e6) * e.apiPer1M
  const self = e.selfHostMonthly
  const neoMax = neoAt(100)
  const yMax = (Math.max(self, neoMax) || 1) * 1.12
  const x = (d) => padL + (d / 100) * (W - padL - padR)
  const y = (v) => padT + (1 - v / yMax) * (H - padT - padB)
  const be = e.breakEvenDuty
  const beX = be <= 1 ? x(be * 100) : null
  const curNeo = neoAt(dutyPct)
  const yTicks = [0, 0.25, 0.5, 0.75, 1].map((f) => f * yMax)

  return (
    <div className="chartwrap">
      <svg viewBox={`0 0 ${W} ${H}`} className="linechart" role="img" aria-label="Self-host vs neocloud cost by duty cycle">
        {yTicks.map((t, i) => (
          <g key={i}>
            <line x1={padL} y1={y(t)} x2={W - padR} y2={y(t)} stroke="#e2e2e7" strokeWidth="1" />
            <text x={padL - 6} y={y(t) + 3} textAnchor="end" className="axl">{money(t)}</text>
          </g>
        ))}
        {[0, 25, 50, 75, 100].map((d) => (
          <text key={d} x={x(d)} y={H - 12} textAnchor="middle" className="axl">{d}%</text>
        ))}
        <text x={(padL + W - padR) / 2} y={H - 1} textAnchor="middle" className="axl">duty cycle (share of time busy)</text>
        <path d={`M${x(0)},${y(0)} L${x(100)},${y(neoMax)} L${x(100)},${y(0)} Z`} fill="rgba(0,113,227,0.10)" />
        <path d={`M${x(0)},${y(0)} L${x(100)},${y(neoMax)}`} fill="none" stroke="#0071e3" strokeWidth="2.5" />
        <path d={`M${x(0)},${y(self)} L${x(100)},${y(self)}`} fill="none" stroke="#34c759" strokeWidth="2.5" />
        {beX != null && (
          <g>
            <circle cx={beX} cy={y(self)} r="5" fill="#ff9f0a" />
            <text x={beX} y={y(self) - 10} textAnchor="middle" className="lbl" fill="#ff9f0a">break-even {(be * 100).toFixed(0)}%</text>
          </g>
        )}
        <line x1={x(dutyPct)} y1={padT} x2={x(dutyPct)} y2={H - padB} stroke="#86868b" strokeWidth="1" strokeDasharray="4 3" />
        <circle cx={x(dutyPct)} cy={y(self)} r="3.5" fill="#34c759" />
        <circle cx={x(dutyPct)} cy={y(curNeo)} r="3.5" fill="#0071e3" />
        <text x={x(dutyPct)} y={padT + 10} textAnchor={dutyPct > 80 ? 'end' : 'middle'} className="axl">you: {dutyPct}%</text>
        <text x={W - padR} y={y(self) - 6} textAnchor="end" className="lbl" fill="#34c759">self-host (fixed, {mode === 'own' ? 'owned' : 'rented'})</text>
        <text x={W - padR} y={y(neoMax) + 14} textAnchor="end" className="lbl" fill="#0071e3">neocloud (variable)</text>
      </svg>
      <div className="legend">
        Monthly cost · <span className="dot" style={{ background: '#34c759' }} /> self-host {money(self)}/mo
        <span className="dot" style={{ background: '#0071e3' }} /> neocloud {money(curNeo)}/mo at your {dutyPct}% duty
      </div>
    </div>
  )
}


function Stat({ label, value, sub }) {
  return (
    <div className="stat">
      <div className="statlabel">{label}</div>
      <div className="statval">{value}</div>
      <div className="statsub">{sub}</div>
    </div>
  )
}

/* Where this model's price came from, and what the discounts did to it. The
   provider spread matters more than the headline: the same open model can cost
   5× more at one provider than another, which swamps every other input here. */
function PriceProvenance({ model, e, cacheHitPct, batchPct, outputShare, second, precision }) {
  const p = model.price
  const sp = p.spread
  const discounted = e.api.effectivePer1M < e.api.listPer1M - 1e-9
  return (
    <div className="provenance">
      {p.source === 'live' ? (
        <>
          <div className="provline">
            <span className="badge live">live</span>
            <b>${p.in}</b>/1M in · <b>${p.out}</b>/1M out
            {p.cacheRead != null && <> · <b>${p.cacheRead}</b>/1M cached in</>}
            <em> — median of {sp.n} provider listing{sp.n === 1 ? '' : 's'} in the feed</em>
          </div>
          {sp.n > 1 && (
            <div className="provline spread">
              Provider spread: input <b>${sp.inMin}–${sp.inMax}</b>, output <b>${sp.outMin}–${sp.outMax}</b>
              <em> — {sp.providers.slice(0, 6).join(', ')}{sp.providers.length > 6 ? `, +${sp.providers.length - 6} more` : ''}.
              Which provider you pick moves this answer more than any other input on this page.</em>
            </div>
          )}
        </>
      ) : (
        <div className="provline">
          <span className="badge curated">curated</span>
          No per-token match for <b>{model.label}</b> in the live feed — this is a directional
          figure with no input/output split, so cache and batch discounts don’t apply to it.
        </div>
      )}
      {second && (
        <>
          <div className={'provline second ' + (second.agrees === false ? 'disagree' : 'agree')}>
            <span className={'badge ' + (second.agrees === false ? 'curated' : 'live')}>
              {second.agrees === false ? 'feeds disagree' : '2 feeds agree'}
            </span>
            OpenRouter median <b>${second.openrouterMedianIn}</b>/1M in across {second.providers} provider
            {second.providers === 1 ? '' : 's'} — {second.ratio}× vs our LiteLLM figure.
            {/* The snapshot's own date, not the page's price stamp: this line is a
                weekly feed quoted beside a 6-hourly one. */}
            {second.asOf && <em> OpenRouter side from the {second.asOf} snapshot{second.stale ? ', past its weekly refresh' : ''}.</em>}
            {second.agrees === false && <em> Treat this model’s cost as uncertain and check the provider you’d actually use.</em>}
          </div>
          {second.quantization?.mixed && (
            <div className="provline spread">
              <b>Served at {second.quantization.distinctPrecisions} different precisions</b>
              {' ('}{Object.entries(second.quantization.byPrecision)
                .filter(([k]) => k !== 'unknown')
                .map(([k, v]) => `${k} $${v.medianIn}`).join(', ')}{')'}
              <em> — you picked {precision} for self-hosting, so a cheap API listing may be a heavily
              quantized one. That is not a like-for-like comparison.</em>
            </div>
          )}
          {second.uptime && second.uptime.min < 95 && (
            <div className="provline spread">
              Observed provider uptime <b>{second.uptime.min}%–{second.uptime.max}%</b>
              <em> — the API side of this comparison assumes availability; the cheapest
              provider is not always the reliable one.</em>
            </div>
          )}
        </>
      )}
      <div className="provline">
        Blended at <b>your</b> {Math.round(outputShare * 100)}% output mix: list
        <b> ${e.api.listPer1M.toFixed(3)}</b>/1M
        {discounted && <> → effective <b>${e.api.effectivePer1M.toFixed(3)}</b>/1M after
          {cacheHitPct > 0 ? ` ${cacheHitPct}% cache` : ''}{cacheHitPct > 0 && batchPct > 0 ? ' +' : ''}
          {batchPct > 0 ? ` ${batchPct}% batch` : ''}</>}
        {e.api.cacheApplied && e.api.cacheReadIsEstimate && (
          <em> — no published cache-read rate for this model; savings assume 10% of the input rate.</em>
        )}
      </div>
    </div>
  )
}

/* What the SAME workload costs on a frontier closed API. This is the comparison
   teams actually face — "self-host an open model, or just call GPT/Claude?" —
   and the one a same-model neocloud comparison can't answer. */
function FrontierCompare({ feed, e, outputShare, cacheHitPct, batchPct, selfHostMonthly, mode, embedded }) {
  const rows = useMemo(() => {
    return frontierModels(feed)
      .map((f) => {
        const fp = apiPricing(f.price, { monthlyTokens: e.monthlyTokens, outputShare, cacheHitPct, batchPct })
        return { ...f, monthly: fp.monthly, per1M: fp.effectivePer1M }
      })
      .sort((a, b) => a.monthly - b.monthly)
  }, [feed, e.monthlyTokens, outputShare, cacheHitPct, batchPct])

  if (!rows.length) return null
  const max = Math.max(selfHostMonthly, ...rows.map((r) => r.monthly))
  const w = (v) => `${Math.max(1, (v / max) * 100)}%`
  const cheaperThan = rows.filter((r) => r.monthly > selfHostMonthly).length

  const inner = (
    <>
      <div className="fcompare">
        <div className="frow self">
          <div className="fname">Self-host {mode === 'own' ? '(owned)' : '(rented)'}</div>
          <div className="cbar"><div className="fill self" style={{ width: w(selfHostMonthly) }} /><span className="cval">{money(selfHostMonthly)}/mo</span></div>
        </div>
        {rows.map((r) => (
          <div className={'frow' + (r.monthly < selfHostMonthly ? ' win' : '')} key={r.id}>
            <div className="fname">{r.label}<span className="th2"> {r.org}</span></div>
            <div className="cbar"><div className="fill api" style={{ width: w(r.monthly) }} /><span className="cval">{money(r.monthly)}/mo · ${r.per1M.toFixed(2)}/1M</span></div>
          </div>
        ))}
      </div>
      <p className="muted small">
        {cheaperThan > 0
          ? `At this volume self-hosting undercuts ${cheaperThan} of ${rows.length} frontier options — but you're also buying a weaker model, so compare on the quality you actually need, not price alone.`
          : `At this volume every frontier API is cheaper than self-hosting, and they're stronger models. Self-host here only buys you sovereignty or latency control.`}
      </p>
    </>
  )
  if (embedded) return inner
  return (
    <section className="panel">
      <h3>Versus just calling a frontier API</h3>
      {inner}
    </section>
  )
}
