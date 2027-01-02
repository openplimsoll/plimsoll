# Conditional throughput uncertainty at the fleet boundary (issue #19)

**Evidence grade: derived; throughput remains published.** Analysis on 2026-12-31.
Inputs are the committed paper pins (model/GPU prices 2026-10-01, provider
snapshot 2026-11-29), the benchmark table in
[`throughput.js`](../client/src/throughput.js), and the two contributed sweeps
in [`data/benchmarks/`](../data/benchmarks/). No new hardware measurement, feed
refresh, cost-model refit or paper edit was performed.

## What can actually be propagated?

The three proposed sources of variation answer different questions.

| Source | Derived observation | What it supports |
|---|---|---|
| Apparent fit residuals in paper Table 3 | Five non-identity, same-harness, non-large-MoE rows give observed/predicted ratios 0.72514–1.08452 | A conditional sensitivity envelope, not a coverage interval |
| Two Qwen3-0.6B sweeps, normalized within each card at concurrency 32 | Concurrency 1: 0.0910 and 0.0943; concurrency 8: 0.4814 and 0.5226; concurrency 32: 1 by definition | Relative operating-point shape for this model and the tested cards only |
| Provider spread (paper §13) | 12–619 tok/s under heterogeneous deployments | Cross-deployment variation; not a bound on aggregate self-host throughput |

The apparent-residual set is the Table 3 convention, not an independent test set:
the A100/H200/B200 comparisons inform the bandwidth exponent, and the
Gemma/Mistral rows inform the active-parameter fit. Most anchors share one
published source, so resampling them would produce misleading confidence.
DeepSeek V3 is a declared large-MoE blind spot (observed/predicted ≈0.200);
the cross-harness Llama 3.1 row has observed/predicted ≈0.082. These are not
quietly pooled with the other rows or discarded as impossible. This scenario
does not bound those deployments. It also does not bound cards below the
anchored bandwidth range.

The two single-card sweeps measured a 10.6–11.0× span, but both are the same
small model from one operator on non-catalogue cards with concurrency 1/8/32,
not the catalogue's fitted concurrency 256. Their normalized shape cannot
supply an absolute throughput multiplier for an arbitrary model at concurrency
256. The provider observations likewise measure heterogeneous user-facing
token rates rather than replica aggregate tokens/s at a matched workload.
Neither justifies multiplying the apparent-residual envelope by another
factor. We therefore recommend **not** showing a universal statistical
confidence interval on the four cost figures yet.

## Propagate a scenario through integer fleet sizing, not division

Let (W) be the decode-equivalent peak tokens/min, (T) the fitted replica
tokens/min and (s>0) an explicitly chosen realized/fitted throughput scale.
The present model has no replica-width term in its throughput expression.
At fixed fleet-wide concurrency (C) and context, this gives

```
r(s) = max(1, ceil(W / (s*T)))
c(s) = ceil(C / r(s))
g(s) = GPUsNeeded(model, precision, context, c(s))
N(s) = ceil(HA * r(s) * g(s))
```

The first replica boundary is (s=W/T); all later boundaries are (W/(kT)).
Within each open interval the integer fleet and fixed monthly cost are constant.
API cost and monthly billable volume are unchanged. Break-even duty follows
the same cost step; the sustained-volume break-even is reported only where it
fits the capacity of that particular scenario. Capacity changes linearly in
(s) on a plateau, which makes reachability an additional condition even when
monthly cost is constant.

