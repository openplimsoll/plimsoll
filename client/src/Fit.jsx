import React, { useEffect, useMemo, useState } from 'react'
import { CAPEX_AS_OF, GPUS, PRECISIONS } from './hwdata.js'
import { whatFitsOn, undeployableCardCounts, MAX_TP_DEGREE, TP_DEGREES } from './fit.js'
import { decodeFitSearch, encodeFitSearch, fitBoxFor } from './urlState.js'

// WHAT FITS ON THIS BOX — the reverse question (#31).
//
// Every other surface here starts from a model. This one starts from hardware
// somebody already owns, which makes VRAM the binding constraint rather than a
// result, and makes the honest answer a shorter one than the forward page gives.
//
// What this page will not say, and why, is written on the page itself rather than
// only in a comment. A tool whose argument is that published serving numbers
// outrun their evidence has to be visibly willing to withhold its own.

const REASONS = {
  memory: 'Not enough memory',
  topology: 'Memory yes, topology no',
  'multi-node': 'More than one node'
}

const N = ({ value, onChange, step = 1, min = 1, max }) => (
  <input className="cliff-num" type="number" value={value} step={step} min={min} max={max}
    onChange={(e) => onChange(Math.max(min, Math.round(Number(e.target.value) || min)))} />
)

const tokens = (n) => (Number.isFinite(n) ? Math.floor(n).toLocaleString('en-US') : 'no limit')

