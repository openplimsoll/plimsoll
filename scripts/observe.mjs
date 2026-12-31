// Record what the free feeds said today, so a year from now there is a trend to analyse.
//
// Everything this project computes depends on numbers that move: token prices, GPU
// spot rates, which providers serve a model and at what precision. The app reads them
// live and the paper reads a pin, and NEITHER keeps a history. The price-history file
// covers a handful of models; nothing covers the rest, and nothing records that a
// source was checked and found unchanged.
//
// This appends to data/observations/<source>/YYYY-MM.jsonl, committed to the repo.
//
// Two line kinds, and the split is the whole trick:
//
//   {"k":"obs",...}     one per entity, written ONLY when a value moved
//   {"k":"digest",...}  one per run, ALWAYS written
//
// Daily snapshots of 400 models would be 17MB/year of mostly identical rows. Prices
// move a few times a month, so change-only rows make the file a changelog you can
// actually read, while the digest line proves the pipeline ran on a quiet day and
// says how many entities were checked. Without the digest, silence is ambiguous:
// you cannot tell "nothing moved" from "the job has been broken since August".
//
//   npm run observe                   # all free sources
//   npm run observe -- --source gpu   # one of them
//   npm run observe -- --dry-run      # print, write nothing

import { mkdirSync, existsSync, readFileSync, readdirSync, appendFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

import { getPrices } from '../server/prices.js'
import { getGpuPrices } from '../server/gpuprices.js'
import { getSnapshot } from '../server/openrouter.js'
import { MODELS, GPUS, MODEL_MATCH } from '../client/src/hwdata.js'
import { FRONTIER, resolvePrice, resolveFrontier } from '../client/src/pricing.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const OBS = join(ROOT, 'data', 'observations')

const argv = process.argv.slice(2)

if (argv.includes('--help') || argv.includes('-h')) {
  console.log(`Usage: node scripts/observe.mjs [options]

Record changes and daily digests from the free feeds in data/observations.

  --source <name>  Select token-prices, gpu-prices, or openrouter (default all three).
  --dry-run        Print observations without writing to disk.
  -h, --help           Show this help and exit.`)
  process.exit(0)
}

const dryRun = argv.includes('--dry-run')
const si = argv.indexOf('--source')
const only = si >= 0 ? argv[si + 1] : null

const today = new Date().toISOString().slice(0, 10)
const month = today.slice(0, 7)

// Round before comparing. A spot feed that reports 0.8300000001 has not moved, and
// logging it as a change would bury the real movements in noise.
const r = (v, dp = 4) => (typeof v === 'number' && Number.isFinite(v) ? Number(v.toFixed(dp)) : null)

// The last value recorded for each entity, across every month file. Change detection
// has to look past the current file or the first run of each month re-logs everything.
function lastKnown(source) {
  const dir = join(OBS, source)
  if (!existsSync(dir)) return {}
  const files = readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort()
  const last = {}
  for (const f of files) {
    for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) {
      if (!line.trim()) continue
      try {
        const o = JSON.parse(line)
        if (o.k === 'obs') last[o.id] = o.v
      } catch { /* a corrupt line must not stop the pipeline */ }
    }
  }
  return last
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)

// The most recent digest for a source, so a snapshot-derived source can tell whether
// there is anything new to look at.
function lastDigest(source) {
  const dir = join(OBS, source)
  if (!existsSync(dir)) return null
  const files = readdirSync(dir).filter((f) => f.endsWith('.jsonl')).sort()
  let last = null
  for (const f of files) {
    for (const line of readFileSync(join(dir, f), 'utf8').split('\n')) {
      if (!line.trim()) continue
      try { const o = JSON.parse(line); if (o.k === 'digest') last = o } catch { /* skip */ }
    }
  }
  return last
}

function write(source, lines) {
  if (!lines.length) return
  if (dryRun) { for (const l of lines) console.log(`  ${source}: ${JSON.stringify(l)}`); return }
  const dir = join(OBS, source)
  mkdirSync(dir, { recursive: true })
  appendFileSync(join(dir, `${month}.jsonl`), lines.map((l) => JSON.stringify(l)).join('\n') + '\n')
}