Concurrency is held once per fleet (C), not once per replica. Increasing
replica count reduces every replica's share of the fixed concurrency and
therefore can reduce its GPU width. The count rises while the width falls;
their integer product (r(s)g(s)) need not be monotone. The same mechanism is
documented in [paper §6.1](from-free-weights-to-reliable-tokens.md#61-where-this-weakness-binds-and-where-it-does-not)
and [PR #125](https://github.com/openplimsoll/plimsoll/pull/125): Table 9's
Llama 3.3 70B first boundary adds one GPU, not an entire second three-GPU
replica. The 34 stress-grid witnesses below generalize that conditional
mechanism, not a measured property of deployed hardware. The proposed analysis enumerates all
replica boundaries and one interior point of each plateau, and checks the
capacity limits on both sides. This is exact under the current no-width
throughput assumption, not a general prediction about tensor parallelism.
The implementation explicitly checks equal positive aggregate replica
throughput at widths 1 and 2 before computing the boundary and throws if
they disagree. This is a regression tripwire for the current width-free
model, not a proof that two equal points imply a globally flat future fit.
Any later width-dependent throughput term requires revisiting the
enumeration.
This method holds demand, context, concurrency, HA and economics fixed within
each scenario; it does not solve the distinct queueing problem where
concurrency itself depends on service time.

## Results on the published workload

Use the exact Table 1 configuration at 200,000 requests/day, 2,000 input/500
output tokens and peakiness 3, including the paper's default concurrency
256 and H100. The numerical interval below merely evaluates the conditional
apparent-residual scenario (s=0.72514)–(1.08452) (derived, not a predictive
confidence interval).

| Model | First one-replica boundary (requests/day) | Fitted GPUs | Scenario GPUs | Loaded $/1M, fitted | Scenario $/1M |
|---|---:|---:|---:|---:|---:|
| Qwen3 30B-A3B | 320,914 | 1 | 1–1 | 0.323 | 0.323–0.323 |
| Gemma 4 31B | 251,127 | 2 | 2–2 | 0.416 | 0.416–0.416 |
| Llama 3.3 70B | 230,543 | 3 | 3–4 | 0.509 | 0.509–0.601 |
| gpt-oss-120b | 455,285 | 2 | 2–2 | 0.416 | 0.416–0.416 |
| DeepSeek V3.2* | 246,505 | 11 | 11–22 | 1.252 | 1.252–2.273 |

*DeepSeek is shown only to illustrate the model's conditional arithmetic;
the evidence does not support this envelope as its throughput range.
A single replica is not necessarily a single GPU. Gemma and gpt-oss have
flat cost at their first replica boundary because the width shrinks when
the replica count grows.

A decision-changing example exists near Qwen3's boundary. At 336,960
requests/day (105% of the boundary, same workload), one GPU costs $0.192/1M;
two GPUs cost $0.247/1M. The pinned API rate is $0.196/1M. Cost crosses parity
when the scenario crosses the (s=1.05) replica boundary. This is not a claim
that any particular throughput scale is probable; it explains why validating
throughput near fleet transitions is more decision-relevant than collecting
another far-from-boundary point.

## Why using only the endpoints is unsafe

A deterministic stress grid used all 55 catalogue models on H100, at
concurrency 256/512/1024/2048 and 0.5/1/2/4/8 million requests/day
(1,100 configurations; derived, selected for stress coverage, not a deployment
sample). Under the same conditional envelope, **34 configurations** had an
interior monthly-cost extremum outside the two endpoint values.

Example: Qwen3-235B, fp8, a million requests/day, concurrency 1024. As (s)
increases, the fleet changes from 6×4 = 24 GPUs to 5×5 = 25 GPUs to 4×5 = 20
GPUs. The two endpoint costs are $36,884.69 and $31,312.24 per month, but the
interior costs $38,277.80. An endpoint-only method understates the upper cost
by $1,393.11. This is an implication of the current model's KV sharing and
integer width, not measured evidence of real-world nonmonotonicity. A
uniform reciprocal-throughput cost correction cannot represent these cases.

## Reproduce and test

```sh
node scripts/throughput-sensitivity.mjs > /tmp/throughput-sensitivity.json
node --test test/throughput-scenarios.test.js
npm test
```

The script outputs the source ratios, normalized sweep values, input dates,
Table 1 scenario results including duty and volume parity near the boundary,
and witnesses from the stress grid. The tests independently compute the
replica count, width and rental bill and check dense-grid containment across
all catalogue models. Default multiplier 1 leaves the existing golden
paper transcript unchanged. No feed data or generated snapshots are committed.

To earn a defensible prediction interval, collect controlled repeated runs
across catalogue architectures, cards, precision, context, concurrency and
replica counts, matching the intended workload; reserve complete deployments
for validation rather than treating in-fit rows as independent. The first
measurements should span the fleet boundaries and paired latency objectives,
so the uncertainty can be tied to a real decision rather than assigned
uniformly to every cost.
