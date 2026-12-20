import React, { useEffect, useMemo, useState } from 'react'
import { SOURCE_LAYERS, KNOWN_GAPS, CREDITS, CONFIDENCE_META, OPS_LABOUR_AS_OF } from './sources.js'
import { pricedModels, gpuRentalProvenance, QUALITY_BASIS, CAPEX_AS_OF } from './hwdata.js'

// Which grades mean "this number came from a dated feed", by the registry's own
// definitions at the top of sources.js.
//
// `measured` is deliberately not one of them — "nothing earns it by being fetched"
// — and it holds zero layers on purpose. Summing measured + derived therefore
// counted the one grade that by definition is not a feed reading, and dropped
// `observed`, which is literally "fetched from a dated feed": the headline read
// 3 of 14 where the registry says 7, understating the project's own evidence base
// on the one page whose job is to state it.
const FROM_A_DATED_FEED = ['observed', 'derived']

export function feedBackedLayers(layers) {
  return layers.filter((l) => FROM_A_DATED_FEED.includes(l.confidence))
}

// Live status per layer, so the dates on this page are the dates actually in use
// rather than a hand-written claim that rots. If a feed is down, this page says so.
//
// Exported so the suite can render the gpu-rental line and assert on the dates and
// counts it actually contains. A regex over this file fails on the old expression
// and passes on a new way of writing the same wrong claim.
export function liveStatus({ feed, gpuFeed, history, coverage }) {
  // Read off the cards that were actually priced, not off the feed envelope:
  // `live: ok > 0` is true when one query of seven succeeded. See
  // gpuRentalProvenance() for why the envelope cannot carry this claim.
  const gpu = gpuFeed ? gpuRentalProvenance(gpuFeed) : null
  return {
    'model-prices': feed
      ? { ok: !!feed.live, text: `${feed.live ? 'Live' : 'Snapshot'} · ${feed.count} models · as of ${feed.asOf}` }
      : { ok: false, text: 'Feed not loaded' },
    'provider-spread': coverage
      ? { ok: true, text: `${coverage.live} of ${coverage.total} catalog models priced from live listings (${Math.round((coverage.live / coverage.total) * 100)}%)` }
      : { ok: false, text: '—' },
    'gpu-rental': gpu
      ? !gpu.anyLive
        ? { ok: false, text: `No live offer reached any card — all ${gpu.priced.length} priced from dated constants (${gpu.capexAsOf})` }
        : gpu.allLive
          ? { ok: true, text: `Live · ${gpu.live.length} GPUs · as of ${gpu.asOf}` }
          : { ok: false, text: `Partly live · ${gpu.live.length} of ${gpu.priced.length} GPUs as of ${gpu.asOf} · ${gpu.constant.map((g) => g.name).join(', ')} on dated constants (${gpu.capexAsOf})` }
      : { ok: false, text: 'Not loaded' },
    'price-history': history
      ? { ok: true, text: `${history.window.points} monthly points · ${history.window.from} → ${history.window.to}` }
      : { ok: false, text: 'Not generated — run server/backfill-history.js' },
    'gpu-capex': { ok: null, text: `Dated constant · as of ${CAPEX_AS_OF}` },
    'model-specs': { ok: null, text: 'Hand-maintained · refreshed against the live feed' },
    throughput: { ok: true, text: 'Fitted to third-party benchmarks · not measured in-house' },
    capability: { ok: false, text: `Editorial · as of ${QUALITY_BASIS.asOf} · not a benchmark` },
    // ok:false, like capability, because an estimate is not a green light. The date
    // comes from the registry rather than from this file so the page cannot claim a
    // review that did not happen.
    'ops-labour': { ok: false, text: `Our own defaults · as of ${OPS_LABOUR_AS_OF} · no source` },
'operating-costs': {
  ok: true,
  text: 'Published regional electricity and colocation benchmarks · 2024–2025'
},
    routing: { ok: null, text: 'Directional defaults from published research' },
    discounts: feed
      ? { ok: true, text: `Cache rates from the live feed · batch modelled at a flat 50%` }
      : { ok: false, text: 'Feed not loaded' }
  }
}


