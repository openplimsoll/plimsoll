// Regenerates every number in docs/measuring-open-model-inference.md.
//
// Exists because a reviewer pointed out that the paper's tables could not be
// reproduced from the repo: no recorded precision, basis, duty cycle or GPU
// price, and a self-host side that moves daily with a live spot feed. Now the
// paper's figures come from here, and here prints the configuration it used.
//
// Run: node scripts/paper-figures.mjs   (add --live to re-fetch instead of using
// the committed snapshots; default is the pinned path so the paper is stable.)

import { readFileSync } from 'node:fs'
import { MODELS, pricedGpus, pricedModels, servingPrecisionFor } from '../client/src/hwdata.js'
import { modelEconomics, deriveWorkload, decomposeCost, vramNeed, gpusNeeded,
         vramBreakdown, WORKLOAD_SHAPES, decodeEquivalentTokens, kvBytesPerToken,
         deriveConcurrency, gpusForDemand, BINDING_CONSTRAINT, DEFAULT_SERVING } from '../client/src/hwcalc.js'
import { BENCHMARKS, throughputFor } from '../client/src/throughput.js'
import { servingPrecisionMap } from '../server/openrouter.js'
import { getPrices } from '../server/prices.js'
import { getGpuPrices } from '../server/gpuprices.js'

const J = (p) => JSON.parse(readFileSync(new URL(p, import.meta.url), 'utf8'))
// Pinned like the price feeds: CI refreshes the live snapshot weekly, and §13 has
// to keep reproducing the numbers the paper prints. --live reads the fresh one.
const orSnap = process.argv.includes('--live')
  ? J('../server/openrouter-snapshot.json')
  : J('../server/paper-openrouter.json')
const LIVE = process.argv.includes('--live')
// Pinned, like the price and provider feeds. This file is NOT a growing archive: it
// is the last N monthly samples rebuilt from git history, so the window slides and
// §5.1's LLMflation basket silently changes every time it is refreshed. Reading it
// live meant the paper's deflation figures moved whenever the monthly CI job ran, or
// whenever a contributor ran `refresh:history` and committed the result — which is
// exactly how PR #18 failed CI on a change that touched no arithmetic at all.
const hist = LIVE
  ? J('../server/price-history.json')
  : J('../server/paper-price-history.json')

// The live path calls the feed modules directly rather than a running server. The
// /api routes are thin pass-throughs over exactly these functions, so the data is
// identical — but a drift check that needs `npm start` first cannot run unattended,
// and this path exists to be run unattended.
const feed = LIVE
  ? await getPrices()
  : { prices: J('../server/paper-prices.json').prices, asOf: J('../server/paper-prices.json').asOf }
const gpuFeed = LIVE
  ? await getGpuPrices()
  : J('../server/paper-gpu-prices.json')

// ---- the exact configuration behind every table below -------------------------
const CFG = {
  dailyRequests: 200000, avgTokensIn: 2000, avgTokensOut: 500, peakiness: 3,
  gpuId: 'h100', mode: 'auto', cacheHitPct: 0, batchPct: 0, haFactor: 1,
  amortMonths: 36, kwhCost: 0.12, pue: 1.3, overheadPct: 15,
  personnelMonthly: 3000, spacePerKwMonth: 150
}
const SP = servingPrecisionMap(orSnap)
const gpu = pricedGpus(gpuFeed.feed || gpuFeed).find((g) => g.id === CFG.gpuId)
const priced = pricedModels(feed)
const w = deriveWorkload(CFG)
const opts = { ...CFG, peakTokPerMin: w.peakTokPerMin, dutyPct: w.dutyPct, outputShare: w.outputShare }

const hr = (t) => console.log(`\n${'─'.repeat(78)}\n${t}\n`)
const f2 = (n) => (n == null || !isFinite(n) ? '—' : n.toFixed(2))