// Walk a set of entities, emit a row for each one that moved, and a digest either way.
//
// `significant` lets a source say what counts as movement. The default is any change
// at all, which is right when every field is a value someone acts on. It is wrong for
// a field that churns on its own: GPU offer counts tick up and down as listings come
// and go, and logging each one would guarantee a row per GPU per day and bury the
// price movements this log exists to show.
function record(source, entities, meta = {}, significant = (a, b) => !same(a, b)) {
  const prev = lastKnown(source)
  const moved = []
  const rows = []
  let ignored = 0
  for (const { id, v } of entities) {
    if (v == null) continue
    const was = prev[id]
    if (was === undefined) {
      rows.push({ k: 'obs', t: today, id, v, first: true })
      continue
    }
    if (same(was, v)) continue
    if (!significant(was, v)) { ignored++; continue }
    rows.push({ k: 'obs', t: today, id, v, was })
    moved.push(id)
  }
  const digest = { k: 'digest', t: today, checked: entities.length, moved: moved.length,
    ...(ignored ? { belowThreshold: ignored } : {}), ...meta }
  write(source, [...rows, digest])
  const newly = rows.length - moved.length
  console.log(`  ${source.padEnd(12)} checked ${String(entities.length).padStart(4)}  ` +
    `moved ${String(moved.length).padStart(3)}  new ${String(newly).padStart(3)}` +
    (ignored ? `  (${ignored} below threshold)` : '') +
    (meta.asOf ? `  (feed as of ${meta.asOf})` : ''))
  return { source, ...digest, movedIds: moved.slice(0, 12) }
}

// --- the sources -----------------------------------------------------------------

async function observeTokenPrices() {
  const feed = await getPrices()
  const prices = feed.prices || {}

  // Per-entity rows only for the catalog the app and paper actually display. The
  // other ~350 feed keys are covered by the digest's aggregate, so a feed-wide shift
  // is still visible without carrying 350 rows a day.
  //
  // These go through the app's own resolvePrice/resolveFrontier rather than reading
  // raw keys, so a row records the number a reader was shown. A feed key the matcher
  // never selects is not a price this project ever quoted, and logging it as though
  // it were would make the history disagree with every published figure.
  const entities = []

  for (const m of MODELS) {
    const live = resolvePrice(feed, MODEL_MATCH[m.id])
    if (!live) continue   // curated-only model: nothing live to track
    // The provider list rides along because it only materialises on a change, and
    // when a price moves the first question is always who moved it — or who left.
    entities.push({
      id: m.id,
      v: {
        in: r(live.in), out: r(live.out), cacheRead: r(live.cacheRead),
        n: live.spread?.n ?? null,
        providers: live.spread?.providers ?? null
      }
    })
  }

  for (const f of FRONTIER) {
    const p = resolveFrontier(feed, f.keys)
    if (!p) continue
    entities.push({ id: f.id, v: { in: r(p.in), out: r(p.out), cacheRead: r(p.cacheRead) } })
  }

  // A cheap fingerprint of the whole feed: if this changes while no tracked model
  // moved, something shifted in the parts we do not row out individually.
  const allIn = Object.values(prices).map((p) => p.in).filter((x) => typeof x === 'number')
  const meta = {
    asOf: feed.asOf ?? null,
    // Whether this came off the wire or out of the offline fallback. A fallback read
    // is a real observation of what the app would serve, but it is NOT evidence that
    // upstream said so today, and the two must stay tellable apart in the history.
    live: feed.live ?? null,
    source: feed.source ?? null,
    feedKeys: Object.keys(prices).length,
    medianIn: r(allIn.sort((a, b) => a - b)[Math.floor(allIn.length / 2)] ?? null, 6)
  }
  return record('token-prices', entities, meta)
}

async function observeGpuPrices() {
  const feed = await getGpuPrices()
  const gpus = feed.gpus || {}
  const entities = Object.entries(gpus).map(([id, g]) => ({
    id,
    // Spot rates are noisy by the cent; two decimals is the precision anyone acts on.
    // min/max/n matter as much as the median — a median that holds while the offer
    // count collapses is a market getting thin, which is the interesting case.
    v: { median: r(g.median, 2), min: r(g.min, 2), max: r(g.max, 2), n: g.n ?? null }
  }))
  // Any price move is news. A change in offer count is only news when the market
  // actually thinned or deepened — listings come and go hourly, and the first day of
  // real data logged L40S and H100 purely because n went 31->33 and 12->13 with
  // identical prices. Depth still gets recorded, just not for every listing churn.
  const DEPTH_SHIFT = 0.25
  const significant = (a, b) => {
    if (a.median !== b.median || a.min !== b.min || a.max !== b.max) return true
    if (typeof a.n !== 'number' || typeof b.n !== 'number') return a.n !== b.n
    if (a.n === 0) return b.n !== 0
    return Math.abs(b.n - a.n) / a.n >= DEPTH_SHIFT
  }

  return record('gpu-prices', entities, {
    asOf: feed.asOf ?? null,
    live: feed.live ?? null,
    matched: entities.length,
    expected: GPUS.length,
    depthThreshold: DEPTH_SHIFT
  }, significant)
}