function MeasuredBenchmarks() {
  const [runs, setRuns] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    fetch('/api/benchmarks')
      .then((res) => {
        if (!res.ok) throw new Error('Could not load benchmark runs')
        return res.json()
      })
      .then((data) => setRuns(data.runs || []))
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false))
  }, [])

  return (
    <section className="panel">
      <h3>Measured benchmark runs</h3>
      <p className="muted">
        These are committed measurements, separate from the third-party
        figures used by the throughput model.
      </p>

      {loading && <p className="muted">Loading benchmark runs...</p>}
      {error && <p className="srcstatus warn">{error}</p>}
      {!loading && !error && runs.length === 0 && (
        <p className="muted">No benchmark runs published yet.</p>
      )}

      {runs.map((run) => (
        <article className="srclayer" key={run.filename}>
          <h4>{run.environment?.gpuName || 'Unknown GPU'}</h4>

          <p className="muted small">
            {run.measuredAt} · {run.model} · {run.precision}
          </p>

          <p className="muted small">
            {run.rows?.length || 0} measurements ·
            {' '}{run.environment?.gpuCount || 'Unknown'} GPU(s) ·
            {' '}{run.engine?.name} {run.engine?.version}
          </p>

          <p className="srcstatus warn">
            {run.partial ? 'Partial sweep' : 'Complete sweep'} ·
            {' '}{run.environment?.gpuCount === 1 ? 'Single-GPU run' : 'Multi-GPU or unspecified run'} ·
            {' '}{run.verified ? 'Independently verified' : 'Not independently verified'}
          </p>

          <div className="tablewrap">
            <table>
              <thead>
                <tr>
                  <th>Concurrency</th>
                  <th>Output tok/s</th>
                  <th>Total tok/s</th>
                </tr>
              </thead>
              <tbody>
                {(run.rows || []).map((row) => (
                  <tr key={`${row.tp}-${row.concurrency}`}>
                    <td>{row.concurrency}</td>
                    <td>{Math.round(row.outputTokPerSec).toLocaleString()}</td>
                    <td>{Math.round(row.totalTokPerSec).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <a href={run.url} target="_blank" rel="noopener noreferrer">
            View original measurement JSON
          </a>
        </article>
      ))}
    </section>
  )
}
export default function Sources({ feed, gpuFeed, history }) {
  const coverage = useMemo(() => {
    if (!feed) return null
    const all = pricedModels(feed)
    const live = all.filter((m) => m.livePrice).length
    return { total: all.length, live, curated: all.length - live }
  }, [feed])

  const status = liveStatus({ feed, gpuFeed, history, coverage })
  const counts = SOURCE_LAYERS.reduce((a, l) => ({ ...a, [l.confidence]: (a[l.confidence] || 0) + 1 }), {})
  const fromFeed = feedBackedLayers(SOURCE_LAYERS).length

  return (
    <>
      <section className="panel">
        <h2 className="q">Where every number comes from</h2>
        <p className="muted">
          This tool doesn’t generate data. It aggregates public feeds and published
          figures, and its contribution is the <b>dimensions</b> — turning scattered
          per-token prices, GPU rental rates and hardware specs into one comparable
          question you can actually answer. That’s a presentation wedge, not a data
          moat, and claiming otherwise would fail the standard this page exists to
          hold everyone else to.
        </p>
        <p className="muted">
          So: every layer below is listed with its source, how it’s obtained, how
          often it refreshes, and what it can’t tell you.{' '}
          <b>{fromFeed} of {SOURCE_LAYERS.length}</b> come
          from a dated feed. <b>{counts.estimate || 0}</b> are our own estimates, and
          they’re marked as such everywhere they appear — in this tool and in the API
          responses that other agents consume.
        </p>
        <div className="confkey">
          {Object.entries(CONFIDENCE_META).map(([id, m]) => (
            <div key={id} className={`confchip ${id}`}>
              <b>{m.label}</b>
              <span>{counts[id] || 0} {counts[id] === 1 ? 'layer' : 'layers'}</span>
              <em>{m.note}</em>
            </div>
          ))}
        </div>
      </section>

      {SOURCE_LAYERS.map((l) => {
        const st = status[l.id] || { ok: null, text: '' }
        return (
          <section className="panel srclayer" key={l.id}>
            <div className="srchead">
              <div>
                <h3>{l.layer}</h3>
                <p className="muted small">{l.what}</p>
              </div>
              <span className={`confbadge ${l.confidence}`}>{CONFIDENCE_META[l.confidence].label}</span>
            </div>

            <div className={`srcstatus ${st.ok === true ? 'ok' : st.ok === false ? 'warn' : ''}`}>
              {st.text}
            </div>

            <dl className="srcdl">
              <dt>Source</dt>
              <dd><a href={l.url} target="_blank" rel="noopener noreferrer">{l.source}</a></dd>
              <dt>How</dt>
              <dd>{l.how}</dd>
              <dt>Refresh</dt>
              <dd>{l.refresh}</dd>
              <dt>Used for</dt>
              <dd>{l.usedFor.join(' · ')}</dd>
              <dt>Limitation</dt>
              <dd className="lim">{l.limitation}</dd>
            </dl>
          </section>
        )
      })}
            <MeasuredBenchmarks />

      <section className="panel">
        <h3>What we don’t have</h3>
        <p className="muted">
          A transparency page that only lists strengths is marketing. These are the
          gaps we know about and haven’t closed.
        </p>
        <ul className="src">
          {KNOWN_GAPS.map((g) => (
            <li key={g.gap}><b>{g.gap}.</b> {g.detail}</li>
          ))}
        </ul>
      </section>

      <section className="panel">
        <h3>Standing on other people’s work</h3>
        <p className="muted">
          None of this exists without the projects below. If you find this useful,
          they are the ones doing the hard part.
        </p>
        <ul className="src">
          {CREDITS.map((c) => (
            <li key={c.name}>
              <a href={c.url} target="_blank" rel="noopener noreferrer"><b>{c.name}</b></a> — {c.for}
            </li>
          ))}
        </ul>
        <p className="muted small">
          The same registry that renders this page is served at <code>/api/sources</code>,
          so an agent consuming this tool gets identical provenance. The two cannot
          drift apart because they read the same file.
        </p>
      </section>
    </>
  )
}
