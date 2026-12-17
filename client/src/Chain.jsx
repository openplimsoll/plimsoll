import React, { useState, useMemo } from 'react'
import { pricedModels, GPUS, servingPrecisionFor } from './hwdata.js'
import { vramNeed, gpusNeeded } from './hwcalc.js'
import DemoMyth from './DemoMyth.jsx'

// THE SERVING CHAIN — the explainer, made interactive.
//
// Ten blocks stand between a downloadable checkpoint and a token you can bill
// for. Exactly one of them is open. The point of making this clickable rather
// than a diagram is that the detail is the argument: anyone can nod at "serving
// is hard", far fewer can name what continuous batching does or why a KV cache
// decides your concurrency. Opening a block should teach the specific thing.

const BLOCKS = [
  {
    id: 'weights',
    name: 'Weights',
    tag: 'open',
    line: 'A file you can download.',
    what: 'A few hundred gigabytes of floating-point numbers, published under a licence that lets you use them. This is the part that gets announced, celebrated, and argued about on release day.',
    why: 'It genuinely is free, genuinely permissive, and genuinely the smallest part of this list. Nothing below it comes in the download.',
    evidence: 'Free',
    evidenceNote: 'and the only free block here',
    inherit: 'Identical either way — a provider serves the same checkpoint you would download.',
    own: 'Nothing to do. This block is solved.'
  },
  {
    id: 'precision',
    name: 'Precision',
    line: 'Quantise, calibrate, convert.',
    what: 'Convert fp16 weights to fp8 or fp4 so they read faster and take less memory, calibrate on real data so the smaller numbers still behave, then convert into whatever format your serving engine wants.',
    why: 'The speedup is a flag. Not degrading the model is the skill — and precision does not only buy throughput, it moves you across the memory boundary that decides how many GPUs you need at all.',
    evidence: 'fp8 2.0× · fp4 3.0×',
    evidenceNote: 'from one published run, and disputed',
    inherit: 'Providers pick and validate a precision per model. It is why the same model has a five-fold price spread across providers.',
    own: 'You choose, you calibrate, you own the quality regression when it goes wrong.'
  },
  {
    id: 'kv',
    name: 'KV cache',
    tag: 'hardest',
    line: 'The memory that decides your concurrency.',
    what: 'Every token every active user has sent is still resident in GPU memory, and it grows with every new token. Paged allocation, block reuse across shared prefixes, eviction when you run out, offload to host memory when you really run out.',
    why: 'This is the block I would start with if I wanted to scare someone honestly. Naive allocation wastes most of it — real requests use only 20–30% of what gets reserved, so 70–80% of your most expensive memory sits idle. Fixing that is what PagedAttention did, and it bought 2–4× throughput at the same latency.',
    evidence: '70–80% wasted',
    evidenceNote: 'under naive allocation (vLLM paper)',
    inherit: 'Someone else already solved this, and keeps solving it as context windows grow.',
    own: 'Your concurrency ceiling — and therefore your cost per token — is set here.'
  },
  {
    id: 'batching',
    name: 'Batching & scheduling',
    line: 'Where the money actually hides.',
    what: 'Continuous batching so a finished sequence frees its slot immediately instead of waiting for the slowest in its group. Chunked prefill so one long prompt does not stall every decode behind it. Admission control for when you are simply full.',
    why: 'Your cost per token is not a property of your hardware. It is a property of how many people are talking to you at once. Same GPUs, same model, sweeping batch size from 1 to 256 moved cost per million tokens from about $258 to $2.30.',
    evidence: '~100× swing',
    evidenceNote: 'on identical hardware, batch 1 → 256',
    inherit: 'A provider batches your traffic together with everyone else’s, so it is always full.',
    own: 'You batch against your own traffic only. Thin traffic means small batches means high unit cost.'
  },
  {
    id: 'kernels',
    name: 'Kernels',
    line: 'Fused attention, CUDA graphs, speculative decode.',
    what: 'Hand-tuned attention that never materialises the full matrix, fused matrix multiplies, CUDA graphs to remove per-step launch overhead, speculative decoding that spends cheap compute to buy back expensive latency.',
    why: 'This is where framework choice alone moves throughput by 2×, and where the gap between a competent deployment and an expert one is widest. It is also the layer moving fastest — vLLM delivered 2.7× throughput over its own previous minor version.',
    evidence: '2.7× in one release',
    evidenceNote: 'vLLM v0.6.0 over v0.5.3',
    inherit: 'Every upstream improvement reaches you as a lower price, with no migration.',
    own: 'You upgrade, re-benchmark and re-validate — or you quietly fall behind.'
  },
  {
    id: 'parallel',
    name: 'Parallelism',
    tag: 'counterintuitive',
    line: 'Splitting a model costs more than you think.',
    what: 'Tensor parallelism to split a model across GPUs, pipeline parallelism to split it across stages, expert parallelism for mixture-of-experts — plus the collective communication that stitches them back together on every layer.',
    why: 'The most misunderstood block in the chain. Splitting a model across GPUs does make each user\'s tokens arrive faster — decode is bandwidth-bound, and the weight read is shared — but aggregate throughput scales far less than the GPU count, so serving more traffic still means another replica. Published vLLM benchmarks: Qwen3 30B-A3B on one H100 serves 3,900 tok/s; Llama 70B on eight serves 2,800. Fitting the model sets the minimum number of cards; above that the decision is a performance one, because spare memory becomes KV headroom and KV headroom becomes concurrency. To serve more tokens you deploy another full replica and pay for it again.',
    evidence: '8 GPUs ≈ 1 GPU',
    evidenceNote: 'in aggregate — per-user decode is faster',
    inherit: 'The provider eats the parallelism tax across all their customers at once.',
    own: 'You pay it alone. A model needing four GPUs to fit costs roughly 4× for the same tokens.',
    live: 'tpt'
  },
  {
    id: 'fleet',
    name: 'Fleet',
    line: 'Replicas, autoscaling, routing.',
    what: 'Because throughput scales by replicas rather than width: warm pools so a cold start does not hit a user, autoscaling against a demand curve, load balancing, model swapping, capacity planning.',
    why: 'Every replica is a full copy of the hardware bill. Provisioning for peak means paying for peak 24×7 while running at your actual duty cycle — and idle capacity is routinely the single largest term in the gap.',
    evidence: 'Each replica = full cost',
    evidenceNote: 'throughput scales by copies',
    inherit: 'Elastic. You pay per token and idle is free.',
    own: 'Fixed. You size for the busiest hour and pay for the quiet ones.'
  },
  // This block used to headline a provider-uptime spread with a 27% floor. §8
  // withdrew it: the floor rose sixty points in one quarter, so the feed cannot
  // tell a tightening market from a transient outage caught in a weekly sample.
  // Do not restore an uptime spread here — the argument now rests on hardware
  // interrupt rate, which is published and does not move week to week.
  {
    id: 'reliability',
    name: 'Reliability',
    line: 'Health, drain, failover.',
    what: 'Health checks that catch a wedged GPU, graceful drain, rolling upgrades that do not sever in-flight token streams, failover when a node dies halfway through a generation.',
    why: 'Streaming makes this harder than ordinary web serving — you cannot simply retry a request that has already delivered 200 tokens to a user. This block used to be argued from how far provider uptime varies; that evidence moved by sixty points in a quarter and is too volatile to carry it. What does not move is the hardware: Meta reported roughly one unexpected interruption per 50,000 GPU-hours, and a single eight-GPU node serving for a year is over 70,000 GPU-hours. One replica is therefore more likely than not to be interrupted inside a year, which is why availability costs a spare rather than a procedure.',
    evidence: '1 fault / 50,000 GPU-h',
    evidenceNote: 'and one node-year is over 70,000',
    inherit: 'Someone else carries the pager.',
    own: 'You carry the pager — and the spare, which this calculator does not buy for you by default.'
  },
  {
    id: 'economics',
    name: 'Economics',
    tag: 'uncopyable',
    line: 'Keeping the fleet hot.',
    what: 'Utilisation. A provider pools demand across thousands of unrelated customers whose peaks do not coincide, so their GPUs stay near full. You pool across one customer — yourself.',
    why: 'This is the only block on the list you cannot buy, build or hire your way to. It is a structural property of having many tenants, and no amount of engineering skill substitutes for it. It is also, in most of our runs, the largest single cause of the cost gap.',
    evidence: 'Structural',
    evidenceNote: 'not an engineering problem',
    inherit: 'Their utilisation, which is far higher than yours will be.',
    own: 'Your duty cycle. Idle time is yours and it is expensive.'
  },
  {
    id: 'surface',
    name: 'Surface',
    line: 'The API nobody remembers to budget.',
    what: 'An OpenAI-compatible endpoint, token streaming, structured output, tool calling, rate limits, quotas, usage metering, billing, keys and rotation.',
    why: 'Invisible until you have to build it, and then it is a quarter of work that produces no model quality whatsoever. Every internal consumer expects it to behave exactly like the API they already use.',
    evidence: 'A quarter of work',
    evidenceNote: 'that adds no model quality',
    inherit: 'Included, and compatible with what your code already calls.',
    own: 'You build and maintain it, forever.'
  }
]