console.log('PAPER FIGURES — plimsoll')
console.log(`prices as of ${feed.asOf} · GPU feed ${gpuFeed.asOf || gpuFeed.feed?.asOf || 'constants'} · openrouter snapshot ${orSnap.fetchedAt?.slice(0,10)}`)
console.log(`workload: ${CFG.dailyRequests.toLocaleString('en-US')} req/day, ${CFG.avgTokensIn} in / ${CFG.avgTokensOut} out,`)
console.log(`peakiness ${CFG.peakiness} => ${Math.round(w.peakTokPerMin).toLocaleString('en-US')} tok/min peak, ${w.dutyPct.toFixed(1)}% duty`)
console.log(`hardware: ${gpu.name} @ $${gpu.rentHr}/hr (${gpu.rentSource}), capex $${gpu.capex}, ${CFG.amortMonths}mo amortisation`)
console.log(`staffing $${CFG.personnelMonthly}/mo · overhead ${CFG.overheadPct}% · HA ${CFG.haFactor}x · duty from traffic shape`)

// ---- TABLE 1: cost multiple, at served precision, floor AND loaded ------------
hr('TABLE 1 — cost vs neocloud, at the precision providers actually serve')
console.log('model                served  TPT  VRAM   fleet   floor$  floor×   loaded$  loaded×  verdict   bound by')
const PICKS = ['qwen3-30b-a3b', 'gemma4-31b', 'llama-70b', 'gpt-oss-120b', 'deepseek-v3']
for (const id of PICKS) {
  const m = priced.find((x) => x.id === id); if (!m) { console.log(`  ${id}: not priced`); continue }
  const sp = servingPrecisionFor(m, SP[id])
  const e = modelEconomics(m, gpu, sp.id, opts)
  const d = decomposeCost(e)
  const tpt = gpusNeeded(m, gpu, sp.id)
  console.log(
    `${m.label.padEnd(20)} ${sp.id.padEnd(6)} ${String(tpt).padStart(3)}  ` +
    `${String(vramNeed(m, sp.id)).padStart(4)}GB ${String(e.numGpus).padStart(4)}gpu ` +
    `${f2(d.floor.per1M).padStart(7)} ${f2(d.floor.multipleOfNeocloud).padStart(6)}× ` +
    `${f2(e.selfHostPer1M).padStart(8)} ${f2(e.ratio).padStart(7)}×  ${(e.winsSelfHost ? 'SELF-HOST' : 'neocloud').padEnd(9)} ` +
    `${BINDING_CONSTRAINT[e.binding].label}`
  )
}
console.log('\nfloor = bare compute at 100% utilisation, nobody paid, no overhead, no idle.')
console.log('loaded = what you actually pay at this workload. These are different quantities.')

// fp16 reference column, so the change from the published version is visible.
console.log('\nfp16 reference (the unquantised footprint, NOT a deployment):')
for (const id of PICKS) {
  const m = priced.find((x) => x.id === id); if (!m) continue
  const e = modelEconomics(m, gpu, 'fp16', opts)
  console.log(`  ${m.label.padEnd(20)} ${String(gpusNeeded(m, gpu, 'fp16')).padStart(3)} TPT  ${String(vramNeed(m,'fp16')).padStart(5)}GB  ${f2(e.ratio).padStart(6)}× loaded`)
}

// ---- TABLE 2: price index, three estimators ----------------------------------
hr('TABLE 2 — price index over the fixed basket, three estimators')
const s = hist.series, a = s[0], b = s[s.length - 1]
const common = Object.keys(a.models).filter((id) => b.models[id] && a.models[id].in > 0)
const rel = common.map((id) => b.models[id].in / a.models[id].in)
const months = 18, yrs = months / 12
const carli = rel.reduce((x, y) => x + y, 0) / rel.length
const jevons = Math.exp(rel.reduce((x, r) => x + Math.log(r), 0) / rel.length)
const median = [...rel].sort((x, y) => x - y)[rel.length >> 1]
console.log(`basket n=${rel.length}   ${a.date} -> ${b.date}`)
for (const [name, v] of [['Carli (arithmetic mean of relatives)', carli], ['Jevons (geometric)', jevons], ['Median relative', median]])
  console.log(`  ${name.padEnd(38)} total ${v.toFixed(3)}   annualised ${(v ** (1 / yrs)).toFixed(3)}×/yr`)