export default function Fit() {
  const [state, setState] = useState(
    () => (typeof window !== 'undefined' ? decodeFitSearch(window.location.search) : decodeFitSearch(''))
  )
  const set = (patch) => setState((s) => ({ ...s, ...patch }))

  // The URL is the share artefact, so it is rewritten on every change rather than
  // behind a button. Same idiom as Decide and BudgetView, including keeping the
  // hash — which is where the view itself lives.
  useEffect(() => {
    if (typeof window === 'undefined') return
    const next = window.location.pathname + encodeFitSearch(state) + window.location.hash
    if (next !== window.location.pathname + window.location.search + window.location.hash) {
      window.history.replaceState(null, '', next)
    }
  }, [state])

  const answer = useMemo(() => whatFitsOn(fitBoxFor(state), {
    ctxTokens: state.ctxTokens,
    concurrency: state.concurrency,
    precision: state.precision
  }), [state])

  // The claim in the lede, computed from the catalogue at the moment it is read.
  // Prose that states a count goes stale and nothing notices (#102), so this one
  // is not prose.
  const audit = useMemo(() => undeployableCardCounts({
    ctxTokens: state.ctxTokens, concurrency: state.concurrency
  }), [state.ctxTokens, state.concurrency])

  if (!answer) return <p className="cliff-foot">No box selected.</p>

  const { box } = answer
  const fitting = answer.results.filter((r) => r.fits)
  const missing = answer.results.filter((r) => !r.fits)
  const shareUrl = typeof window !== 'undefined'
    ? `${window.location.origin}${window.location.pathname}${encodeFitSearch(state)}#fit`
    : ''

  return (
    <div className="fit">
      <p className="cliff-lede">
        The calculator normally starts with a model and tells you the fleet. This starts
        with the hardware. Fixing the box makes <b>VRAM the binding constraint</b> rather
        than a result, so the question becomes which checkpoints the memory will hold —
        at what precision, and with how much room left for context and for users.
      </p>

      <div className="cliff-inputs">
        <label>
          Card
          <select className="cliff-num fit-select" value={state.gpuId}
            onChange={(e) => set({ gpuId: e.target.value, vramGB: null })}>
            {GPUS.map((g) => <option key={g.id} value={g.id}>{g.name} · {g.vram} GB</option>)}
          </select>
        </label>
        <label>How many <N value={state.cards} onChange={(cards) => set({ cards, vramGB: null })} max={64} /><span>cards</span></label>
        <label>or just<N value={state.vramGB ?? 0} min={0} step={8}
          onChange={(v) => set({ vramGB: v > 0 ? v : null })} /><span>GB of VRAM</span></label>
        <label>Context <N value={state.ctxTokens} onChange={(ctxTokens) => set({ ctxTokens })} step={1024} /><span>tokens/request</span></label>
        <label>Concurrent <N value={state.concurrency} onChange={(concurrency) => set({ concurrency })} /><span>requests</span></label>
        <label>
          Precision
          <select className="cliff-num fit-select" value={state.precision || ''}
            onChange={(e) => set({ precision: e.target.value || null })}>
            <option value="">best that fits</option>
            {PRECISIONS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
          </select>
        </label>
      </div>

      <div className={'cliff-gauge' + (box.strandedCards > 0 ? ' tight' : '')}>
        <div className="cliff-gauge-head">
          <span>{box.label} — {box.totalVram} GB owned</span>
          <b>{answer.fitCount} of {answer.total} models fit</b>
        </div>
        <div className="cliff-bar">
          <div className="cliff-fill" style={{ width: `${Math.round((answer.fitCount / answer.total) * 100)}%` }} />
        </div>
        <div className="cliff-gauge-foot">
          {box.synthetic ? (
            <>Modelled as <b>one pool</b> of {box.totalVram} GB, which is the optimistic reading:
            a real multi-card box also pays a collective-buffer allowance that a single
            address space does not, so a card-and-count answer is the stricter one.</>
          ) : box.strandedCards > 0 ? (
            <>A replica can use <b>{box.usableCards} of your {box.cards} cards</b> —
            {' '}{box.replicaVram} GB, not {box.totalVram} GB. Tensor-parallel degrees are
            {' '}{TP_DEGREES.join(', ')}, so {box.cards} cards shard {box.usableCards} ways and the
            remaining {box.strandedCards === 1 ? 'card is' : `${box.strandedCards} cards are`} no help to
            a single replica. {box.strandedCards === 1 ? 'It' : 'They'} can hold a second one.</>
          ) : (
            <>All {box.cards} {box.cards === 1 ? 'card is' : 'cards are'} usable by one replica:
            {' '}{box.cards} is a launchable tensor-parallel degree, so the full {box.totalVram} GB
            is addressable. Every figure below is measured against that.</>
          )}
          {answer.blockedByTopology > 0 && (
            <> <b>{answer.blockedByTopology}</b>{' '}
              {answer.blockedByTopology === 1 ? 'model has' : 'models have'} enough memory here and
              still cannot be deployed, for that reason alone.</>
          )}
        </div>
      </div>

      {fitting.length === 0 ? (
        <p className="cliff-foot">
          Nothing in the catalogue fits {box.label} at {tokens(state.ctxTokens)} tokens of context
          and {state.concurrency} concurrent {state.concurrency === 1 ? 'request' : 'requests'}.
          Both of those are inputs: cutting context or users shrinks the KV cache, and the
          KV cache is usually what is over the line.
        </p>
      ) : (
        <table className="cliff-table fit-table">
          <thead>
            <tr>
              <th>Fits</th><th>Precision</th><th>VRAM</th><th>Cards</th>
              <th>Context ceiling</th><th>Concurrency ceiling</th>
            </tr>
          </thead>
          <tbody>
            {fitting.map((r) => (
              <tr key={r.modelId}>
                <td>
                  {r.label}
                  {r.archBasis === 'estimate' && <span className="fit-flag" title="KV architecture is estimated for this model, not published. It drives the number beside it.">KV est.</span>}
                </td>
                <td className={r.quantisedBelowNative ? 'hot' : ''}>
                  {r.precision}
                  {r.quantisedBelowNative && (
                    <span className="fit-flag" title={`Released at ${r.nativePrecision}. Quality cost of quantising below that is model- and task-dependent and is not modelled here.`}>
                      below release
                    </span>
                  )}
                </td>
                <td>{r.vramGB.toFixed(1)} GB</td>
                <td>{r.tpDegree}{r.idleCards > 0 && <span className="fit-dim"> of {box.cards}</span>}</td>
                <td className={r.headroom.ctxHeadroom < state.ctxTokens * 0.1 ? 'hot' : ''}>
                  {tokens(r.headroom.maxCtxTokens)}
                  <span className="fit-dim"> {Number.isFinite(r.headroom.ctxHeadroom) ? `+${tokens(r.headroom.ctxHeadroom)}` : ''}</span>
                </td>
                <td className={r.headroom.concHeadroom < 1 ? 'hot' : ''}>
                  {tokens(r.headroom.maxConcurrency)}
                  <span className="fit-dim"> {Number.isFinite(r.headroom.concHeadroom) ? `+${tokens(r.headroom.concHeadroom)}` : ''}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      {missing.length > 0 && (
        <details className="fit-missing">
          <summary>{missing.length} that do not fit, and which of the three reasons it is</summary>
          <table className="cliff-table fit-table">
            <thead>
              <tr><th>Model</th><th>Reason</th><th>Memory wants</th><th>Deployable at</th></tr>
            </thead>
            <tbody>
              {missing.map((r) => (
                <tr key={r.modelId} className={r.reason === 'topology' ? 'step' : ''}>
                  <td>{r.label}</td>
                  <td>{REASONS[r.reason]}</td>
                  <td>{r.cardsForMemory} × {box.vramPerCard} GB</td>
                  <td>{r.tpDegree == null
                    ? <span className="fit-dim">nothing at or below {MAX_TP_DEGREE}</span>
                    : <>degree {r.tpDegree}</>}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="cliff-foot">
            <b>Memory wants</b> is the plain ceiling division the forward calculator does:
            bytes needed over bytes per card. <b>Deployable at</b> is the degree a serving
            engine would actually launch, which is the next of {TP_DEGREES.join(', ')} at or
            above it. Across the whole catalogue the two disagree on{' '}
            <b>{audit.count} of {audit.total}</b> model-and-card pairs — the worst being{' '}
            {audit.worst.label} on {audit.worst.gpuName}, where the division says{' '}
            <b>{audit.worst.cards} cards</b>. A number like that is arithmetic, not a plan,
            and this page will not print it as one.
          </p>
        </details>
      )}

      <section className="panel fit-withheld">
        <h2>What this page will not tell you</h2>
        <p>
          No tokens per second, no price, no monthly bill, and no self-host-versus-API
          verdict. The other pages give all four. Here the evidence does not reach:
        </p>
        <ul>
          <li>
            <b>Speed.</b> The throughput model is fitted across roughly 2,039 to 8,000 GB/s
            of memory bandwidth — A100 at the bottom, B200 at the top. The consumer cards
            people bring to this question sit at a third of that floor, and nothing says the
            fitted exponent carries down there. A tokens/sec figure for your box would be
            the curve guessing, printed in the same typeface as a measurement.
          </li>
          <li>
            <b>Price.</b> Purchase prices here are hand-entered constants dated{' '}
            {CAPEX_AS_OF}, and their own definition says they must not be presented as
            live. They also have nothing to say about hardware you already bought, at a
            price only you know.
          </li>
          <li>
            <b>Whether to do it at all.</b> That comparison needs both of the above, so it
            is not available here either. The Estimate page makes it for a rented fleet,
            where the inputs have feeds behind them.
          </li>
        </ul>
        <p>
          <b>What is left is still the question most people are asking</b>, and it rests
          only on weights, KV architecture and card memory — three things this repository
          has and dates. KV architecture is published for a minority of the catalogue and
          estimated for the rest (#9); rows carrying an estimate are marked, because that
          estimate drives the number beside it.
        </p>
      </section>

      {shareUrl && (
        <p className="cliff-foot fit-share">
          This answer is a link: <code>{shareUrl.replace(/^https?:\/\//, '')}</code> —
          box, context, concurrency and precision all travel in it, so a screenshot is
          never the only record of what was asked.
        </p>
      )}
    </div>
  )
}