// THE REFRESH CYCLE.
//
// The ten blocks describe deploying ONE model. Nobody serving at scale does that
// once — competitive open releases land every few weeks, and standing still is
// itself a cost. So the ten blocks are not paid once, they are paid once per model
// per refresh, on hardware that is already serving production traffic.
//
// That is a different shape of problem: a cycle, not a chain. It is out of scope
// for the calculator, and it is the honest next thing to price, so it is previewed
// here rather than omitted.
const REFRESH = [
  { n: 1, stage: 'Watch', work: 'Decide which releases are worth evaluating at all', risk: 'Evaluating everything, or nothing' },
  { n: 2, stage: 'Qualify', work: 'Task-level evaluation against the incumbent, not against benchmarks', risk: 'Public gains that do not transfer to your task' },
  { n: 3, stage: 'Re-derive', work: 'Precision, calibration, engine and kernel configuration — again', risk: 'Silent quality regression from quantisation' },
  { n: 4, stage: 'Re-benchmark', work: 'Throughput, VRAM and concurrency on your hardware', risk: 'Assuming published figures transfer' },
  { n: 5, stage: 'Re-size', work: 'Replica count and fleet shape at the new footprint', risk: 'A discontinuity when the model crosses a card boundary' },
  { n: 6, stage: 'Shadow', work: 'Mirrored production traffic, no user impact', risk: 'Capacity consumed producing no revenue' },
  { n: 7, stage: 'Cut over', work: 'Both models resident — warm the new, drain the old', risk: 'Peak VRAM contention exactly during the transition' },
  { n: 8, stage: 'Retire', work: 'Reclaim capacity, decommission the predecessor', risk: 'Retiring before rollback confidence exists' },
  { n: 9, stage: 'Roll back', work: 'The path you need and hope not to use', risk: 'Discovering it was never tested' }
]