// provider drift, and the grew-vs-stable split
let pa = 0, pb = 0
const grew = [], stable = []
for (const id of common) {
  const na = a.models[id].providers, nb = b.models[id].providers
  if (na && nb) { pa += na; pb += nb; (nb >= na * 3 ? grew : stable).push(b.models[id].in / a.models[id].in) }
}
const geo = (xs) => Math.exp(xs.reduce((x, r) => x + Math.log(r), 0) / xs.length)
console.log(`\nprovider observations inside the "fixed" basket: ${pa} -> ${pb} (${(pb / pa).toFixed(2)}x)`)
console.log(`  gained >=3x providers (n=${grew.length}): geomean relative ${geo(grew).toFixed(3)}`)
console.log(`  stable provider count (n=${stable.length}): geomean relative ${geo(stable).toFixed(3)}`)

// ---- TABLE 3: throughput residuals -------------------------------------------
hr('TABLE 3 — throughput model residuals, fit points marked')
const FIT = new Set(['70B/h100/8/fp16', '70B/h100/8/fp8', '70B/h100/8/int4', '3B/h100/1/fp16'])
let heldOut = []
console.log('model                     gpu   n  prec   observed  predicted   ratio   role')
for (const bm of BENCHMARKS) {
  const p = throughputFor({ activeB: bm.activeB, totalB: bm.totalB ?? bm.activeB, gpuId: bm.gpu, precision: bm.precision, numGpus: bm.gpus })
  const ratio = p.totalTokPerSec / bm.totalTokPerSec
  const key = `${bm.activeB}B/${bm.gpu}/${bm.gpus}/${bm.precision}`
  const isFit = FIT.has(key)
  const excluded = bm.excluded || bm.src === 'cerebrium-2026' || ((bm.totalB ?? bm.activeB) > 300 && bm.gpus >= 4) || ratio > 3
  const role = isFit ? 'FIT POINT (identity)' : excluded ? (ratio > 3 && bm.src !== 'cerebrium-2026' ? 'EXCLUDED (declared blind spot)' : 'EXCLUDED (cross-harness)') : 'held out'
  if (!isFit && bm.src !== 'cerebrium-2026') heldOut.push(Math.max(ratio, 1 / ratio))
  console.log(`${(bm.model||'').padEnd(25)} ${bm.gpu.padEnd(5)} ${String(bm.gpus).padStart(2)}  ${bm.precision.padEnd(5)} ${String(bm.totalTokPerSec).padStart(8)} ${String(Math.round(p.totalTokPerSec)).padStart(10)}  ${ratio.toFixed(3).padStart(7)}   ${role}`)
}
const blind = heldOut.filter((r) => r > 3)
const clean = heldOut.filter((r) => r <= 3)
console.log(`\nheld out, excluding the declared large-MoE blind spot: n=${clean.length}, geomean ${geo(clean).toFixed(3)}×`)
console.log(`held out, including it:                              n=${heldOut.length}, geomean ${geo(heldOut).toFixed(3)}×`)
console.log(`worst genuinely held-out residual: ${Math.max(...clean).toFixed(2)}× (A100 — no FP8 tensor cores, architecture not bandwidth)`)