async function observeOpenRouter() {
  const snap = await getSnapshot()
  if (!snap) throw new Error('no OpenRouter snapshot — run: npm run refresh:openrouter')

  // This source reads the COMMITTED snapshot, which a separate weekly job refreshes.
  // Running daily against an unchanged file and logging "checked 32, moved 0" would
  // claim a verification that never happened — the history would look daily-verified
  // when it is weekly at best. So when the snapshot has not moved, record nothing.
  const prev = lastDigest('openrouter')
  const asOf = snap.fetchedAt?.slice(0, 10) ?? null
  if (prev && prev.asOf === asOf) {
    console.log(`  ${'openrouter'.padEnd(12)} snapshot unchanged since ${asOf} — nothing new to observe`)
    return { source: 'openrouter', k: 'skipped', checked: 0, moved: 0, asOf, movedIds: [] }
  }

  const entities = []

  // snap.endpoints is keyed by OUR catalog id, each holding { orId, providers[] }.
  for (const [id, v] of Object.entries(snap.endpoints || {})) {
    const eps = v.providers || []
    // Throughput and latency are only served to authenticated callers, which is why
    // the paper reported them missing. They are the reason this source is worth a
    // daily row at all: the only free signal on real-world serving speed, measured
    // on fleets nobody in this project has to rent.
    const tp = eps.map((e) => e.throughput30m).filter((x) => typeof x === 'number').sort((a, b) => a - b)
    const lat = eps.map((e) => e.latency30m).filter((x) => typeof x === 'number').sort((a, b) => a - b)
    const med = (a) => (a.length ? a[Math.floor(a.length / 2)] : null)

    // Precision as a flat {fp8: 5, bf16: 2} count, computed from the providers rather
    // than reusing servingPrecisionMap's richer return. That helper has two shapes
    // and the wide one embeds median prices — which would make an ordinary price
    // move look like a precision change every time it happened.
    const precision = {}
    for (const e of eps) {
      const q = e.quantization || 'unknown'
      precision[q] = (precision[q] || 0) + 1
    }

    entities.push({
      id,
      v: {
        providers: eps.length,
        precision,
        // Median across providers, and the best anyone achieves. The spread between
        // them is the point: it is how much of "tokens/sec" is the model versus
        // whoever is serving it.
        tpMed: r(med(tp), 1),
        tpMax: tp.length ? r(tp[tp.length - 1], 1) : null,
        latMed: r(med(lat), 0)
      }
    })
  }
  return record('openrouter', entities, {
    asOf,
    withThroughput: entities.filter((e) => e.v.tpMed != null).length
  })
}

// --- run -------------------------------------------------------------------------

const SOURCES = {
  'token-prices': observeTokenPrices,
  'gpu-prices': observeGpuPrices,
  'openrouter': observeOpenRouter
}

console.log(`OBSERVING FREE SOURCES — ${today}${dryRun ? '  (dry run, nothing written)' : ''}\n`)

const picked = only ? { [only]: SOURCES[only] } : SOURCES
if (only && !SOURCES[only]) {
  console.error(`unknown source "${only}". Known: ${Object.keys(SOURCES).join(', ')}`)
  process.exit(1)
}

const results = []
let failed = 0
for (const [name, fn] of Object.entries(picked)) {
  try {
    results.push(await fn())
  } catch (e) {
    // One dead feed must not block the others. The pipeline's job is to keep a
    // record, and a gap in one source is itself worth recording honestly.
    failed++
    console.log(`  ${name.padEnd(12)} FAILED: ${String(e.message).split('\n')[0].slice(0, 70)}`)
    write(name, [{ k: 'digest', t: today, checked: 0, moved: 0, error: String(e.message).slice(0, 200) }])
  }
}

const totalMoved = results.reduce((s, x) => s + x.moved, 0)
console.log(`\n${totalMoved} value(s) moved across ${results.length} source(s)${failed ? `, ${failed} failed` : ''}.`)
if (!dryRun) console.log(`Appended to data/observations/*/${month}.jsonl — commit it.`)

// Exit non-zero only if every source failed; a partial record is still a record.
process.exit(failed && !results.length ? 1 : 0)