function RefreshCycle() {
  return (
    <section className="rc">
      <div className="rc-head">
        <span className="rc-eyebrow">Out of scope — a preview</span>
        <h3>The ten blocks are for one model. Now do it again every quarter.</h3>
        <p>
          Serving at scale is not deploying a model, it is <b>succeeding a model</b>.
          Competitive open releases arrive every few weeks and standing still has a
          price, so most of the chain below block one gets re-derived per release —
          on hardware that is already carrying production traffic.
        </p>
      </div>
      <ol className="rc-loop">
        {REFRESH.map((r) => (
          <li key={r.n}>
            <span className="rc-n">{String(r.n).padStart(2, '0')}</span>
            <span className="rc-stage">{r.stage}</span>
            <span className="rc-work">{r.work}</span>
            <span className="rc-risk">{r.risk}</span>
          </li>
        ))}
      </ol>
      <div className="rc-foot">
        <p>
          <b>Three things make the cycle harder than the chain.</b> The layers must be
          re-derived rather than reused — a new checkpoint invalidates most of the work
          below the weights. The transition happens under load, with two models resident
          at the moment memory is most contended. And quality is not portable: prompts,
          tool schemas and eval suites are tuned to one model's behaviour, so a model
          that is better on public benchmarks can be worse on your task until that work
          is redone.
        </p>
        <p className="rc-punch">
          A provider runs this cycle once and amortises it across every customer. You
          run it in full, alone, at whatever cadence you can sustain — and that cadence
          becomes a capability ceiling rather than a scheduling preference.
        </p>
      </div>
    </section>
  )
}