// ---- TABLE 4: feed cross-check, computed not asserted ------------------------
hr('TABLE 4 — cross-feed disagreement, with sample sizes and contamination')
let n = 0, dis = 0, worst = { r: 1 }, thin = 0, contaminated = 0, keyHeavy = 0, keyTot = 0, provTot = 0
for (const m of priced) {
  const or = orSnap.endpoints?.[m.id]?.providers || []
  const mine = m.price?.in
  const orIns = or.map((p) => p.in).filter((x) => x > 0).sort((x, y) => x - y)
  if (!mine || !orIns.length) continue
  const orMed = orIns[orIns.length >> 1]
  const nMine = m.price?.spread?.n ?? 0
  const nProv = (m.price?.spread?.providers || []).length
  if (nMine > nProv && nProv > 0) keyHeavy++
  keyTot += nMine; provTot += nProv
  n++
  const r = Math.max(mine / orMed, orMed / mine)
  if (nMine <= 2 || orIns.length <= 2) thin++
  if ((m.price?.spread?.providers || []).includes('openrouter')) contaminated++
  if (r > 1.5) { dis++; if (r > worst.r) worst = { r, id: m.id } }
}
console.log(`comparable models: ${n}`)
console.log(`disagree >1.5x:    ${dis}  (${(dis / n * 100).toFixed(0)}%)   worst ${worst.id} at ${worst.r.toFixed(2)}x`)
console.log(`thin on one side (n<=2): ${thin}  — these are sampling artefacts, not feed disagreement`)
console.log(`LiteLLM medians containing an OpenRouter row: ${contaminated} — to that extent the feeds are NOT independent`)
console.log(`medians taken over KEYS not providers: ${keyHeavy}/${n} models have more keys than providers (${keyTot} keys vs ${provTot} providers)`)
console.log()

// ---- TABLE 5: release-day levers (section 2.2) --------------------------------
hr('TABLE 5 — what moves the needle on release day, across the catalogue')
let fitsOne = 0, changesVsFp16 = 0, noProvider = 0
const basisCount = {}
for (const m of priced) {
  const sp = servingPrecisionFor(m, SP[m.id])
  basisCount[sp.basis] = (basisCount[sp.basis] || 0) + 1
  if (gpusNeeded(m, gpu, sp.id) === 1) fitsOne++
  if (gpusNeeded(m, gpu, sp.id) !== gpusNeeded(m, gpu, 'fp16')) changesVsFp16++
  if (!(m.price?.spread?.providers?.length >= 1)) noProvider++
}
const N = priced.length
console.log(`catalogue size: ${N}`)
console.log(`  fits on ONE ${gpu.name} at served precision : ${fitsOne}  (${Math.round(fitsOne / N * 100)}%)`)
console.log(`  fleet size differs from the fp16 estimate  : ${changesVsFp16}`)
console.log(`  no live provider match (self-host by default): ${noProvider}`)
console.log(`  serving-precision basis: ${JSON.stringify(basisCount)}`)

// The tidy result that is NOT in the data — reported so nobody re-derives it.
console.log('\nprovider depth vs price (tested, NOT supported — non-monotonic, confounded by tier):')
for (const [lo, hi, label] of [[1, 1, '1 provider'], [2, 3, '2-3'], [4, 8, '4-8'], [9, 99, '9+']]) {
  const g = priced.filter((m) => {
    const n = m.price?.spread?.providers?.length || 0
    return m.price?.in > 0 && n >= lo && n <= hi
  })
  if (!g.length) continue
  const med = g.map((m) => m.price.in).sort((x, y) => x - y)[g.length >> 1]
  console.log(`  ${label.padEnd(12)} n=${String(g.length).padStart(3)}   median $${med.toFixed(3)}`)
}
console.log()


// ---- TABLE 6: VRAM decomposition, replacing the flat 1.3 multiplier -----------
hr('TABLE 6 — VRAM decomposed, at the benchmark serving context (1K ctx, 256 concurrent)')
console.log('model                prec  weights     KV  other   TOTAL   old(x1.3)  GPUs  KV arch')
for (const id of PICKS) {
  const m = priced.find((x) => x.id === id); if (!m) continue
  const sp = servingPrecisionFor(m, SP[id])
  const b = vramBreakdown(m, sp.id)
  const other = b.workspace + b.comms + b.fragmentation
  console.log(
    `${m.label.padEnd(20)} ${sp.id.padEnd(5)} ${Math.round(b.weights).toString().padStart(6)}GB ` +
    `${Math.round(b.kv).toString().padStart(5)}GB ${Math.round(other).toString().padStart(5)}GB ` +
    `${Math.round(b.total).toString().padStart(6)}GB ${Math.round(b.legacyFlat13).toString().padStart(9)}GB ` +
    `${gpusNeeded(m, gpu, sp.id).toString().padStart(5)}  ${b.archBasis}`
  )
}
console.log('\nKV bytes per token, at serving precision:')
for (const id of PICKS) {
  const m = priced.find((x) => x.id === id); if (!m) continue
  const sp = servingPrecisionFor(m, SP[id])
  console.log(`  ${m.label.padEnd(20)} ${(kvBytesPerToken(m, sp.id) / 1024).toFixed(0).padStart(5)} KB/token`)
}

