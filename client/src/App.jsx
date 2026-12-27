import React, { useEffect, useState } from 'react'
import Decide from './Decide.jsx'
import BudgetView from './BudgetView.jsx'
import Fit from './Fit.jsx'
import Chain from './Chain.jsx'
import Paper from './Paper.jsx'
import Subscribe from './Subscribe.jsx'
import { gpuRentalProvenance } from './hwdata.js'
import { SOURCE_LAYERS } from './sources.js'

// The caveats panel points the reader at the Sources tab and counts its estimate
// layers. Counted from the registry that tab renders, never written out in prose:
// the sentence claimed "two" for months after throughput was regraded, while the
// page it points at said "1", so a reader following the pointer went looking for a
// layer that does not exist.
export function ownEstimateLayers(layers) {
  return layers.filter((l) => l.confidence === 'estimate')
}

// Nav is grouped, not a flat row of seven: the two calculators are the product,
// everything else is reference material you consult and leave.
// Three destinations, mapping onto the three readers: the decider wants the
// answer, the practitioner wants the mechanism, the sceptic wants the method.
// Everything else became depth inside Estimate rather than a peer tab.
const CALCULATORS = [['decide', 'Estimate'], ['budget', 'Budget'], ['fit', 'What fits']]
const REFERENCE = [
  ['chain', 'The chain'],
  ['paper', 'Paper']
]