export default function Chain({ feed, servingPrecision }) {
  const [open, setOpen] = useState('weights')
  const models = useMemo(() => pricedModels(feed), [feed])

  return (
    <>
      <DemoMyth />

      <section className="panel chain-intro">
        <h2>Weights are one block in a chain of ten.</h2>
        <p className="lead">
          Source code was never the product — compilers, CI, deploys, observability and
          on-call were. We gave that discipline a name and learned to budget for it. Model
          serving is the same shape at the same stage, and still mostly nameless. Open
          weights hand you block one.
        </p>
        <p className="muted">
          Click any block to open it. The detail is the argument: everyone nods at
          “serving is hard”, far fewer can say what continuous batching does, or why a
          cache decides how many people you can serve at once.
        </p>
        <div className="chain-count">
          <span className="cc-num">1</span>
          <span className="cc-of">of 10 blocks is open</span>
          <span className="cc-bar" aria-hidden="true">
            {BLOCKS.map((b) => <i key={b.id} className={b.id === 'weights' ? 'on' : ''} />)}
          </span>
        </div>
      </section>

      <div className="chain">
        {BLOCKS.map((b, i) => {
          const isOpen = open === b.id
          return (
            <div className={'cblock' + (isOpen ? ' open' : '') + (b.tag ? ' t-' + b.tag : '')} key={b.id}>
              <button
                className="cblock-head"
                aria-expanded={isOpen}
                onClick={() => setOpen(isOpen ? null : b.id)}
              >
                <span className="cb-n">{String(i + 1).padStart(2, '0')}</span>
                <span className="cb-main">
                  <span className="cb-name">
                    {b.name}
                    {b.tag && <span className={'cb-tag ' + b.tag}>{b.tag}</span>}
                  </span>
                  <span className="cb-line">{b.line}</span>
                </span>
                <span className="cb-ev">
                  <b>{b.evidence}</b>
                  <em>{b.evidenceNote}</em>
                </span>
                <span className="cb-chev" aria-hidden="true">{isOpen ? '−' : '+'}</span>
              </button>

              {isOpen && (
                <div className="cblock-body">
                  <div className="cb-col">
                    <h4>What the work is</h4>
                    <p>{b.what}</p>
                  </div>
                  <div className="cb-col">
                    <h4>Why it decides the cost</h4>
                    <p>{b.why}</p>
                  </div>
                  <div className="cb-split">
                    <div className="cb-side inherit">
                      <h4>Call an API and you inherit</h4>
                      <p>{b.inherit}</p>
                    </div>
                    <div className="cb-side own">
                      <h4>Self-host and you own</h4>
                      <p>{b.own}</p>
                    </div>
                  </div>
                  {b.live === 'tpt' && <TptTable models={models} />}
                </div>
              )}
            </div>
          )
        })}

        <div className="cblock terminal">
          <span className="cb-n">→</span>
          <span className="cb-main">
            <span className="cb-name">Tokens</span>
            <span className="cb-line">at a price per million — which is what the calculator prices.</span>
          </span>
        </div>
      </div>

      <RefreshCycle />
    </>
  )
}

// The parallelism block earns a live table, because this is the one number a
// reader can act on immediately: how many GPUs one replica needs just to fit.
function TptTable({ models }) {
  const gpu = GPUS.find((g) => g.id === 'h100')
  const picks = ['qwen3-30b-a3b', 'gemma4-31b', 'llama-70b', 'gpt-oss-120b', 'deepseek-v3']
    .map((id) => models.find((m) => m.id === id))
    .filter(Boolean)

  return (
    <div className="cb-live">
      <h4>GPUs one replica needs, just to fit</h4>
      <div className="tpt">
        {picks.map((m) => {
          // Headline the precision the model is actually SERVED at; keep fp16
          // alongside as the unquantised reference rather than as the claim.
          const served = servingPrecisionFor(m, servingPrecision?.[m.id])
          const nGpu = gpusNeeded(m, gpu, served.id)
          const fp16 = gpusNeeded(m, gpu, 'fp16')
          return (
            <div className="tpt-row" key={m.id}>
              <span className="tpt-name">{m.label}</span>
              <span className="tpt-vram">{vramNeed(m, served.id)}GB at {served.id}</span>
              <span className={'tpt-val' + (nGpu === 1 ? ' good' : nGpu >= 8 ? ' bad' : '')}>
                {nGpu}× H100
              </span>
              <span className="tpt-alt">{fp16 > nGpu ? `${fp16}× at fp16 (reference)` : 'same at fp16'}</span>
            </div>
          )
        })}
      </div>
      <p className="cb-live-note">
        An H100 holds 80GB, and what has to fit is not just the weights — it is the
        weights plus the KV cache for every request in flight. That is why the same
        model needs a different number of cards at different context lengths and
        concurrencies, and why precision is not a config flag: halving the bytes per
        parameter moves you across a boundary that decides the whole cost structure.
      </p>
    </div>
  )
}