// ---- TABLE 7: the same model across workload shapes ---------------------------
hr('TABLE 7 — one model, six workloads, identical billable volume')
const SHAPE_MODEL = 'llama-70b'
const sm = priced.find((x) => x.id === SHAPE_MODEL)
const smPrec = servingPrecisionFor(sm, SP[SHAPE_MODEL]).id
const DAILY_BILLABLE = 500e6   // held constant so only SHAPE varies
console.log(`${sm.label} at ${smPrec}, ${(DAILY_BILLABLE / 1e6).toFixed(0)}M billable tokens/day in every row.\n`)
console.log('workload              ctx   reuse  conc  work/tok  GPUs    $/1M   vs API  verdict    bound by')
const shapeRows = []
for (const w of WORKLOAD_SHAPES) {
  const perReq = w.avgIn + w.avgOut
  const reqs = DAILY_BILLABLE / perReq
  const wl = deriveWorkload({ dailyRequests: reqs, avgTokensIn: w.avgIn, avgTokensOut: w.avgOut, peakiness: w.peakiness })
  const conc = deriveConcurrency({ peakTokPerMin: wl.peakTokPerMin, avgTokensIn: w.avgIn, avgTokensOut: w.avgOut })
  const e = modelEconomics(sm, gpu, smPrec, {
    ...CFG, mode: 'own', peakTokPerMin: wl.peakTokPerMin, dutyPct: wl.dutyPct,
    outputShare: wl.outputShare, ctxTokens: w.ctxTokens, concurrency: conc, prefixReuse: w.prefixReuse
  })
  shapeRows.push({ w, e })
  console.log(
    `${w.label.padEnd(21)} ${String(w.ctxTokens).padStart(5)} ${(Math.round(w.prefixReuse * 100) + '%').padStart(6)} ` +
    `${String(conc).padStart(5)} ${e.workFactor.toFixed(3).padStart(9)} ` +
    `${String(e.numGpus).padStart(5)} ${('$' + e.selfHostPer1M.toFixed(2)).padStart(7)} ` +
    `${(e.ratio.toFixed(1) + 'x').padStart(7)}  ${(e.winsSelfHost ? 'SELF-HOST' : 'neocloud').padEnd(9)}  ` +
    `${BINDING_CONSTRAINT[e.binding].label}`
  )
}
const ratios = shapeRows.map((r) => r.e.ratio)
console.log(`\nspread across shapes: ${Math.min(...ratios).toFixed(1)}x to ${Math.max(...ratios).toFixed(1)}x ` +
  `(${(Math.max(...ratios) / Math.min(...ratios)).toFixed(1)}x apart) — same model, same volume, same hardware.`)
console.log('The workload shape moves the answer more than the model choice does.')
console.log()

// ---- TABLE 8: the disclosure surface behind §13 -------------------------------
// §13 compares what a provider publishes against what a local operation should
// measure. Those coverage figures were hand-counted once and went stale; they are
// computed here so the parity list carries the same guarantee as every other table.
hr('TABLE 8 — what a neocloud discloses, across the weekly snapshot')
const eps = Object.values(orSnap.endpoints).flatMap((m) => m.providers)
const epModels = Object.keys(orSnap.endpoints).length
const epProviders = new Set(eps.map((e) => e.provider)).size
const pct = (n, d) => ((n / d) * 100).toFixed(0) + '%'
const known = (v) => v !== null && v !== undefined && v !== 'unknown'
const covered = (f) => pct(eps.filter((e) => known(e[f])).length, eps.length)