// WHICH VIEW IS IN THE URL, AND WHY IT IS IN THE HASH.
//
// A fit answer is only worth building if it can be sent to somebody, and the state
// it needs has to survive the trip. The query string is already spoken for: Decide
// and BudgetView both rewrite it on mount from their own defaults, so a view name
// parked there would be erased by whichever calculator mounted next. Both of them
// preserve `window.location.hash` when they rewrite, so the hash is the one part of
// the URL a view can hold without another view clearing it.
//
// Unknown or absent hash lands on the estimate, which is where an unparameterised
// visit has always landed.
const VIEW_IDS = new Set([...CALCULATORS, ...REFERENCE].map(([id]) => id))
export function viewFromHash(hash) {
  const id = String(hash || '').replace(/^#\/?/, '')
  return VIEW_IDS.has(id) ? id : 'decide'
}

const TITLES = {
  // The Estimate view renders its own thesis header, so the generic title/sub is
  // suppressed there — a slogan above an argument would just be noise.
  decide:    [null, null],
  paper:     [null, null],
  budget:    ['What can this budget buy?', 'Owning hardware needs its money on day one. A monthly figure that divides a purchase by thirty-six months hides that, so this asks what you actually have.'],
  chain:     ['The serving chain', 'Ten blocks stand between a downloadable checkpoint and a token you can bill for. Exactly one of them is open.'],
  fit:       ['What fits on this box?', 'The question asked the other way round. The hardware is fixed and the catalogue is the unknown, so memory is the constraint rather than the answer — and the answer stops at what memory can actually settle.'],
}

export default function App() {
  const [view, setRawView] = useState(
    () => (typeof window !== 'undefined' ? viewFromHash(window.location.hash) : 'decide')
  )
  // The nav pushes a history entry and the URL is what the view is read from, so
  // Back works and a pasted link opens where it was sent. `popstate` covers Back
  // and Forward; `hashchange` covers a hash typed or edited in the address bar,
  // which fires no popstate.
  const setView = (id) => {
    const next = window.location.pathname + window.location.search + (id === 'decide' ? '' : `#${id}`)
    window.history.pushState(null, '', next)
    setRawView(viewFromHash(window.location.hash))
  }
  useEffect(() => {
    const sync = () => setRawView(viewFromHash(window.location.hash))
    window.addEventListener('popstate', sync)
    window.addEventListener('hashchange', sync)
    return () => {
      window.removeEventListener('popstate', sync)
      window.removeEventListener('hashchange', sync)
    }
  }, [])

  // This is a single-page app: switching tabs never changes the URL, so GoatCounter's
  // automatic page-load counting sees exactly one hit no matter how much someone
  // reads. Count the view explicitly instead, as a virtual path, so "how many people
  // reached the paper" is answerable.
  //
  // The optional chaining is load-bearing now rather than defensive habit. The
  // counter's script is injected at build time and only when GOATCOUNTER_ENABLE=1 was
  // set, so in a default build — including the published image — `window.goatcounter`
  // is simply absent and this call does nothing. See scripts/goatcounter-tag.mjs.
  React.useEffect(() => {
    const path = view === 'decide' ? '/' : `/${view}`
    const title = { decide: 'Estimate', budget: 'Budget', fit: 'What fits', chain: 'The chain', paper: 'Paper' }[view] || view
    window.goatcounter?.count?.({ path, title, event: false })
  }, [view])
  const [feed, setFeed] = useState(null)
  const [feedErr, setFeedErr] = useState(null)
  const [gpuFeed, setGpuFeed] = useState(null)
  const [history, setHistory] = useState(null)
  const [orInfo, setOrInfo] = useState(null)

  useEffect(() => {
    fetch('/api/prices')
      .then((r) => r.json())
      .then((d) => { if (d.error) throw new Error(d.error); setFeed(d) })
      .catch((e) => setFeedErr(e.message))
    // GPU rental prices and the measured price history are secondary: the app
    // still works on dated constants if either is unavailable.
    fetch('/api/gpus').then((r) => r.json()).then((d) => !d.error && setGpuFeed(d)).catch(() => {})
    fetch('/api/history').then((r) => r.json()).then((d) => !d.error && setHistory(d)).catch(() => {})
    fetch('/api/openrouter').then((r) => r.json()).then((d) => d.available && setOrInfo(d)).catch(() => {})
  }, [])

  const [title, sub] = TITLES[view] || TITLES.decide

  return (
    <>
      {/* Above everything, on every page. The paper is the most durable thing here
          and it was reachable only from a tab somebody had to think to click. It is
          free, it needs no address, and saying so is the point — a wall would
          contradict the argument the document makes. */}
      <div className="research-bar">
        <span className="rb-text">
          <b>From Free Weights to Reliable Tokens</b> — the ten layers between a
          checkpoint and a billable token, with every figure sourced and dated.
        </span>
        <span className="rb-links">
          <a href="/paper.pdf" target="_blank" rel="noopener noreferrer">Paper (PDF)</a>
          <a href="/whitepaper.pdf" target="_blank" rel="noopener noreferrer">Whitepaper</a>
          <a href="https://doi.org/10.5281/zenodo.24516237" target="_blank" rel="noopener noreferrer">Cite (DOI)</a>
        </span>
      </div>

      <div className="app-bar">
        <div className="app-brand">
          <span className="name">plimsoll</span>
          <span className="beta">beta</span>
        </div>
        <nav className="app-nav">
          {CALCULATORS.map(([id, label]) => (
            <button key={id} className={view === id ? 'on' : ''} onClick={() => setView(id)}>{label}</button>
          ))}
          <span className="sep" />
          {REFERENCE.map(([id, label]) => (
            <button key={id} className={view === id ? 'on' : ''} onClick={() => setView(id)}>{label}</button>
          ))}
        </nav>
        <div className="app-bar-right">
          <PriceStamp feed={feed} feedErr={feedErr} />
          <span className="app-credit">
            <a href="https://brettleehari.github.io/Hari.me/" target="_blank" rel="noopener noreferrer">Hariprasad Sudharshan</a>
          </span>
        </div>
      </div>

      <main className={'app-main' + (CALCULATORS.some(([id]) => id === view) ? '' : ' doc')}>
        {title && <h1 className="app-title">{title}</h1>}
        {sub && <p className="app-sub">{sub}</p>}

      {view === 'decide' && <Decide onNavigate={setView} feed={feed} gpuFeed={gpuFeed} history={history} orInfo={orInfo} />}
      {view === 'budget' && <BudgetView feed={feed} gpuFeed={gpuFeed} orInfo={orInfo} />}
      {/* No feed is passed, and that is the point rather than an omission: this
          view answers a memory question, and every price and throughput feed the
          others take is something it has decided it cannot honestly spend. */}
      {view === 'fit' && <Fit />}
      {view === 'chain' && <Chain feed={feed} servingPrecision={orInfo?.servingPrecision} />}
      {view === 'paper' && <Paper />}

        <Caveats history={history} gpuFeed={gpuFeed} />
        <Subscribe />
        <footer>
          Beta · all figures directional · every number traces to your inputs or a dated feed.
          Not financial advice. Built by{' '}
          <a href="https://brettleehari.github.io/Hari.me/" target="_blank" rel="noopener noreferrer">Hariprasad Sudharshan</a>
          {' · '}<a href="https://x.com/Hari_AiPm" target="_blank" rel="noopener noreferrer">X</a>
          {' · '}<a href="https://www.linkedin.com/in/haripm4ai/" target="_blank" rel="noopener noreferrer">LinkedIn</a>
          {' · '}<a href="https://github.com/openplimsoll/plimsoll" target="_blank" rel="noopener noreferrer">Source on GitHub</a>
          {' · '}<a href="/feed.json">Price feed</a>
        </footer>
      </main>
    </>
  )
}

function PriceStamp({ feed, feedErr }) {
  if (feedErr) return <span className="app-freshness"><i className="dot err" />Price feed unavailable</span>
  if (!feed) return <span className="app-freshness"><i className="dot snap" />Connecting…</span>
  return (
    <span className="app-freshness" title={`LiteLLM · ${feed.count} models · ${feed.source}`}>
      <i className={'dot' + (feed.live ? '' : ' snap')} />
      {feed.live ? 'Live prices' : 'Snapshot'} · {feed.asOf}
    </span>
  )
}

// Exported so the suite can RENDER this panel against a part-live feed and assert
// on the dates and counts in the text it produces, rather than grepping the source
// for an expression that has already been fixed once.
export function Caveats({ history, gpuFeed }) {
  // Both of these describe something elsewhere on the page, so both are derived
  // from the object that holds it rather than from a nearby envelope or from prose.
  const gpu = gpuRentalProvenance(gpuFeed)
  const estimates = ownEstimateLayers(SOURCE_LAYERS).length
  return (
    <section className="panel caveats">
      <h2>What these numbers are and aren't</h2>
      <ul>
        <li>
          <b>Prices move — but not the way it's usually claimed.</b>{' '}
          {history ? (
            <>Measured from {history.window.months} months of the LiteLLM feed's own git history:
            a <b>fixed basket of the same models moved {history.fixedBasket.annualMultiple.toFixed(2)}×/year</b> —
            essentially flat. What falls is the <b>cheapest option available</b>
            ({Math.round(history.cheapestAvailable.annualDeclinePct)}%/year), because cheaper new models keep
            arriving. The widely-quoted “~10×/year” does not hold for per-token list prices, so
            treat projections that assume it — including older versions of this tool — with suspicion.</>
          ) : (
            <>Per-model list prices are far stickier than the commonly quoted “~10×/year”; see the
            measured history at <code>/api/history</code>.</>
          )}
        </li>
        <li><b>Throughput is fitted to third-party vLLM serving benchmarks at batch 256 — not measured in-house, and with no batch-size or context-length term.</b> Self-host tokens/sec is estimated from model size, not measured — it swings with batch size, context, quantization, and serving engine. Treat break-evens as ballpark.</li>
        <li>
          {/* The bold lead is a label too. It read "GPU rental is live" above a
              sentence saying no card priced live — the same disagreement one
              element higher up. */}
          <b>{gpu.anyLive ? 'GPU rental is live; purchase price is not.' : 'GPU rental and purchase price are both dated constants right now.'}</b>{' '}
          {gpu.anyLive
            ? `Rental rates for ${gpu.live.length} of the ${gpu.priced.length} cards priced here come from live marketplace queries as of ${gpu.asOf}, shown as a median with its full spread. That marketplace is community/spot capacity, so enterprise contracts cost more.${gpu.allLive ? '' : ` The remaining ${gpu.constant.length} (${gpu.constant.map((g) => g.name).join(', ')}) found no live offer and are priced from dated constants (${gpu.capexAsOf}) wherever they appear in an estimate.`} Purchase prices remain dated constants (${gpu.capexAsOf}) — no comparable open feed exists.`
            : `No card here priced from the live marketplace feed, so every rental rate on this page is a dated constant (${gpu.capexAsOf}) right now — as are purchase prices, for which no comparable open feed exists.`}
        </li>
        <li><b>Some prices are curated.</b> Where a model matches the live feed we use the live blended price; otherwise a directional figure cross-checked against provider pages.</li>
        <li><b>Every number is traceable.</b> <b>Where every number comes from</b>, at the foot of the Estimate page, lists each data layer, where it comes from, how often it refreshes, and what it can’t tell you — including the{' '}
          {estimates === 1 ? 'single layer that is our own estimate' : `${estimates} layers that are our own estimates`}.</li>
        <li><b>Vendor break-evens are biased.</b> Many public self-host numbers come from parties selling GPUs or gateways. This tool shows its math so you can check it — every number traces to an input or the dated feed.</li>
        {/* The point above invites exactly one question back, and the answer used
            to live only in GOVERNANCE.md. A tool whose argument is "published
            break-evens come from interested parties" has to answer it on the page
            where the break-even appears. */}
        <li>
          <b>Who pays for this: nobody.</b> No funding, no sponsorship, and no
          commercial relationship with any provider priced here. The author is
          employed by a vendor in an adjacent space; that employer does not fund,
          direct or review this work, and none of it uses anything confidential
          from that role. Stated because the point above cuts both ways —{' '}
          <a href="https://github.com/openplimsoll/plimsoll/blob/main/GOVERNANCE.md#conflict-of-interest"
             target="_blank" rel="noopener noreferrer">the full disclosure</a>, including
          what would have to be true for funding to be accepted.
        </li>
        <li><b>Tokenizers differ.</b> Different models use different tokenizers, so the same text becomes a different number of tokens per model — direct token-based price comparisons may not be entirely accurate.</li>
      </ul>
    </section>
  )
}