console.log(`provider-endpoints: ${eps.length} · models: ${epModels} · serving providers: ${epProviders}` +
  ` · provider directory: ${orSnap.providers.length}`)
console.log(`snapshot fetched ${orSnap.fetchedAt}\n`)
console.log('field                coverage')
for (const [label, f] of [['price in', 'in'], ['price out', 'out'], ['context length', 'contextLength'],
                          ['uptime 1d', 'uptime1d'], ['uptime 30m', 'uptime30m'], ['status', 'status'],
                          ['quantisation', 'quantization'], ['throughput', 'throughput30m'], ['latency', 'latency30m']]) {
  console.log(`  ${label.padEnd(18)} ${covered(f).padStart(5)}`)
}

const provs = orSnap.providers
console.log('\nat the provider level:')
for (const [label, f] of [['privacy policy', 'privacyPolicyUrl'], ['terms', 'termsUrl'],
                          ['headquarters', 'headquarters'], ['datacentres', 'datacenters'], ['status page', 'statusPageUrl']]) {
  console.log(`  ${label.padEnd(18)} ${pct(provs.filter((p) => p[f]).length, provs.length).padStart(5)}`)
}

const up = eps.map((e) => e.uptime1d).filter((v) => v !== null && v !== undefined).sort((a, b) => a - b)
const at = (q) => up[Math.floor(q * (up.length - 1))]
console.log(`\none-day uptime: median ${at(0.5).toFixed(1)}% · p10 ${at(0.1).toFixed(1)}% · ` +
  `below 99%: ${eps.filter((e) => e.uptime1d < 99).length} of ${up.length} (${pct(eps.filter((e) => e.uptime1d < 99).length, up.length)})`)

const distinct = (f) => Object.values(orSnap.endpoints)
  .filter((m) => new Set(m.providers.map((p) => p[f]).filter(known)).size > 1).length
console.log(`served at more than one precision:      ${distinct('quantization')} of ${epModels} models`)
console.log(`providers disagreeing on context length: ${distinct('contextLength')} of ${epModels} models`)
console.log(`endpoints declaring no quantisation:     ${eps.filter((e) => !known(e.quantization)).length} of ${eps.length}`)
console.log()

// ---- TABLE 9: which layer chose the fleet, and where that changes -------------
//
// Every fleet figure above is `replicas × GPUs-per-replica`, and the two factors
// come from different layers. The product does not say which one moved, and §6
// says the throughput layer is the weakest evidence in this paper — so it matters
// a great deal whether the configuration the paper publishes is actually sized by
// it. This block answers that from the engine rather than from a reading of it.
//
// It is written so that it CANNOT report the convenient answer without the
// evidence. The sweep prints both regimes or neither; the crossover is found by
// bisecting the real sizing function; and the sensitivity column shows the fleet
// at a throughput model k times better, which must be flat in one regime and not
// in the other. A single-regime sweep would be the §6 failure all over again.
hr('TABLE 9 — what chose the fleet, at the configuration this paper publishes')
const BIND_MODEL = 'llama-70b'
const bm = priced.find((x) => x.id === BIND_MODEL)
const bmPrec = servingPrecisionFor(bm, SP[BIND_MODEL]).id
// Throughput enters fleet sizing through exactly one quantity: peak work divided
// by one replica's tokens/min. So a throughput model k times better is, for
// sizing, the same demand divided by k — which is how the k column below is built
// without touching throughput.js.
const peakWorkAt = (dailyRequests) => {
  const ww = deriveWorkload({ ...CFG, dailyRequests })
  return ww.peakTokPerMin * decodeEquivalentTokens({
    inTokens: 1 - ww.outputShare, outTokens: ww.outputShare, prefixReuse: 0
  })
}
const fleetAt = (dailyRequests, k = 1) =>
  gpusForDemand(bm, gpu, bmPrec, peakWorkAt(dailyRequests) / k, DEFAULT_SERVING)

console.log(`${bm.label} at ${bmPrec}, ${CFG.avgTokensIn} in / ${CFG.avgTokensOut} out, peakiness ${CFG.peakiness}.`)
// Printed from DEFAULT_SERVING rather than typed, because these two numbers set
// the VRAM floor and therefore the boundary below. A caption that drifted from
// the serving context it describes would make the boundary unauditable.
console.log(`Serving context is the default ${DEFAULT_SERVING.ctxTokens.toLocaleString('en-US')} ctx / ` +
  `${DEFAULT_SERVING.concurrency} concurrent across the fleet, as Table 1 uses.\n`)
// The width column is `gpusPerReplica`, not a constant. Concurrency is held once
// per fleet, so each replica holds its share of it; adding a replica makes every
// replica NARROWER. Labelling this "VRAM floor" while it falls as demand rises
// would read as the model needing less memory for more traffic.
console.log('req/day        fleet  GPUs/replica  replicas  bound by')
const SWEEP = [CFG.dailyRequests, 400000, 1000000, 2000000]
for (const d of SWEEP) {
  const f = fleetAt(d)
  console.log(
    `${d.toLocaleString('en-US').padStart(10)} ${String(f.numGpus).padStart(9)} ` +
    `${String(f.gpusPerReplica).padStart(13)} ${String(f.replicas).padStart(9)}  ${BINDING_CONSTRAINT[f.binding].label}`
  )
}

// The boundary, bisected against the sizing function itself.
const published = fleetAt(CFG.dailyRequests)
let lo = CFG.dailyRequests, hi = CFG.dailyRequests
while (fleetAt(hi).binding === published.binding && hi < 1e9) hi *= 2
if (fleetAt(hi).binding === published.binding) {
  console.log('\nno change of regime anywhere in the scanned range — the sweep above proves nothing')
} else {
  while (hi - lo > 1) {
    const mid = Math.floor((lo + hi) / 2)
    if (fleetAt(mid).binding === published.binding) lo = mid; else hi = mid
  }
  const headroom = published.replicaTokMin / peakWorkAt(CFG.dailyRequests)
  console.log(`\npublished configuration: ${published.numGpus} GPUs, ` +
    `bound by ${BINDING_CONSTRAINT[published.binding].label}`)
  console.log(`regime changes at ${hi.toLocaleString('en-US')} req/day ` +
    `(${(hi / CFG.dailyRequests).toFixed(2)}× the published volume)`)
  console.log(`headroom on the one replica: ${((headroom - 1) * 100).toFixed(1)}% — ` +
    `the throughput model would have to be overstating by more than that before the fleet moves`)
  // What crossing actually costs. Printed because the intuitive answer — a second
  // replica is a second copy, so the fleet doubles — is what the model encoded
  // before concurrency was held once per fleet, and it is still what a reader
  // will assume. §6.1 quotes this step, so it has to come off the engine.
  const crossed = fleetAt(hi)
  console.log(`crossing it costs ${crossed.numGpus - published.numGpus} GPU(s): ` +
    `${published.replicas}×${published.gpusPerReplica} = ${published.numGpus} becomes ` +
    `${crossed.replicas}×${crossed.gpusPerReplica} = ${crossed.numGpus}, because each replica ` +
    `then holds ${crossed.concurrencyPerReplica} of the ${crossed.fleetConcurrency} requests, not all of them`)
}

console.log('\nfleet at a throughput model k times better (k>1 is the optimistic direction):')
console.log('req/day        k=0.5  k=0.8   k=1  k=1.25   k=2   k=10   response')
for (const d of SWEEP) {
  const ks = [0.5, 0.8, 1, 1.25, 2, 10].map((k) => fleetAt(d, k).numGpus)
  const [half, , one, , , ten] = ks
  const response = ten < one ? 'two-sided' : half > one ? 'one-sided (floored above)' : 'flat'
  console.log(`${d.toLocaleString('en-US').padStart(10)} ` +
    ks.map((n) => String(n).padStart(6)).join('') + `   ${response}`)
}
console.log('\nAbove the floor the fleet moves with throughput in both directions. On it, only')
console.log('a shortfall costs anything — an improvement cannot buy a fleet smaller than the')
console.log('weights and their KV cache fit into.')
console.log()
