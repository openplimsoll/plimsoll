# From Free Weights to Reliable Tokens

### The ten layers of open-model inference, and the discipline forming around them

**Hariprasad Sudharshan** · October 2026 · Working paper · [open-model deployment calculator](https://plimsoll.onrender.com) · [source on GitHub](https://github.com/openplimsoll/plimsoll)

---

![The serving chain: a weight checkpoint enters at the left; nine further layers — precision, KV cache, batching, execution, parallelism, fleet, reliability, utilisation and surface — stand between it and a billable token. Only the first arrives in the download.](figures/figure1-serving-chain.svg)

**Figure 1: The serving chain.** A checkpoint is one of ten cost-bearing responsibilities between a published weight file and a token you can bill for. Layers 2–8 and 10 are engineering and can be hired, bought or adopted from open source. Layer 9, utilisation, is a property of serving many uncorrelated tenants rather than of competence, and cannot be fully replicated inside one workload boundary. Priced across five models, bare compute is cheaper than renting in every case; the premium is created by layers 7 and 9. Varying only the shape of the workload — chat, RAG, agentic, coding, reasoning, batch — moves the answer further than changing the model does.

---

## Abstract

**Getting from free weights to reliable token generation is the real work, and most of the field takes it for granted.**

When a laboratory publishes model weights, the difficult part is treated as complete. It is not. A weight file is an artefact; a served token is a system. Between them lies a body of work that has no name, no place on an organisation chart, and no budget line — which is precisely why it goes unpriced, and why organisations discover it as a schedule overrun rather than as a line item.

This paper contributes a **decomposition of that work into ten layers**, together with an inclusion test, a cost attribution, and an argument about which layers an enterprise can acquire and which it cannot. Exactly one of the ten arrives in the download.

The paper is accompanied by an **open-source deployment calculator** ([plimsoll.onrender.com](https://plimsoll.onrender.com), source at [github.com/openplimsoll/plimsoll](https://github.com/openplimsoll/plimsoll)) that a team can use to plan the deployment of an open model before committing to it. Given a model and a workload, it sizes the GPU fleet required, prices each layer against live public feeds, and reports whether self-hosting or renting is cheaper at that volume — with the break-even, and with every input graded by provenance.

The decomposition makes three things visible that a single cost ratio conceals.

**The layers are not equally acquirable.** Nine can be downloaded, bought, built or hired. One — utilisation — is structural: it is a property of serving many uncorrelated tenants, and no amount of engineering substitutes for it. That distinction, rather than the headline multiple, is what should drive a build-versus-rent decision.

**The cost does not sit where the discussion looks.** Priced across five representative models, bare compute runs **0.07× to 0.48×** the neocloud rate — in every case the silicon is cheaper than renting. Fully loaded, the same fleets run **1.7× to 3.0×**. The premium is created almost entirely by the operational layers, not by hardware.

**There is no universal break-even.** Holding the model, the hardware and the token volume constant and varying only the *shape* of the workload — chat, RAG, agentic, coding, reasoning, batch — moves the answer from **1.7× to 3.9×**. Workload shape moves the result more than model choice does, because it determines the prefill-to-decode ratio, how much prefix is reusable, and how many requests are in flight holding KV cache. *This range was published as 1.7× to 6.0×; the upper bound is withdrawn and the reason is recorded in §5.1.*

The decomposition also explains a common and expensive failure. A laptop demonstration exercises one layer of ten and measures latency for a single user; a production bill is set by throughput for many. These are different quantities, and the demonstration measures the one that does not scale.

**A closing argument, offered as argument rather than evidence.** The same shape has occurred before. Cloud made raw compute a commodity and did not thereby remove operational work; it relocated and enlarged it, and the discipline that formed around it acquired a name, job titles, tooling categories, metrics and a market. Open weights are the same move applied to the model. Section 12 sets the parallel out and argues that inference serving is early in becoming a vertical of its own — not because the argument is proven here, but because the decomposition makes the shape of it legible.

Sections 5 to 8 present evidence, each attached to the layer it concerns. Section 9 sketches what changes when the same hardware must serve a *succession* of models rather than one — a cycle rather than a chain, and out of scope here. Section 13 sets out what a provider discloses and what a local operation should therefore instrument.

Every table is regenerated from the calculator's model by a committed script against pinned snapshots. Appendix A documents every input with its source and confidence grade; Appendix B documents every derived quantity with its assumptions; Appendix C proposes a vocabulary for the work described.

**Disclosure.** No funding, no sponsorship, and no commercial relationship with any provider named here. The author is employed by a vendor operating in a space adjacent to this paper's subject matter; that employer does not fund this work, direct it, review it, or see it before publication, no confidential information from that role is used here, and all of it was done independently and on personal time. This paragraph previously omitted the employment, which the repository's `GOVERNANCE.md` had disclosed since it was written — an inconsistency that put the weaker statement in the archived artefact and the fuller one in the file fewer readers open. The paper argues for renting inference, which is a vendor-shaped conclusion; every figure can be regenerated from the public repository, whose history records each correction made to the paper, including those that moved against its own argument.

**Keywords:** large language models · inference serving · open weights · total cost of ownership · GPU economics · tensor parallelism · quantisation · capacity planning

---

## 1. One layer ships. Ten are required.

Each time a laboratory publishes weights, discussion moves from frontier to open as though the difficult part had shipped. What shipped is the weights.

The field has been here before. In 2008 we had source code and believed we had a product. It took most of a decade to name the missing work *DevOps*, and only after it was named did organisations budget for it, hire for it, or place it on a chart. Model serving is at that stage now: universally practised by those who do it, and largely invisible to those who buy it.

Naming is not a cosmetic act. An unnamed cost is not a cheap cost; it is a cost that arrives late, in a different quarter, attributed to something else.

There is a further pattern worth stating early, because it recurs throughout this paper. **Making the raw input free does not remove the work built on top of it — it relocates the work and usually enlarges it.** Free operating systems did not reduce the labour of running servers; they moved it from procurement into operations and grew it into a profession. Commodity compute did not reduce the labour of running services; it moved it from the data centre into software and grew it into two professions. Free model weights follow the same shape, and the ten layers below are what the work moved into.

---

## 2. The decomposition

### 2.1 Inclusion test

A layer belongs in this decomposition if it satisfies all three conditions:

1. **Necessary.** A production service cannot omit it. Skipping it does not degrade a deployment; it prevents one.
2. **Absent from the download.** The checkpoint does not contain it and no licence grants it.
3. **Cost-bearing and measurable.** Performing it poorly rather than well changes cost or capacity by an observable factor.

The third condition is what prevents this becoming a list of everything. Prompt engineering fails it — real work, but not a serving cost. Model quality fails the second. Purchasing hardware fails the first in the rental case.

**Boundaries that are open to argument.** Precision and KV cache both concern memory and could be merged; they are kept apart because they are owned by different people and fail differently — precision failures are quality regressions, KV failures are capacity ceilings. Fleet and reliability could be combined into a single operations layer; they are separated because fleet is a capacity decision taken before launch and reliability is a continuous obligation after it. A reviewer preferring eight layers, or twelve, would not be wrong. The claim is that these ten partition the work, not that the partition is unique.

### 2.2 The ten layers

| # | Layer | In the download | What it determines |
|---|---|---|---|
| 1 | **Weights** | **Yes** | Capability |
| 2 | Precision | No | How many GPUs one replica requires |
| 3 | KV cache | No | The concurrency ceiling |
| 4 | Batching and scheduling | No | Cost per token, by roughly 100× |
| 5 | Execution engine | No | Throughput, by roughly 2× per framework generation |
| 6 | Parallelism | No | Whether the model fits — not how fast it runs |
| 7 | Fleet | No | What is paid for capacity that is not in use |
| 8 | Reliability | No | Whether the service stays available |
| 9 | **Utilisation** | No — **and not fully replicable** | The largest single term in most cost gaps |
| 10 | Surface | No | Whether anything can call it |

---

**Layer 1 — Weights.** *The only open layer.*
Several hundred gigabytes of floating-point parameters under a permissive licence. This is what is announced, celebrated and debated on release day. It is genuinely free, genuinely permissive, and genuinely the smallest item in this list.
**Rented:** identical — a provider serves the checkpoint you would otherwise download. **Owned:** nothing to do; this layer is solved.

**Layer 2 — Precision.** *Quantisation, calibration, conversion.*
Converting fp16 weights to fp8 or fp4 so they read faster and occupy less memory; calibrating against real data so the reduced numeric range preserves behaviour; converting into the format the serving engine expects.
*Why it resists:* the throughput gain is a configuration flag; preserving model quality is the skill. Precision also moves a model across the memory boundary that determines how many GPUs are required at all.
**Evidence, and a dispute.** fp8 approximately 2.0×, fp4 approximately 3.0× throughput on identical hardware [2] — these are the ratios this tool fits, and they come from one published run. A practitioner text puts the realised gain far lower: halving precision doubles the arithmetic available in theory, but "working with quantized data does introduce overhead, so it's not linearly twice as fast to go from 16 to 8 bits. In practice, quantization down a single level of precision generally offers 30 to 50 percent better performance for LLMs" [18, p. 120], with a further deduction for the block scale factors microscaling formats must store [18, p. 124]. If that is right, this tool overstates the fp8 gain by roughly a third and the fp4 gain by more. The two sources are not reconciled here, and §6's unrun experiment would settle it; both figures are reported so a reader can see the spread rather than inherit one of them. Precision changes required fleet size for **17 of 55** catalogue models relative to evaluating everything at fp16 (§8).
**Rented:** providers select and validate a precision per model. **Owned:** you select, you calibrate, and you own the quality regression.

**Layer 3 — KV cache.** *The memory that determines concurrency.*
Every token every active user has sent remains resident in GPU memory and grows with each generated token. Paged allocation, block reuse across shared prefixes, eviction policy, and offload to host memory under pressure.
*Why it resists:* naive allocation wastes most of it. Real requests use 20–30% of what is reserved, leaving 70–80% of the most expensive memory in the building idle.
*How it is modelled.* KV bytes per token is computed from the attention architecture — `2 × layers × kv_heads × head_dim × bytes` for grouped-query attention, and a compressed per-layer latent for multi-head latent attention. The difference is large enough to reorder a fleet: at fp8, Llama 3.3 70B holds **320 KB per token** while DeepSeek V3.2, ten times its parameter count, holds **69 KB** because MLA caches a latent rather than per-head keys and values.
**Evidence:** 70–80% waste under naive allocation; correcting it yielded 2–4× throughput at equivalent latency [1]. In this tool's own sizing, KV runs from 2% to 65% of replica VRAM at the benchmark context depending on attention architecture, and becomes the dominant term as context grows.
**Rented:** solved by someone else, and re-solved as context windows grow. **Owned:** the concurrency ceiling, and therefore cost per token, is set here.

**Layer 4 — Batching and scheduling.** *Where cost per token is decided.*
Continuous batching so a completed sequence frees its slot immediately; chunked prefill so a single long prompt does not stall the decodes behind it; admission control for saturation.
*Why it resists:* cost per token is not a property of hardware. It is a property of how many users are active concurrently.
**Evidence:** sweeping batch size from 1 to 256 on identical hardware moves cost per million tokens by approximately **100×** [2].
*What this layer has become.* Batch size is no longer the whole question. A modern scheduler decides which work runs where and when under competing objectives — prefill against decode, long context against short, time-to-first-token against inter-token latency, cached against uncached, interactive against batch. The useful measure is therefore **goodput**: tokens delivered *within* the latency objective, rather than tokens delivered. A fleet producing more tokens while missing its time-to-first-token target can be economically worse than a slower one that meets it. This tool models throughput, not goodput, and has no latency term — a limitation stated in §10.
**Rented:** a provider batches your traffic alongside everyone else's, so capacity stays full. **Owned:** you batch against your own traffic only; thin traffic yields small batches and high unit cost.

**Layer 5 — Execution engine.** *Graph capture, kernels, attention implementation, speculative decoding.*
Attention implementations that never materialise the full matrix, fused matrix multiplication, CUDA graphs to remove per-step launch overhead, and speculative decoding that spends inexpensive compute to recover expensive latency.
*Why it resists:* this is the fastest-moving layer, so the cost is not implementation but continuous re-implementation. It is named for the engine rather than for kernels because the span is wider than kernel selection — graph capture, attention implementation, sampling, and speculative decoding, which changes the algorithmic execution path rather than optimising a fixed one.
**Evidence:** vLLM delivered 2.7× throughput over its own preceding minor version [4].
**Rented:** upstream improvements arrive as a lower price, with no migration. **Owned:** you upgrade, re-benchmark and re-validate, or fall behind.

**Layer 6 — Parallelism.** *The counterintuitive layer.*
Tensor parallelism to divide a model across GPUs, pipeline parallelism across stages, expert parallelism for mixture-of-experts architectures, and the collective communication that reassembles them on every layer.
*Why it resists:* the *minimum* GPU count is a memory-fit calculation, and above that minimum the decision is a performance one this tool does not model. Dividing a model across devices does make per-user decode faster — tensor parallelism shares the cost of reading weights across GPUs, and decode is bandwidth-bound — but aggregate tokens per second scale sub-linearly with it, and serving materially more traffic still means another full replica. See §6, where the claim is examined, found to be a modelling assumption rather than a measurement, and narrowed against [18].
**Rented:** the provider amortises the parallelism cost across all customers. **Owned:** you bear it alone.

**Layer 7 — Fleet.** *Replicas, autoscaling, routing.*
Because throughput scales by replica rather than by width: warm pools so cold starts do not reach users, autoscaling against a demand curve, load balancing, model swapping, and capacity planning.
*Why it resists:* every replica is a complete copy of the hardware bill, and capacity is provisioned for peak but paid for continuously.
**Evidence:** idle capacity is routinely the largest single term in the cost gap (§5).
**Rented:** elastic; payment is per token and idle time is free. **Owned:** fixed; capacity is sized for the busiest hour and paid for during the quietest.

**Layer 8 — Reliability.** *Health, drain, failover.*
Health checks that detect a wedged GPU, graceful drain, rolling upgrades that do not sever in-flight token streams, and failover when a node fails mid-generation.
*Why it resists:* streaming makes this harder than conventional web serving. A request that has already delivered 200 tokens to a user cannot simply be retried.
**Evidence:** observed 30-minute uptime across 163 reporting provider-endpoints ranges from **87% to 100%** [6], with a median of 100%. This figure has **moved against the claim it was cited for.** A previous snapshot of the same feed showed a 27%–100% range, which read as strong evidence that operational competence varies widely among organisations doing this professionally; one quarter later the floor has risen by sixty points. Either the market has tightened or the earlier floor was a transient outage caught in a weekly sample — this feed cannot distinguish them, and the honest reading is that **short-window uptime is too volatile to carry the argument**. The one-day series is steadier and still shows non-uniformity (§13.1: 16% of endpoints below 99%, p10 of 98.3%), but the strong form of the variance claim no longer has the support it was given here.

The durable part of the argument does not rest on provider uptime at all. The hardware itself fails often enough to plan for: Meta's Llama training run saw roughly **one unexpected interruption per 50,000 GPU-hours**, against which "running a single node of eight GPUs for inference for an entire year is over 70,000 GPU-hours" [18, p. 196]. A single-replica deployment is therefore more likely than not to be interrupted within a year, which is why availability costs a spare rather than a procedure. This tool defaults to no redundancy, and §10 records that as a way in which it understates the self-host side.
**Rented:** someone else carries the pager. **Owned:** you carry the pager.

**Layer 9 — Utilisation.** *The layer that cannot be fully replicated.*
A provider pools demand across thousands of unrelated customers whose peaks do not coincide, keeping hardware near capacity. A single organisation pools across one customer: itself.
*Why it resists:* this is the only layer here that is not primarily an engineering problem. It is a structural property of multi-tenancy.

The strong form of this claim — that it *cannot be acquired* — is too absolute, and it is withdrawn. A large enterprise can recover part of the advantage by consolidating applications onto one platform, multiplexing models, shifting batch work into troughs, and scheduling opportunistically. What it cannot do is reproduce **demand that is uncorrelated with its own**. Its applications peak together, because they serve the same business on the same working day. So the defensible statement is: *utilisation cannot be fully replicated by engineering within a single workload boundary.* Review found the illustration this section previously used to be wrong, and the correction is more interesting than the claim. Batch work pays no *temporal* idleness — it runs flat at 100% duty — and still realises only 27% fleet utilisation, because GPUs are integers and a replica is rarely full. **Removing the duty-cycle penalty does not remove the idle capacity.** Utilisation has two independent sources, and a self-hoster who solves the schedulable one still owns the granular one.
**Evidence:** the dominant term in the loaded-versus-floor gap (§5).
**Rented:** their utilisation, which will exceed yours. **Owned:** your duty cycle; idle time is yours and it is expensive.

**Layer 10 — Surface.** *The interface nobody budgets.*
An OpenAI-compatible endpoint, token streaming, structured output, tool calling, rate limits, quotas, usage metering, billing, key issuance and rotation.
*Why it resists:* invisible until it must be built, at which point it is a quarter of engineering that produces no model quality.
**Rented:** included, and compatible with what existing code already calls. **Owned:** built and maintained indefinitely.

*A one-page version of this decomposition — ten questions, a rent/own column and the four keys of §12.4 — is at [`docs/serving-chain-canvas.md`](serving-chain-canvas.md), served at `/canvas.md`. It is CC BY 4.0 and is meant to be filled in without reading this paper.*

### 2.3 Inherited, mutable, structural

Acquirability answers *can we get this*. It does not answer *what does having it commit us to*, and for a build-versus-buy decision that second question decides more. A third classification, applied to the same ten layers:

| Class | Layers | What it means |
|---|---|---|
| **Inherited** | 1, and the architecture constraints inside 3 and 6 | Fixed by the checkpoint you selected. You cannot change a model's attention design or its parameter count; you can only choose a different model. Decided once, at selection, and expensive to get wrong. |
| **Mutable** | 2, 4, 5, 7, 8, 10 | Must be actively maintained, and degrade if they are not. Every one of them moves — engines ship monthly, traffic shifts, quantisation must be re-validated per checkpoint. |
| **Structural** | 9 | Cannot be changed at all, by anyone, at any budget. |

![The ten layers in a row, coloured by class: layer 1 and the architecture constraints inside layers 3 and 6 are inherited; layers 2, 4, 5, 7, 8 and 10 are mutable; layer 9 is structural.](figures/figure-layer-classes.svg)

**Figure 2: What each layer commits you to.** The ten layers of Figure 1, classified by what holding them costs. An inherited layer costs a decision, a structural layer costs a multiple that cannot be removed, and a mutable layer costs a person, continuously. Six of the ten are mutable, which is why staffing rather than hardware is the standing commitment of self-hosting.

**The mutable class is where the salary line lives, and that is the point.** An inherited layer costs a decision. A structural layer costs a multiple you cannot remove. A mutable layer costs *a person, continuously* — and it is the only class that does.

This matters more than it first appears, because **the mutable layers are precisely the ones requiring the scarcest input in the system.** GPUs can be bought on a credit card, at a published price, with lead times you can plan around. The expertise to keep six mutable layers current — to re-quantise a new checkpoint without losing quality, to tune a scheduler against real traffic, to re-qualify an engine version, to carry the pager for a streaming service — cannot. It is a labour market, it is thin, and it does not respond to procurement.

That reframes what the cost decomposition is actually showing. Staffing is not one line item among several; it is the price of holding six layers in a *maintained* state, in a market where the input is rationed. An organisation choosing to self-host is not primarily buying hardware. It is committing to a standing capability in a scarce discipline, indefinitely, and the hardware is the cheap part.

It also explains why the refresh cycle of §9 is where the real exposure sits. A refresh does not touch the inherited layers or the structural one. It re-derives **all six mutable layers at once**, on a fleet already carrying traffic. The cadence an organisation can sustain is therefore a direct function of how much of that scarce expertise it holds — which is why §12.4 proposes *time to adopt* as a key, and why it measures the organisation rather than the model.

### 2.4 Two consequences

**Eight of these you can buy. One you cannot.** Layers 2 to 8 and 10 are engineering. They can be hired, purchased, or adopted from open source, and the open serving stack is closing them rapidly [1][4]. A well-funded team that decides to be good at them will become good at them.

Layer 9 is different in kind. **Utilisation is a property of whose demand you serve, not of how well you serve it.** A provider's tenants peak at different hours for unrelated reasons; an enterprise's applications peak together, because they serve the same business on the same working day. That is not an engineering deficit and no amount of engineering closes it — a well-run single-tenant fleet still loses this layer to an indifferently-run multi-tenant one.

It can be *partially* recovered by consolidating applications onto one platform, multiplexing models, and shifting schedulable work into troughs. It cannot be fully recovered, because what is missing is demand that is uncorrelated with your own, and that is not something you can procure. Any analysis treating build-versus-rent as a purely engineering comparison has assumed exactly this away.

**This is why the cost gap survives good engineering.** Section 5 shows bare compute is generally cheaper than renting; the premium is created by layers 7 and 9. Layers 2 to 6 and 10 can be out-engineered. Single tenancy cannot.

---

## 3. What the decomposition explains: demonstration, evaluation, deployment

A release triggers three activities that are routinely discussed as one. The decomposition separates them by how many layers each exercises, which is why their measurements are not transferable.

| | **Demonstration** | **Evaluation** | **Deployment** |
|---|---|---|---|
| Layers exercised | **1 of 10** | 2–3 of 10 | **10 of 10** |
| Question | Does it run? | Is it sufficient for our task? | Can we serve it at our load? |
| Concurrency | 1 | 1–8 | Hundreds |
| Quantity measured | Latency, single user | Task quality | **Throughput, many users**; p95; availability |
| Timescale | Hours | Weeks | Quarters |
| Indicative cost | Negligible | Tens to hundreds of dollars | Six to seven figures annually |
| Decision it supports | Whether to evaluate | **Model selection** | **Architecture and budget** |
| Decision it cannot support | Anything concerning cost | Anything concerning scale | — |

![Three rows of ten cells. A demonstration fills one cell, an evaluation two to three, and a deployment all ten.](figures/figure-layers-exercised.svg)

**Figure 3: A demonstration exercises one layer of ten.** The three activities a release triggers, by how much of the serving chain each one tests. A result obtained in one row does not transfer to another: a demonstration cannot support a cost decision, and an evaluation cannot support a scale decision.

The gap between the first column and the third is qualitative before it is quantitative. A demonstration measures how quickly a model responds to one user, exercising layer 1 and part of layer 2. A production bill is determined by layers 3, 4, 7 and 9 acting together, and by the concurrency the demonstration never had.

Single-stream decode is bandwidth-bound: one user's tokens are limited by how fast the weights can be read, and no amount of spare compute helps. Aggregate serving is throughput-bound and improves with batching by roughly two orders of magnitude on identical hardware [2]. **The two are different quantities, and the demonstration measures the one that does not scale.**

*Earlier drafts of this paper attached a specific multiple to that comparison. It has been withdrawn: the two figures came from different models at different batch sizes, which makes the ratio an illustration rather than a measurement. The distinction between the columns stands without it, and a controlled experiment would be needed to put a number on it.*

---

## 4. Method and provenance

Fifteen data layers, each graded by how directly a claim traces to a record. Appendix A gives the complete table with sources and limitations.

| Grade | Definition | Count |
|---|---|---|
| **measured** | An experiment this project ran on hardware it rented, with the artefact published | 0 |
| **observed** | Retrieved from a dated feed; the exact record can be cited | 4 |
| **derived** | Computed from a dated feed; the method is published | 3 |
| **published** | A figure from a named third party, not machine-retrieved | 6 |
| **estimate** | Author's judgement; the weakest class, flagged wherever it appears | 2 |

The rule enforced throughout: layers graded `estimate` are judgement and are marked as such wherever they appear. They are not presented as measurements.

The economic model rests on a single asymmetry. Self-hosting is a **fixed** cost — capacity is provisioned for peak and paid for continuously. An API is **variable** — payment is per token and idle time is free. The deciding variable is therefore the duty cycle, and `duty = 1 / peak-to-average ratio` exactly (Appendix B-1).

---

## 5. Evidence for layers 7 and 9: the cost is not the silicon

At 200,000 requests per day of 2,000 input and 500 output tokens, business-hours traffic (33% duty cycle), H100 hardware, 36-month amortisation, priced at the precision providers actually serve:

| Model | Served at | Replica GPUs | Fleet | Bare compute | Loaded |
|---|---|---|---|---|---|
| Qwen3 30B-A3B | fp8 | 1 | 1 | **0.07×** | 1.7× |
| gpt-oss-120b | int4 | 2 | 2 | **0.08×** | 1.7× |
| Gemma 4 31B | fp8 | 2 | 2 | **0.19×** | 2.2× |
| Llama 3.3 70B | fp8 | 3 | 3 | **0.25×** | 2.1× |
| DeepSeek V3.2 | fp8 | 11 | 11 | **0.48×** | 3.0× |

*Regenerate with `npm run paper:figures`. Prices [5] as of 2026-10-01; GPU rental [7]; serving precision [6].*

**Bare compute** is the GPU line alone at full utilisation, with no personnel, overhead or idle time. **Loaded** is the amount actually payable.

*A caveat on the int4 row.* One model above — gpt-oss-120b — is priced at the integer precision its providers most commonly serve. That is what the feed observes, but it is not a recommendation: integer formats "are not suitable for quality-sensitive workloads due to their lack of dynamic range" [18, p. 124], and the production standard for quantisation is "zero perceptible quality loss" measured against the original precision [18, p. 128]. This tool prices throughput and memory; it does not price the quality a precision costs, and a reader choosing a serving precision from this table alone would be using it for something it does not measure.

![For each of five models, two points on a scale of multiples of the API price: bare compute, below 1.0 in every case, and fully loaded cost, above 1.0 in every case.](figures/figure-bare-vs-loaded.svg)

**Figure 4: The silicon is cheap; the gap is operational.** Bare compute and fully loaded self-host cost for the five models in the table above, as multiples of the neocloud API price. Every bare-compute point lies left of parity and every loaded point lies right of it. The distance between the two is not hardware: it is capacity provisioned for peak and idle off-peak (layer 7), and demand a single tenant cannot pool (layer 9). Generated from the table above by `scripts/make-paper-charts.mjs`.

The distinction is not academic, because compute-only figures are what circulate. A costing published while this paper was in revision prices gpt-oss-120b at **$0.12 per million output tokens** on an A100 at full utilisation, and states plainly that its costs are compute-only [17]. That is a floor, computed carefully and labelled honestly. Set beside an API list price it still answers a different question from the one a buyer is asking, and the gap between the two columns above is the answer to the other one.

For every model in the table the silicon is cheaper than renting — between two and fourteen times cheaper. The premium is created almost entirely by layer 7, capacity provisioned for peak and paid for during quiet hours, and layer 9, the pooled demand a single tenant cannot reproduce. A provider is not winning on kernel quality. It is winning on having thousands of tenants whose peaks do not coincide.

This is the central empirical claim, and it is what the decomposition predicts: cost concentrates in the layers that are operational and structural, not in those that are technical.

### 5.1 There is no universal break-even

The table above answers one workload. Reporting a single break-even from a single workload implies a universality the data does not support, so this section varies the workload shape while holding everything else fixed — same model, same precision, same hardware, and the **same 500 million billable tokens per day** in every row.

| Workload | Context | Prefix reuse | Concurrency | Work per billable token | Fleet | Bound by | $/1M | vs API |
|---|---|---|---|---|---|---|---|---|
| Interactive chat | 2,000 | 20% | 138 | 0.34 | 3 | VRAM | $0.51 | **2.0×** |
| Batch / offline | 3,000 | 25% | 39 | 0.26 | 2 | VRAM | $0.42 | **1.7×** |
| RAG / search | 8,000 | 35% | 31 | 0.12 | 3 | VRAM | $0.51 | **2.4×** |
| Agentic / tool loops | 16,000 | 70% | 23 | 0.08 | 3 | VRAM | $0.51 | **2.4×** |
| Coding assistant | 12,000 | 50% | 77 | 0.20 | 5 | VRAM | $0.69 | **3.0×** |
| Reasoning / long generation | 6,000 | 15% | 351 | 0.75 | 12 | throughput | $1.34 | **3.9×** |

*Llama 3.3 70B at fp8. Shapes are illustrative defaults, not measurements of anyone's traffic; every field is editable in the tool. The Concurrency column is the whole fleet's — see the correction below for where it is held. The "bound by" column says which layer chose each fleet — §6.1 explains why that distinction changes how much the throughput model's weakness matters, and the one row it sizes is also the most expensive.*

**A correction to the reasoning row, and to the spread it set.** Earlier versions of this table reported the reasoning row at **twenty GPUs, $2.09 and 6.0×**, and the headline spread as **1.7× to 6.0×, 3.5-fold**. Those figures are withdrawn. Concurrency here is a *fleet-wide* quantity — how many requests are in flight across the deployment at peak — but the model handed the full figure to **every replica** when sizing its KV cache, and then multiplied by the replica count. The reasoning row is the only published row that needs more than one replica, so it is the only one that shows it: it provisioned 1,380 GB of KV cache for a workload whose peak KV is 690 GB, exactly twice, and bought ten GPUs twice over. A request is in flight on one replica and its cache is held once. Sized that way the row is twelve GPUs at $1.34 and **3.9×**, and the spread is **1.7× to 3.9×, 2.2-fold**. The error inflated the most expensive shape, so it made the case against self-hosting look stronger than the model supports — and the §5.1 finding survives it, which is the only reason the correction is cheap. One figure outside this table moves with it, in the generated transcript rather than on these pages: Llama 3.3 70B at **fp16**, the unquantised reference printed beside §5's Table 1, falls from 4.05× to 3.28×. Same mechanism, a different two-replica fleet. No row of Table 1 itself moves, because at served precision each of them fits in one replica — which is exactly why this survived as long as it did.

![Horizontal bars of self-host cost as a multiple of the API price for six workload shapes, rising from 1.7 for batch work to 3.9 for reasoning.](figures/figure-workload-shape.svg)

**Figure 5: There is no universal break-even.** The same model, hardware and daily token volume, priced for six workload shapes. Batch work, the one shape that still fits a two-GPU fleet, sits at 1.7×; chat, RAG and agentic traffic need three GPUs, coding five, and reasoning twelve, because long generations hold many requests in flight at once. Generated from the table above by `npm run paper:charts`, and regenerated with this correction, so the plot no longer carries the withdrawn twenty-GPU reasoning bar. *The PDF renderings are rebuilt on their own cadence and lag the markdown.*

**Shape moves the answer from 1.7× to 3.9× — a 2.2-fold spread, and more than model choice does.** Three mechanisms drive it, and none of them was represented in earlier drafts of the model.

*Prefill is cheap; decode is not.* Prefill processes a prompt in parallel and is compute-bound; decode emits one token at a time and is bandwidth-bound. The "work per billable token" column is the decode-equivalent load a fleet actually carries. A RAG request that is 94% prompt costs a fraction of a reasoning request of the same token count that is 73% generation.

*Prefix reuse is available to both sides, but probably not equally.* An agent resending a system prompt and conversation history every turn is not re-prefilling it if the serving stack keeps the prefix — a flag in vLLM or SGLang. Earlier drafts credited caching only to the API side, which was a one-sided ledger; this draft corrected that, and the correction now looks to have overshot. Hit rate is not a property of the workload alone. It depends on the KV allocation surviving eviction pressure, on routing a returning conversation back to the replica that holds its prefix — "your routing logic needs to be updated to account for that" [18, p. 140] — and on caches not being lost "when nodes cycle or are spun down during autoscaling" [18, p. 141]. A fleet with many replicas, cache-aware routing and a global cache holds a prefix better than two replicas that scale to zero overnight. The model applies one reuse figure to both sides, which is simple and is very likely generous to the self-hoster; no source quantifies the gap.

*Concurrency, not context length, drives KV.* Long-context workloads look alarming and are not, at fixed volume: 500 million tokens per day delivered in 12,600-token agentic requests is roughly 23 requests in flight, where the same volume in 1,400-token chat turns is 138. Reasoning is the expensive shape precisely because it is decode-dominated **and** holds 351 slow generations open simultaneously — across the fleet, 176 to each of its two replicas, which is what each replica buys memory for.

**The practical consequence.** "Should we self-host?" has no answer that survives the removal of "for what workload." A reasoning product and a RAG product on the same model and the same hardware sit 1.6× apart, and a decision taken on the wrong shape's arithmetic is wrong by more than most of the levers anyone argues about.

### 5.2 Why shape moves cost non-linearly

The 2.2× spread in §5.1 is not a modelling artefact, and it is not a smooth response either. Writing the cost out closed-form shows why.

Per request, let `i` be input tokens, `o` output tokens, `r` the reusable prefix share, `s` the prefill discount, and `C` the context resident per active request. Globally, let `T` be billable tokens per day, `R` the peak-to-average ratio, `P` the per-stream decode rate, `k` the KV bytes per token, `W` weight gigabytes, `V` GPU memory, `τ` replica throughput, `c` the cost per GPU-month and `F` fixed monthly cost.

```
work per billable token   w = [ o + i(1−r)/s ] / (i + o)
concurrency at peak       N = T·R·o / ( 86400·P·(i+o) )
replicas for throughput   ρ = ⌈ T·R·w / (1440·60·τ) ⌉
VRAM per replica          M = W + k·C·⌈N/ρ⌉/10⁹ + overhead(W)
GPUs per replica          g = ⌈ M / V ⌉
cost per 1M tokens        $ = [ c·g·ρ + F ] · 10⁶ / (30·T)
```

**This listing previously read `M = W + k·C·N/10⁹` and put `ρ` last.** `N` is the concurrency of the whole fleet, so writing it into the memory of *one* replica and then multiplying the GPU count by `ρ` charged the same requests' cache ρ times over — the error §5.1 records, in the form that encoded it. The order matters as much as the term: `ρ` is computed first because it can be, and it can be because `τ` carries no GPU-count term (§6). That makes the system a fixed point that settles in one step rather than a circular definition. If a future throughput model gives `τ` a dependence on `g`, the two equations become genuinely mutual and must be solved as such; the implementation iterates for that reason and keeps the largest `ρ` it sees if it does not settle, which is the direction that does not under-provision.

Four properties follow, and they compose.

**Concurrency is divided; memory is not replicated.** `⌈N/ρ⌉` says a replica holds its share of the requests in flight, not all of them. The division is a perfect-balance assumption, and real routing skews; a replica receiving more than its share needs more memory than this gives it (A-4b in the assumption register). It also has a ceiling the model does not enforce: a replica cannot serve more streams than its own decode rate sustains, `τ/P`. That constraint is not imposed, and across the catalogue it is not reached. `N` and `ρ` are derived from the same peak token rate, which gives `N/ρ ≤ (τ/P)·o/[(i+o)·w]`, and the second factor is at most one — it reaches one only where the prompt is entirely reused prefix and no prefill work remains. Sweeping every model, GPU, shape and volume in the catalogue, the closest any configuration comes is 99.6% of the ceiling. It is nonetheless *unenforced* rather than satisfied by construction, and a change to either derivation could breach it silently.

**The work terms are ratios, not sums.** Both `w` and `N` have the form `o/(i+o)`. Doubling a prompt does not double the work; it moves along a curve whose slope depends on where you already are. This alone makes the response non-linear.

**Two ceiling functions sit in the middle of it.** `g` and `ρ` are integer-valued, so cost is **piecewise constant in the fleet** and jumps at boundaries. Within a step the marginal cost of one more token of context is exactly zero. At the boundary it is a whole GPU — or, for the replica ceiling, an entire additional copy of the model. The derivative is zero almost everywhere and undefined on a measure-zero set, which is the precise way of saying *free until it is a cliff*.

**The two ceilings are driven by different variables.** `g` is set by memory — context and concurrency — while `ρ` is set by throughput. A workload is therefore either memory-bound or throughput-bound, and which one binds determines which inputs matter at all.

**The consequence, measured.** Taking Llama 3.3 70B at fp8 and 200,000 requests a day, and changing only the resident context so the operating point sits at different places within the same step:

| Input, +10% | Elasticity mid-step (4% consumed) | Elasticity near the edge (84% consumed) |
|---|---|---|
| Resident context | **0.00** | **1.76** |
| Peakiness | **0.00** | **1.76** |
| Generation length | −0.21 | **1.55** |
| Daily volume | **−1.00** | **+0.76** |
| Prompt length | −0.81 | −0.81 |

*Elasticity is `∂ln(cost)/∂ln(input)`, measured by one-sided perturbation. A one-sided measure is used deliberately: because of the ceilings, "what if this grows" and "what if this shrinks" have different answers, and averaging them would conceal the asymmetry.*

![Cost per million tokens plotted against resident context: a staircase of flat runs separated by vertical risers, each riser adding one GPU per replica. Two operating points are marked — one mid-step where the elasticity of context is zero, one near a riser where it is 1.76.](figures/figure2-piecewise-cost.svg)

**Figure 6: The staircase.** Self-host cost against resident context, holding model, hardware, volume and concurrency fixed. Cost is flat along each run — the marginal token of context is free — and jumps at each riser, where the replica gains a GPU. The two marked points are the same configuration at different distances from the next boundary: at 2,500 tokens the elasticity of context is 0.00 and of volume −1.00; at 4,500 tokens they are 1.76 and +0.76. Generated by `scripts/make-figure2.mjs` from the model itself, not drawn.

Two readings deserve attention.

*The same input has an elasticity of zero and an elasticity near 1.8, on the same model and the same hardware.* Nothing changed but the distance to the next memory boundary. Any statement of the form "context costs X" is therefore incomplete without stating where in the step you are standing.

*Volume changes sign.* Mid-step, elasticity is exactly −1: fixed cost spread over more tokens, the classic amortisation result, and the argument every self-hosting business case is built on. Near the edge it is **+0.76**, because more volume raises concurrency, which raises KV, which buys a GPU. **Growth makes you cheaper until it makes you more expensive**, and the transition is abrupt rather than gradual.

The prompt-length row is the exception that confirms the mechanism: it is −0.81 in both columns, because longer prompts raise billable tokens faster than they raise decode-equivalent work, and that effect is smooth and does not touch either ceiling.

**What this is useful for.** At any operating point a team is either mid-step, where context and concurrency are free and should be spent, or near an edge, where a small change in workload shape buys a large change in fleet. The distinction is computable in advance rather than discoverable in a bill, and the calculator reports it: at the configuration above, the next GPU per replica arrives at **4,912 tokens of resident context** or **191 concurrent requests**, whichever comes first.

*A correction to the four figures in this subsection.* Earlier versions reported the boundary at 4,590 tokens or 178 concurrent requests, and the two step positions as 11% and 96% consumed. The routine that locates the boundary was solving `total = (fixed + KV) · (1 + fragmentation)`, which is not the equation §6 builds: fragmentation is charged to weights, workspace and collective buffers and **not** to the paged KV cache, so the replica is `total = fixed · (1 + fragmentation) + KV`. Inverting the wrong one charged fragmentation to the very KV it was solving for, understating the KV budget by 7% of its own answer — 10.2 GB on this three-card replica — and placing every cliff earlier than the model it was inverting would have put it. The elasticities themselves are unaffected: they are measured by perturbing the cost model, which was never wrong. What moves is where in the step those two operating points stand, and how far the edge is.

The same routine also sized its replica from the whole fleet's `N` rather than `⌈N/ρ⌉`, the error §5.1 records, and now takes the per-replica share from the cost model instead of deriving its own. That correction moves nothing in this subsection, because the configuration above is a single replica and the two quantities are then the same number; it moves the cliff view for any fleet larger than one, where the boundary was being reported ρ times too close.

---

## 6. Evidence for layer 6: parallelism buys capacity, not speed

The most counterintuitive layer, and the paper's least well-evidenced claim.

| Model | Active | GPUs | Total tokens/s |
|---|---|---|---|
| Qwen3 30B-A3B | 3B | 1 | 3,900 |
| Gemma 4 31B | 31B | 1 | 3,100 |
| Mistral Small 24B | 24B | 2 | 3,400 |
| Llama 3.3 70B | 70B | 8 | 2,800 |

*Published vLLM benchmarks, 256 concurrent requests, 512 input / 512 output [2].*

Eight GPUs do not deliver eight times the tokens. Tensor-parallel decode pays collective communication on every layer, and that cost offsets the bandwidth added.

**A correction, and a narrowing.** Earlier versions of this paper summarised the layer as "divided to make it *fit*, not to make it *fast*." That framing is wrong, and an inference-engineering text published since states the mechanism plainly: tensor parallelism "works by splitting apart each layer of the model … For each layer, the expense of reading from weights memory and executing matrix multiplication is shared across the GPUs" (p. 144), so "increasing Tensor Parallelism improves TPS on a per-user basis" (p. 145) [18]. Decode is bandwidth-bound; dividing the weight read across cards aggregates bandwidth, and the forward pass genuinely gets faster.

What survives is narrower, and depends on a distinction this paper already draws in §3. The same source routes *aggregate* throughput gains to a different mechanism — "Tensor Parallelism is generally best for low-latency model inference within a single node, while Expert Parallelism improves throughput for MoE LLMs" (p. 143) — and its per-user TPS is a latency metric in its own vocabulary, which distinguishes *perceived* from *total* tokens per second (p. 35). So the claim that aggregate tokens per second do not scale with tensor-parallel degree is not refuted by that passage. The claim that parallelism exists only to make a model fit is.

Two consequences for this tool, both against it. The same source notes that beyond the minimum "you want to use more than the minimum number of GPUs required to enable larger KV caches and unlock better per-user latency" (p. 143), and that KV cache "often takes up 80 percent or more of the remaining VRAM after weights" (p. 142). More GPUs therefore buy KV headroom, which buys concurrency, which buys aggregate throughput — a second-order channel this model has no term for and which makes it understated at high tensor-parallel degree. And under disaggregation a single deployment runs two different degrees at once, "the compute-bound prefill engine requires a lower TP than the memory-bound decode engine" (p. 149), which a single global throughput figure cannot represent at all.

**The weaknesses in this evidence, stated directly.**

- **The anchors are confounded by construction.** Model size and GPU count vary together. No anchor varies GPU count while holding model and precision fixed, which is the only experiment that tests the claim.
- **A constant fits nearly as well.** A flat 3,275 tokens/s scores 1.11 geometric-mean error; the two-parameter fit scores 1.02. Two free parameters purchase eight percentage points across four observations.
- **An independent costing puts the level about four times higher.** Ornn Data prices gpt-oss-120b at $0.12 per million output tokens on an A100 at full utilisation and $0.27 on an H100 [17]; the same model on this tool's throughput model and GPU feed is $0.029 and $0.060. The *ranking* agrees — both make the A100 cheaper per output token for a 5.1B-active model, by 2.3× against 2.1× — so the disagreement is one of level rather than of mechanism, and the level is throughput. Their figures are drawn from several third-party serving setups and one of their rows is declared an estimate, so this is not a controlled comparison. It is, however, the only external check available on a model other than Llama, and it points the same way as the batch-size caveat above: this tool's throughput is optimistic.
- **The single same-model comparison available contradicts the claim, and it is the excluded row.** Llama 3.1 70B at fp8 on one H100: 460 tokens/s observed [3] against 5,603 predicted — a **12.2× discrepancy**. The harness and batch-size confound is genuine but does not account for a factor of twelve.

**The fit, fully accounted:**

| Points | n | Geometric-mean error |
|---|---|---|
| Fit points (algebraic identities, not predictions) | 4 | 1.000× |
| **Genuinely held out**, excluding the declared large-MoE blind spot | **5** | **1.099×** |
| Held out, including it | 6 | 1.414× |
| Excluded: large mixture-of-experts | 1 | 4.99× |
| Excluded: cross-harness, batch 64, single GPU | 1 | **12.18×** |

**Resolution.** One model, one precision, tensor-parallel degrees of 1, 2, 4 and 8, on identical hardware at a fixed batch size, with interconnect topology recorded. Approximately five dollars of rented H100 time.

### 6.1 Where this weakness binds, and where it does not

If throughput is the least-evidenced layer in this paper, how much of the headline rests on it? The question has a checkable answer, and the answer is narrower than the weaknesses above imply.

A fleet here is `replicas × GPUs per replica`, and the two factors come from different layers. VRAM fit sets the width of a replica; the throughput model sets how many replicas peak demand needs. The product does not say which one moved, and the calculator and this paper both reported the product alone. At the configuration this paper publishes, it is the first: **every row of Table 1 runs a single replica.** The fleet is the number of cards the weights and their KV cache have to occupy, and not one card more.

| Requests/day | Fleet | GPUs per replica | Replicas | Bound by |
|---|---|---|---|---|
| **200,000** | **3** | **3** | **1** | **VRAM** |
| 400,000 | 4 | 2 | 2 | throughput |
| 1,000,000 | 10 | 2 | 5 | throughput |
| 2,000,000 | 18 | 2 | 9 | throughput |

*Llama 3.3 70B at fp8, at this paper's own workload shape scaled by volume and the serving context Table 1 uses throughout — **1,024 tokens of context, 256 concurrent requests across the fleet**. Both of those set the VRAM floor, so the boundary below is a figure about this serving assumption as much as about throughput. The regime changes at **230,543 requests a day**, 1.15× the published volume. Generated as Table 9 by `scripts/paper-figures.mjs`.*

**On the floor, error in the throughput layer is one-sided.** A fleet sitting on its VRAM floor cannot shrink. If the hardware delivers more tokens per second than this model predicts, the published fleet does not change, because three cards is already the fewest that will hold the replica — the generated table shows the fleet flat at 3 for a throughput model ten times better. Only a shortfall costs anything, and it has to exceed the **15.3%** of headroom on that one replica before a second appears.

*Crossing the boundary costs one card, not three.* That is worth stating because the obvious reading — a second replica means a second copy of everything — is what the model itself encoded until the correction in §5.1, and it is why the withdrawn reasoning row read twenty GPUs. The 256 concurrent requests are the *fleet's*, so two replicas each hold 128, and a replica holding half the KV cache fits in two cards instead of three. The fleet goes from 3 GPUs to 4 at 230,543 requests a day, and the per-replica width in the table above falls from 3 to 2 as soon as the second replica appears. Width and count move in opposite directions, which blunts the step the boundary was expected to produce.

That direction matters, because it is the direction this paper already suspects. The Ornn comparison above and the batch-size caveat in §10 both argue that this tool's throughput is optimistic rather than pessimistic. An optimistic throughput model, in this regime, makes the published self-host cost too *low* and therefore the gap against the neocloud too *small*. The headline understates its own argument rather than inflating it.

**Above the boundary the ordering inverts.** At a million requests a day the fleet is five replicas, throughput sets all of it, and the same model error passes through in both directions at roughly one for one. A reader at that volume is relying on the weakest input in this work; a reader at the published volume is not.

**This is an addition, not a retraction.** No claim in §5, §6 or §10 is withdrawn and no published figure moves. What was missing was the distinction itself: a reader could not tell, from a fleet size, whether the layer this paper calls its weakest was behind it. The constraint is now reported wherever the fleet size is — as Table 9 in the generated transcript, as `selfHost.boundBy` on `/api/decide`, and beside the fleet figure in the calculator — so it is read rather than inferred from two numbers that happen to be equal.

Three qualifications, so this is not read as more than it is. It is a property of **this** model's arithmetic, not an independent finding about serving: it says where the paper's own weakest input is load-bearing, and it would say something different under a cost model that sized fleets differently. The boundary moves with the workload shape, because context length and concurrency drive KV and therefore the VRAM floor — §5.2's reasoning-heavy shape is throughput-bound at the same token volume where the chat shape is not, which the workload table of §5.1 shows (the transcript names the constraint in both). And a floored fleet is not a *cheap* fleet: it is the regime in which capacity is bought and left idle, which is §5.1's subject, not a reprieve from it.

**Replica sizing.** Earlier drafts sized a replica as `params × bytes-per-param × 1.3` — a flat 30% allowance for KV cache and activations. That constant read no context length, no concurrency and no attention architecture; it was wrong at this tool's own anchor configuration, wrong by an order of magnitude at the context lengths the catalogue advertises, and — because it scaled with *weight* bytes — it perversely shrank the KV budget when a model was quantised.

It is replaced by an explicit decomposition:

```
VRAM = weights + KV + workspace + collective buffers + fragmentation
KV   = 2 × layers × kv_heads × head_dim × bytes × context × concurrency
```

with a compressed per-layer latent substituted for multi-head latent attention. Only the last three terms remain assumptions (8%, 4% and 7%, stated in Appendix B-2); weights and KV are now arithmetic on published architecture parameters.

| Model | Weights | KV | Other | Total | Old `×1.3` |
|---|---|---|---|---|---|
| Qwen3 30B-A3B | 30 GB | 26 GB | 5 GB | **60 GB** | 39 GB |
| gpt-oss-120b | 59 GB | 19 GB | 12 GB | **89 GB** | 76 GB |
| Llama 3.3 70B | 70 GB | 86 GB | 14 GB | **170 GB** | 91 GB |
| Gemma 4 31B | 31 GB | 69 GB | 6 GB | **106 GB** | 40 GB |
| DeepSeek V3.2 | 671 GB | 18 GB | 133 GB | **823 GB** | 872 GB |

*At 1,024-token context and 256 concurrent requests — the configuration the throughput anchors were measured at, so sizing and throughput now describe the same machine.*

![Stacked bars showing each model's replica memory split into weights, KV cache and assumed allowances. KV cache ranges from 2% of the footprint for DeepSeek V3.2 to 65% for Gemma 4 31B.](figures/figure-vram-decomposition.svg)

**Figure 7: Where a replica's memory goes.** Each bar is one replica's VRAM scaled to 100%. KV cache is 2% of DeepSeek V3.2's footprint and 65% of Gemma 4 31B's, although the first model has more than twenty times the parameters: the share is set by attention architecture, not by parameter count. Generated from the table above.

**This is where the decomposition earns its keep.** The old model could not distinguish these cases because context and architecture did not enter it. DeepSeek V3.2 carries **69 KB of KV per token** against Llama 3.3 70B's **320 KB**, despite ten times the parameters, because multi-head latent attention caches a compressed latent rather than per-head keys and values. Attention architecture is a first-order lever on serving cost, and a model that treats KV as a fixed fraction of weights is blind to every design decision a laboratory makes about it.

KV architecture is `published` for 16 of 55 catalogue models — parameters read from model cards — and estimated for the remaining 39, two of which have hand-entered parameters that are themselves declared estimates. Because it now drives fleet size directly, corrections to that table are the single cheapest useful contribution anyone can make to this work.

---

## 7. Evidence for layer 9: prices will not close the gap

If per-token prices were collapsing, the utilisation disadvantage would be temporary. They are not.

**Fixed basket** — the same 19 models present at both endpoints, 2025-01-13 to 2026-09-14:

| Index | 20-month total | Annualised |
|---|---|---|
| Carli (arithmetic mean of price relatives) | 0.923× | 0.948×/yr |
| Jevons (geometric mean) — the standard choice [9] | 0.725× | **0.807×/yr** |
| Median relative | 1.000× | 1.000×/yr |

The Carli index carries documented upward bias and fails the time-reversal test [9], and this basket has the distribution that maximises that bias: one model fell tenfold and a second by a factor of five, and both are bounded below by zero under an arithmetic mean, while two doubled and are unbounded above. Jevons is the appropriate estimator and gives −19% annually.

**What holds under all three estimators: nothing resembling a tenfold annual decline.** That the widely-repeated figure is wrong is the finding; its precise magnitude is not.

**Cheapest available** fell from $0.100 to $0.050 per million input tokens, approximately 34% annually. Almost all of that movement is a single step in September 2025, after which the figure sat at $0.040 for eleven months. It then *rose* to $0.050 in the final month — not because anything became more expensive, but because the model holding the minimum left the feed. A minimum over a changing set is not monotone, and the earlier claim that it was non-increasing by construction was wrong. It should be read as a direction rather than a rate.

Prices fall because cheaper models continue to arrive, not because a chosen model becomes cheaper. An organisation committed to one model will not see the API side drift away from it. An organisation that re-platforms quarterly captures the faster rate — and re-platforming is engineering work that is rarely costed. Section 9 addresses that work directly.

**A limitation that may be decisive for the magnitude.** The basket is fixed in model identity but not in sampling frame. Provider observations within it grew from 46 to 162. Models that gained threefold or more in provider count show a geometric-mean relative of 0.491 (n=7); those with stable provider counts, 0.911 (n=12). The series therefore sorts partly on how many inexpensive listings entered each median window. A corrected treatment requires provider fixed effects, which have not been implemented.

---

## 8. Evidence for layer 2, and what matters on release day

**Dispersion exceeds every modelling choice in this paper.** The same open weights list from **$0.08 to $2.31** per million input tokens across 33 listings from 26 providers (GLM-5.2); Llama 3.3 70B ranges from $0.10 to $1.04 across 11 listings from 10 providers. Provider selection moves the result more than fleet sizing, precision and duty cycle combined. Part of that dispersion is layer 2 itself: providers serve the same model at fp4 through fp16, so an inexpensive listing may be a heavily quantised one.

**What matters when a laboratory ships weights**, ranked by effect on enterprise cost:

1. **Whether it fits one device at its served precision.** The largest single lever, and generally absent from launch coverage. **20 of 55 models (36%)** fit a single H100 — down from 49% before the memory model of §6 counted KV cache, which is itself an argument for counting it.
2. **Whether the laboratory shipped quantisation-aware weights.** Layer 2, pre-solved by the party best placed to validate it. Precision changes fleet size for **17 of 55** models.

*A worked example, and a caveat this paper previously stated too confidently.* gpt-oss-120b ships MXFP4 and was engineered to fit a single 80GB card. At its served precision this tool sizes it at 78 GB of weights and KV — comfortably inside — and then adds assumed workspace, collective and fragmentation allowances that carry it past 80 and onto a second card. The model was designed around a boundary that three of our own unsourced constants decide. Two further architectural features it relies on, sliding-window attention and the resulting KV saving, are not represented at all (Appendix B-3). An independent costing reports it served on a single 80 GB A100 at MXFP4 [17] — the configuration the model was designed for, and the one this tool declines to produce. **Read this row as evidence that our assumptions are load-bearing, not as evidence about the model**, and read the single-card deployment as evidence that the three allowances are too generous rather than merely uncertain.

3. **How quickly providers adopt it.** For most enterprises the realistic price is what a neocloud charges, not what self-hosting costs. **6 of 55** models have no live provider match, meaning openness implies self-hosting by default and payment for all ten layers.
4. **Licence terms.** Binary, and determines whether the remaining analysis occurs.
5. **KV-cache architecture** (layer 3). Grouped-query, multi-head latent and hybrid designs set concurrency per device. This tool prices it (§6), but from architecture parameters that are `published` for 16 of 55 models and estimated for the remaining 39 — priced, and for most of the catalogue priced on an estimate.

**Less consequential than coverage implies:** headline parameter count, where VRAM at the served precision is the operative figure; small benchmark differentials, which fall below the resolution of most procurement decisions; and laptop demonstrations, for the reasons in §3.

*A negative result, reported because it was tested:* whether models with few providers carry systematically worse prices. Median input price by provider depth is $0.900, $0.300, $0.193 and $0.200 across depth bands of 1, 2–3, 4–8 and 9 or more providers — non-monotonic and confounded by capability tier. No relationship is supported.

**The reading for an enterprise.** Open weights change *from whom you may buy* considerably more than they change *what it costs*. The download removes lock-in and licence risk. It does not remove layers 2 through 10.

---

## 9. Beyond a single model: the refresh cycle

*Out of scope for this paper, and summarised here because the omission is material.*

The ten layers describe what it takes to deploy **one** model. An organisation serving models at scale does not do this once. Competitive open releases arrive every few weeks, and not adopting them is itself a cost: capability and price-performance both move, so a fleet frozen on a nine-month-old checkpoint is paying an opportunity premium that compounds quietly.

The consequence is that the ten layers are not paid once. They are paid **once per model per refresh**, on hardware that is simultaneously serving production traffic. That is a different shape of problem — a cycle rather than a chain — and it is harder for three reasons.

**The layers must be re-derived, not reused.** A new checkpoint invalidates most of the work below layer 1. Precision must be re-quantised and re-calibrated. Throughput must be re-benchmarked on your hardware, because published figures will not match your batch profile. Replica sizing changes, often discontinuously, when a parameter count crosses a device boundary. Kernel and engine versions must be re-qualified together.

**The transition happens under load.** Steps between qualification and cutover occur on a fleet already serving users. Two models must be resident simultaneously, or capacity must be temporarily doubled, at exactly the moment VRAM is most contended. Shadow evaluation consumes capacity that is producing no revenue. A rollback path must exist and must be tested.

**Quality is not portable.** Prompts, tool schemas, output parsers and evaluation suites are tuned against a specific model's behaviour. A better model on public benchmarks can be worse on your task until that work is redone, and discovering this after cutover rather than before is the expensive ordering.

A first sketch of the loop, offered as a preliminary sketch rather than a result:

| Stage | Work | Principal risk |
|---|---|---|
| 1. Watch | Decide which releases merit evaluation | Evaluating everything; evaluating nothing |
| 2. Qualify | Task-level evaluation against the incumbent, not against benchmarks | Public benchmark gains that do not transfer |
| 3. Re-derive | Precision, calibration, engine and kernel configuration | Silent quality regression from quantisation |
| 4. Re-benchmark | Throughput, VRAM and concurrency on your hardware | Published figures assumed to transfer |
| 5. Re-size | Replica count and fleet shape at the new footprint | Discontinuity at a device boundary |
| 6. Shadow | Mirrored production traffic, no user impact | Capacity consumed without revenue |
| 7. Cut over | Both models resident; warm the new, drain the old | Peak VRAM contention during transition |
| 8. Retire | Reclaim capacity, decommission the predecessor | Retiring before rollback confidence exists |
| 9. Roll back | The path you require and hope not to use | Discovering it was never tested |

![Eight stages arranged clockwise in a ring — watch, qualify, re-derive, re-benchmark, re-size, shadow, cut over, retire — with a ninth, roll back, at the centre, connected to cut over by a dashed line.](figures/figure-refresh-cycle.svg)

**Figure 8: A cycle rather than a chain.** The nine stages of the table above. Stages 6 and 7 are highlighted because they run on a fleet that is already serving production traffic. A provider performs this cycle once and amortises it across every customer; a self-hosting organisation performs it alone, for every model it adopts.

Two observations follow, and both extend the paper's argument rather than qualifying it.

**Layer 9's advantage compounds in this dimension.** A provider performs this cycle once and amortises it across every customer; each customer performs it zero times and receives the result as a version bump. A self-hosting organisation performs it in full, alone, at whatever cadence it can sustain — and the cadence it can sustain becomes a capability ceiling rather than a scheduling preference.

**This is where a DevOps-shaped discipline is genuinely absent.** The ten layers describe a build. The refresh cycle describes an operating rhythm, and it lacks vocabulary, tooling and ownership in precisely the way deployment lacked them in 2008. Naming it properly, and pricing it, is the natural continuation of this work and is not attempted here.

---

## 10. Limitations

**Concerning the decomposition.** The partition is defensible but not unique; §2.1 identifies where boundaries are arguable. Orthogonality is asserted rather than demonstrated — precision and KV cache interact, and fleet and reliability share personnel. A stronger treatment would establish independence.

**Concerning the evidence.** The throughput data behind the model is second-hand: ten of eleven anchors originate from one published run [2], with five points genuinely held out. The parallelism claim is a modelling assumption. Throughput varies by approximately 100× with batch size and the model carries no batch term. Serving precision is observed for 18 of 55 models; 37 are not observed (2 from model cards, 35 from a release-generation heuristic).

*How much of this paper rests on that layer is now bounded rather than left open.* §6.1 shows that the configuration behind every row of Table 1 sits on its VRAM floor, where a throughput error can only run against this paper's own argument and has 15.3% of headroom before it moves the fleet at all — and that the fleet becomes throughput-bound above roughly 230,000 requests a day of this shape, where the same error passes through in both directions. The weakness is unchanged; what is new is knowing which readers it reaches.

*The batch-size gap now has a measurement attached, and it does not close the gap.* Two in-house sweeps of Qwen3-0.6B at fp16 under vLLM 0.34.0, on an RTX A4000 and an RTX 4060 Ti, give **11.0× and 10.6× respectively between concurrency 1 and 32** — and the two curves agree on *shape* to 4.7% while differing on *level* by 26.9%. That distinction is the useful part: the scaling behaves close to a property of the serving stack, the level like a property of the card, and this model represents neither. The cost of the span is also visible — 11× the throughput arrives with roughly 6× the time to first token (17 ms → 101 ms median, p99 332 ms).

Three caveats, each of which prevents this from being folded into the model. The sweeps stop at concurrency 32, so they do **not** test the ~100× figure, which spans a wider range; the curve was already saturating at 32, which makes that figure worth re-examining but leaves it unchallenged here. The model is far smaller than any in the catalogue and both cards are outside it, so the anchors do not transfer. And both runs are by one operator, so neither is `verified` under this project's own rule, which requires independent reproduction. The throughput layer therefore remains graded `published`, not `measured`. The runs are recorded with their costs and failures in the repository's measurement log.

**Concerning the memory model, which is new and therefore least tested.** KV is now computed rather than assumed, but the architecture parameters behind it are `published` for 16 of 55 models and estimated for the remaining 39 — and they now drive fleet size directly, so an error there is no longer cosmetic. Workspace, collective buffers and fragmentation remain assumed fractions. Concurrency is derived from arrival rate and an assumed 30 tokens/second per-stream decode rate. Earlier drafts claimed this was partially self-cancelling; **that claim is withdrawn** — concurrency is strictly proportional to 1/P, and halving the assumed rate moves cost by roughly 22% and replica VRAM by a third. It is a load-bearing assumption, not a robust one.

*And the memory model placed that concurrency wrongly, for as long as it has existed.* Every replica was sized to hold the **whole fleet's** concurrent requests, and the fleet then paid for one such replica per replica. §5.1 records the figures withdrawn. Three things about it are worth stating rather than fixing quietly. It was invisible in five of the six published rows, because a single-replica fleet makes the error identically zero — the published evidence was, in effect, selected against seeing it. It made self-hosting look **worse**, so it sat on the side of this paper's own conclusion, which is where an error is least likely to be chased. And it grew with scale: over-provisioning was proportional to the replica count and the replica count grows with demand, so the modelled GPU bill rose with the square of volume and the unit cost rose with it — the opposite of the economics every other part of this paper describes. The replacement divides the fleet's concurrency across its replicas and assumes that division is even, which is a new assumption, recorded in the assumption register as A-4b.

**Concerning what is still not modelled.** **Prefill/decode disaggregation** — separately sized pools with independent parallelism, connected by KV transfer — is now standard in vLLM, SGLang and TensorRT-LLM. This tool models the *phase asymmetry* (prefill is cheaper per token, applied as a single assumed scalar) but not the *architecture*, and disaggregation changes the achievable frontier rather than merely the accounting. The omission now has a stated bound rather than being open-ended: a practitioner text advises reaching for disaggregation "only when" traffic reaches roughly a hundred million to a billion tokens a day, the model is at least a hundred billion parameters, and the traffic is prefill-heavy, and warns that below those thresholds "you're likely wasting money on extra hardware for minimal performance gains" [18, p. 149]. Within that regime this model is silent about a technique that would change the answer; outside it, omitting the technique is the right call. No source quantifies the gain. **Goodput** — tokens delivered within a latency objective — is the measure a modern scheduler optimises; this tool measures throughput and has no time-to-first-token or inter-token-latency term at all, so it cannot distinguish a fleet that meets its objectives from one that misses them at the same token rate. Expert and attention-data parallelism are not represented. Speculative decoding is described in layer 5 and appears in no equation.

**Concerning the workload shapes.** The six shapes in §5.1 are illustrative defaults chosen to span the space, not measurements of any organisation's traffic. They are the right *axis* — the 2.2× spread across them is the finding — but the specific coordinates are assumptions.

**Concerning prices.** Published list prices only; negotiated rates, committed-use discounts and free tiers are excluded, all three favouring the buyer. The median is taken over feed keys rather than distinct providers, affecting 25 of 36 comparable models. GPU rental reflects community and spot supply without service guarantees [7], so every self-host figure is a lower bound. Some neocloud pricing is likely below cost, and public data does not distinguish a subsidised price from an efficient one.

**Concerning redundancy.** The default configuration provisions no spare capacity: a fleet sized exactly to peak demand, with nothing held back for a failed node. At roughly one interruption per 50,000 GPU-hours [18, p. 196], an eight-GPU node-year exceeds that threshold, so any deployment with an availability target needs a spare the default does not buy. Turning redundancy on roughly doubles the hardware line. Every self-host figure here should therefore be read as a lower bound on that axis too, alongside the GPU-price caveat above.

**Concerning scope.** A single axis is priced. Fine-tuning is not modelled. Multi-adapter serving — many LoRA adapters against one resident base model, which has no per-token API equivalent at any price and is a common reason to self-host — is not modelled. There is no latency objective, p95 or time-to-first-token. Prefix reuse is credited to both sides at one figure in the workload shapes of §5.1, which is very likely generous to the self-hoster, and to neither side in Table 1. Offline batch scheduling is absent on the self-host side while the API side receives batch discounts; on that axis the ledger is one-sided in favour of renting. The hardware set is NVIDIA-only. The capability tier is editorial. The refresh cycle of §9 is sketched, not priced.

---

## 11. Reproduction

```
git clone https://github.com/openplimsoll/plimsoll
npm install

npm run paper:figures             # regenerates every table in this paper
npm run paper:figures -- --live   # the same, against current feeds
npm run refresh:openrouter        # re-pull the provider snapshot behind §13
npm run refresh:snapshot          # refresh the offline price fallback
npm run refresh:history           # rebuild the 21-point price series from git
npm run refresh:paper             # re-pin the price feeds the tables are computed against
npm run paper:charts              # regenerate Figures 2-5, 7 and 8
npm run paper:pdf                 # typeset the paper
npm start                         # the calculator, with every input graded
```

`npm run paper:figures` prints the complete configuration before any table: workload, duty cycle, GPU price and basis, amortisation, staffing and overhead. Any discrepancy between a figure here and that script's output is an error in this paper.

- `scripts/paper-figures.mjs` — regenerates §5, §5.1, §6, §7, §8 and §13, including the VRAM decomposition and the workload table
- `server/paper-prices.json`, `server/paper-gpu-prices.json`, `server/paper-openrouter.json` — pinned feed state, re-pinned by `npm run refresh:paper`
- `server/price-history.json` and `backfill-history.js` — the price series and its recovery script
- `client/src/throughput.js` — benchmark anchors and fitted factors
- `GET /api/sources` — machine-readable form of Appendix A

---

## 12. A stack in the making

*This section is argument, not evidence. Nothing in it is measured, and it is placed after the limitations rather than before them so that no reader mistakes the two. It is included because the decomposition makes a shape visible, and describing that shape is more useful than pretending not to have noticed it.*

### 12.1 The pattern has run before, and there is a specific instance

Google published PageRank in 1998. The algorithm was the breakthrough and it is what the company is remembered for.

It is not what made the company durable. Serving that algorithm to the world required years of systems work that was never especially visible from outside — scheduling computation across enormous fleets, placing and replacing jobs as machines failed, keeping utilisation high enough that the economics worked at all. That work produced Borg, and Borg's lineage produced Kubernetes, which is now the substrate a large fraction of the industry runs on.

So the algorithm was the intellectual property. **The serving system was the moat.** And the serving system, not the algorithm, is what the rest of the industry eventually had to be given in order to catch up.

The same shape recurs whenever a valuable input becomes cheap. Compute became an API call around 2008, and the confident prediction — widely made, and wrong — was that operational work would shrink because the hard part had been outsourced. What happened instead is that the work moved. Provisioning collapsed and everything downstream of it expanded: deployment, configuration, monitoring, incident response, capacity planning. Within a decade that body of work had a name, then two, along with job titles that had not previously existed, an error-budget vocabulary that let engineers and executives negotiate in the same units, and a set of companies built entirely on operating other people's software reliably.

None of that existed because compute got expensive. It existed because **compute got cheap enough that the difficulty moved somewhere with no name.**

### 12.2 The same move, applied to the model

| | Cloud, roughly 2008–2015 | Open-model inference, from 2024 |
|---|---|---|
| What became free | Raw compute — a server is an API call | Model weights — a frontier-adjacent checkpoint is a download |
| The claim at the time | "You no longer need operations" | "You no longer need a model vendor" |
| What actually happened | Provisioning collapsed; everything downstream expanded | Training collapsed for the adopter; everything downstream expanded |
| Where the work went | Deploy, monitor, scale, on-call, capacity | The ten layers of §2 |
| How it was first described | "Just put it on a VM" | "Just run it on a GPU" |
| The measure that had to be invented | SLI, SLO, error budget | Goodput, time-to-first-token, inter-token latency |
| Vocabulary at the outset | None. Sysadmins improvising | None. Inference engineers improvising |
| What it became | DevOps, then SRE — titles, org charts, budget lines | *Not yet named* |

The rows are not analogies chosen for rhetorical effect. They describe the same mechanism: a commoditised input, a confident claim that the remaining work is small, and a decade of discovering it was not.

### 12.3 What that implies, if the pattern holds

Four things, stated as predictions so that they can be wrong.

**The work gets a name, and naming it changes the budget.** Nothing in this paper's ten layers is currently a line item in most organisations. Once named, it becomes something a finance function can approve and a hiring manager can requisition. That transition — from invisible engineering overhead to a budgeted discipline — is what happened to operations between 2008 and 2015, and it is the single change that most alters how open models are adopted.

**A metric vocabulary arrives before the tooling settles.** SRE's durable contribution was not any particular tool; it was the error budget, a unit in which an engineer and an executive could argue productively. Inference is mid-way through the same invention. Goodput — tokens delivered *within* a latency objective — is the strongest candidate, because it makes the trade-off between throughput and responsiveness negotiable instead of religious. This paper does not model it, which is a limitation and also an indication of how early this is.

**The refresh cycle becomes the centre of gravity.** Section 9 describes what happens when the same hardware must serve a succession of models. Deployment engineering was interesting until continuous delivery made the *cadence* the thing that mattered; the parallel here is that model succession, not model deployment, is where the durable discipline will sit. An organisation's sustainable refresh cadence becomes a capability ceiling rather than a scheduling preference.

**It becomes a market, and the buyer is not the person who reads the model card.** Serving stacks, KV-aware schedulers, routers and gateways, evaluation harnesses, refresh pipelines, observability specific to token streams — each is a product category that did not exist in a meaningful form three years ago. The cloud parallel suggests the eventual buyer is a platform organisation with its own budget, not the team that chose the model.

### 12.4 Four numbers a serving organisation should report

*Proposed, not validated. Two are computed by the accompanying tool; two are not, and the paper says which.*

If §12.2 is right that this work is becoming a discipline, the useful contribution is not a category label. **Naming a category without a measure produces job-advertisement vocabulary within a cycle.** MTTR outlived every methodology it was attached to because two organisations could compare it. DORA's four keys did the same for delivery. What the field lacks is not a name for inference work; it is a small set of numbers a serving organisation can report and be compared on.

| Key | The question | Status here |
|---|---|---|
| **Time to adopt** | How many days from a model shipping publicly to it serving our production traffic? | Not computable — a property of an organisation, not a workload |
| **Correlation tax** | How much capacity do we buy and idle per unit consumed? `(1/fleetUtil) − 1` | **Computed** |
| **Step headroom** | How much of the current fleet step is consumed before the next fit cliff? | **Computed** |
| **Goodput ratio** | What share of tokens arrive inside our latency objective? | **Not modelled** — this tool has no latency term (§10) |

Four questions that a single number cannot answer between them: *can we keep up, what does single tenancy cost us, how close are we to a cliff, and are we actually serving anyone well.*

**Time to adopt is the one to watch.** It is the direct analogue of DORA's lead time, and §9 argues it is where the durable discipline will sit — model succession rather than model deployment. An organisation that adopts a competitive release in three weeks and one that takes three quarters are not doing the same activity at different speeds; they have different capability ceilings, and the slower one's model choice is made for it by its own cadence.

**Goodput is included deliberately, despite being unmodelled here.** A set of keys that measured only cost would repeat the field's existing mistake — arguing about hardware while the question is whether anyone is being served well. A fleet with higher throughput that misses its time-to-first-token objective is economically worse than a slower one that meets it. This paper cannot compute that, states so in §10, and would rather propose the key it cannot fill than publish a set that is convenient.

**On not proposing a name for the discipline.** *ModelOps* is occupied — it has meant model lifecycle governance since roughly 2018 — and the industry has enough *-Ops* constructions that another would read as derivative rather than new. If the work described here becomes a profession it will be named by the people doing it, not by a paper about its economics. The contribution offered instead is the vocabulary in Appendix C and the four keys above: things that can be computed, disputed, and therefore adopted or discarded on merit.

### 12.5 What this paper claims, and what it does not

It does not claim to have measured any of the above. It claims something narrower and more defensible: **the decomposition in §2 is what the emerging discipline is a discipline *of*.** Ten cost-bearing responsibilities, one of which arrives in the download, one of which cannot be fully acquired at all, and all ten of which must be redone every time the model changes.

If the pattern holds, this decomposition is an early and incomplete map of a stack that does not yet have a settled name. If it does not hold, the layers remain what they already are — a way of pricing a decision that is currently made on intuition. Either way the useful move is the same one this paper has tried to make throughout: **name the work, price it, and say plainly which parts are measured and which are not.**

### 12.6 Related work

Two books cover adjacent ground. One has been read and is engaged with; the other has
not, and is only noted. The difference is deliberate, because characterising a book
one has not read is the failure the rest of this paper tries to avoid.

**Read, and it corrected this paper.** *Inference Engineering* (Kiely, Baseten Books,
2026) [18] is a practitioner's text on serving, and reading it moved three claims
here. It contradicted the framing of layer 6 outright — parallelism does make
per-user decode faster, and §6 now says so and narrows what it claims. It showed the
prefill discount in Appendix B-3c to be the wrong *shape* rather than merely an
imprecise value, since prefill attention scales with the square of input length while
decode is linear. And it converted the disaggregation omission in §10 from an
open-ended gap into a stated validity bound.

It also disagrees with this project methodologically, which is worth recording
rather than burying. On comparing dedicated capacity with an API it advises that "it's
generally more productive to convert your token price into a total cost and compare
that to dedicated instead of trying to reverse engineer a per-token price from what
you pay for GPUs" (p. 202) — which is precisely what the accompanying calculator
does. The objection is a good one: a per-token figure for a fixed-cost fleet is a
quotient whose denominator the operator chooses, and it invites exactly the
false precision §5.2 warns about. The defence is that a quotient is what makes the
two sides comparable at all, and that this paper's response is to refuse a single
break-even and vary the workload instead (§5.1). A reader who finds that
unconvincing should prefer the book's method, and the calculator reports monthly
totals alongside the per-token figure for that reason.

One terminological note, because it bears on §12.4. The book does not use the word
*goodput*, so the term proposed there is not borrowed from it — but its account of
NVIDIA Dynamo's "SLA-based planner operating on user-defined TTFT and TPS constraints"
(p. 111) is the same idea under another name, and is good evidence that capacity is in
practice sized against latency objectives rather than raw throughput.

**Where the two divide, and what this paper adds.** The book is an optimisation
manual: it tells a team that has decided to serve its own models how to do it well,
and it is deeper and more current than this paper on every serving mechanism —
disaggregation, speculative decoding, expert parallelism, cache-aware routing. It is
deliberately not a costing instrument. It declines to derive a per-token price for
dedicated capacity at all (p. 202), reports no break-even, names no target
utilisation, and prices neither power, amortisation nor idle capacity.

This paper is the other half. It asks whether to serve your own models, which the
book answers qualitatively — switch "only once there is a clear and immediate
business need" (p. 27), and before product-market fit "it's not worth spending time
or money on doing your own inference" (p. 31) — and quantitatively in one place
only: "open models are often at least 80 percent less expensive at scale" (p. 12),
a figure given without a workload, a volume, a model or a derivation.

That claim is the natural test of everything assembled here, and it is offered as an
open question rather than a rebuttal: at what volume, on which model, at what
workload shape does an eighty percent saving hold? §5.1 suggests the honest answer
is that it depends on shape by a factor of a little over two, and §5 that the
loaded figure is dearer than renting for every model priced. Where the two works
agree is more interesting than where they differ — both place the threshold at
scale, and the book's disaggregation gate of a hundred million to a billion tokens a
day (p. 149) is the same order as the volumes at which self-hosting begins to pay
here. A reader should take the mechanisms from the book and the thresholds from
this paper, and distrust any single number either offers without a workload attached.

**Not read, and therefore not characterised.** While preparing this paper the author
became aware of *Peak Inference: Infra Economics of AI Inference* (Thiyagarajan and Ambati), a book covering adjacent ground — memory bandwidth as the binding constraint, batch size as an economic lever, context length and KV cache cost, tensor-parallelism economics, and hosted-versus-self-hosted comparison.

**The author has not read it.** Characterising its arguments from its table of contents would be the same failure avoided above. The work here was developed independently and before the author knew of it. The note exists so that a reader who knows the book is not left wondering whether the author does.

What can be said from its structure is that the overlap on *mechanism* looks substantial and that the organising question appears different. A book built around optimisation practice asks how to make inference cheaper. This paper asks which layers can be made cheaper **at all** — and its central claim, that one layer is structural and closes to no amount of engineering, is not a claim an optimisation framing has much reason to make. If that reading is wrong, a correction is welcome.

A fuller treatment belongs in a later revision, after reading rather than before.

---

## 13. Serving parity: what a provider discloses, and what to instrument locally

A team hosting a model themselves has no reference for what "running this properly" looks like. There is no equivalent of a status page to compare against, and no convention for what a serving operation should be able to say about itself. Providers, however, publish a disclosure surface — and that surface is a usable specification for what a local operation should measure.

### 13.1 What a neocloud actually discloses

Measured across the weekly snapshot: **197 provider-endpoints, 32 models, 44 providers** — drawn from a directory of 124.

| Field | Coverage | What it tells a buyer |
|---|---|---|
| Price in / out | **100%** | The commercial term |
| Context length | **100%** | The usable window — and it is *not* a property of the model |
| Uptime, 1 day | 98% | Whether it was available |
| Uptime, 30 minutes | 83% | Whether it is available now |
| Status | **100%** | Whether it is accepting traffic |
| Serving quantisation | 79% | What you are actually being served |
| **Throughput** | **94%** | How fast it served — *measured by the gateway, not the provider* |
| **Latency** | **94%** | Time to first token, on the same basis |

At the provider level: privacy policy 90%, terms 90%, headquarters 72%, datacentre locations 56%.

**The experiment this section called for has now been run.** An earlier version of this table reported throughput and latency at 0% and read that as a market-transparency finding. That reading was withdrawn, on the grounds that the snapshot was an unauthenticated pull and the zeroes therefore measured our own access rather than the market's disclosure. Re-measuring with a key was named as the correct experiment.

It was run, and the withdrawal was right: with an authenticated pull, **94% of endpoints carry both throughput and latency**. The zeroes were an artefact of access. Any reader who saw the earlier figure should discard it.

**What the corrected data supports is a sharper claim than the one withdrawn.** Performance *is* visible — but no provider self-reports it. It is measured *for* the market by the intermediary routing the traffic, as a 30-minute median, at a batch size and context length the buyer never chose and cannot see. And those unseen conditions dominate the result:

> **The same weights, served by 22 different providers, run between 12 and 619 tokens/sec — a 52× spread.** Ten of the twenty-four models with more than one reporting provider vary by 3× or more.

A 52× spread on identical weights cannot be a property of the weights. It is a property of the deployment: batch policy, precision, hardware, context limit, admission control — the layers this paper is about. The performance number a buyer can see is thus real but non-transferable; it describes one operator's choices under load the buyer cannot observe. The number that prices *your* deployment is the one measured at *your* batch profile, which is the single measurement a self-host operator can make and a buyer cannot.

This strengthens rather than softens §13's thesis. The market's public surface does let you compare cost and availability. It does not let you compare *your* prospective deployment against a provider's, because the published speed is conditioned on a workload that is not yours.

Three consequences follow, each visible in the same data.

*Availability is not uniform.* Median one-day uptime is 100.0%, but **16% of endpoints sit below 99%** and the tenth percentile is 98.3%. On the same model, from providers a buyer would treat as interchangeable. These figures are better than the previous snapshot's — median 99.7%, 26% below 99%, p10 96.4% — and the improvement is itself a caution: a single quarter moved them materially, so any absolute uptime claim here is a reading, not a constant.

*The model is not the product; the deployment is.* **14 of 32 models are served at more than one precision** across providers, and **13 of 32 have providers disagreeing on the context length** they will accept. Two customers using "the same model" from two providers are not using the same thing — and, per the throughput spread above, may not be getting within 50× of the same speed.

*Quantisation is still undisclosed by a fifth of endpoints.* 41 of 197 declare nothing, up from two thirds disclosure to 79%. A price that looks competitive may be a heavier quantisation, and there is no way to tell from the listing.

### 13.2 The parity list

The columns above are what a professional serving operation is expected to be able to state. A local operation that cannot state them is not running a service; it is running a process that happens to answer.

| What a provider publishes | What you should measure locally | Why it matters |
|---|---|---|
| Price per 1M in / out | **Loaded cost per 1M**, including idle and people | Your cost is fixed and theirs is variable; unit cost only becomes comparable after division |
| Context length offered | **Context you can actually serve at your concurrency** | This is a memory result, not a model property — §6 |
| Uptime, 1d and 30m | **Availability, measured the same way** | Compare against a median of 100.0% and a p10 of 98.3%, not against a feeling |
| Serving quantisation | **The precision you serve at, and who validated quality** | Undisclosed by 21% of endpoints; you have no excuse, you chose it |
| Status | **Whether you are shedding load, and on what policy** | Admission control is a decision even when nobody makes it |
| Throughput, *as measured by the gateway* | **Throughput at your real batch profile** | Theirs is a 30-minute median at a batch size and context you did not choose; the 52× spread is made of exactly those choices |
| Latency, *as measured by the gateway* | **Time to first token, and inter-token latency at p95** | A median over gateway traffic hides the tail, and the tail is what your users feel |
| *(not published)* | **Goodput — the share delivered inside the objective** | §12.4. Nobody publishes it, because it requires an objective; you can compute it |

**The asymmetry is the useful part, and it is not the one an earlier version of this section claimed.** Performance is not withheld from the market — it is *mediated*: measured by a third party, under conditions the buyer neither sets nor sees, and summarised as a median. A local operator's advantage is therefore not access to a secret number. It is **conditioning**: they can measure throughput, tail latency and goodput at their own batch profile, against their own objective, on hardware they chose. That is the number that prices their deployment, and no published figure can substitute for it — which is why the 52× spread is a finding about the limits of vendor comparison, not a complaint about disclosure.

### 13.3 The minimum a local deployment should be able to state

Eight numbers. If a serving operation cannot produce them on request, the correct conclusion is not that the numbers are unimportant.

1. Loaded cost per 1M tokens, with the idle share separated out
2. Tokens/sec at the batch profile actually observed, not at a benchmark's — and say *which* tokens per second, because the term is ambiguous between a latency measure and a throughput one. The useful split is *perceived* TPS, what one user receives after the first token, against *total* TPS, what the service emits in aggregate [18, p. 35]. Most of the disagreement about serving performance is this ambiguity rather than a disagreement about facts
3. Time to first token and inter-token latency, at p95
4. Goodput against a stated objective — and the objective, stated
5. One-day and thirty-minute availability, measured as a provider measures it
6. Serving precision, and who signed off that quality survived it
7. Context and concurrency the fleet holds simultaneously, with step headroom to the next fit cliff
8. Time to adopt — days from the last relevant model release to it carrying traffic

Six of the eight have provider equivalents to benchmark against. Two do not, and those two are the ones a local team can answer better than the market can.

---

## Appendix A — inputs and sources

Served live at `GET /api/sources`, so that this table and the machine-readable contract cannot diverge.

**A correction to the grading vocabulary.** Four rows below (A-1, A-3, A-5, A-14) were graded **measured**, on an earlier definition where the word meant "fetched from a dated feed." That definition was retired as untrue: a reader seeing *Measured* against a GPU marketplace price concluded someone had measured something, when what happened was a price was read. The grade is now reserved for experiments this project ran on hardware it rented, and **no layer earns it** — the two throughput runs that exist are by one operator on a model outside the catalogue, so they are not `verified` and the layer stays `published` (§10). The four rows are therefore **observed**: fetched from a dated feed, pointing at an exact record, measuring nothing. This paragraph exists because the correction landed in the code and the live endpoint before it landed here, which made the claim above — that the two cannot diverge — briefly false.

| Grade | What it means |
|---|---|
| `measured` | We ran the experiment ourselves on rented hardware and published the artefact. Nothing earns it by being fetched. |
| `observed` | Fetched from a dated feed; we can point at the exact record. We read what someone published, we did not measure it. |
| `derived` | Computed by us from a dated feed; the method is published. |
| `published` | A real figure from a named third party, not machine-fetched. |
| `estimate` | Our own judgement. The weakest class, never to be presented as fact. |

| # | Layer | Source | Method | Grade | Refresh | Principal limitation |
|---|---|---|---|---|---|---|
| A-1 | Model API prices | LiteLLM price file [5] | Server-side retrieval, ~3,250 keys, median across matching keys | **observed** | 6h | List prices only; excludes negotiated rates, committed-use discounts, free tiers |
| A-2 | Provider price spread | Derived from A-1 | Minimum, median and maximum across keys serving a model | **derived** | 6h | Hyperscaler managed offerings excluded; median over keys, not providers |
| A-3 | GPU rental prices | Vast.ai marketplace [7] | Live per-GPU-hour minimum, median, maximum on rentable offers | **observed** | 6h | Community and spot capacity; below contracted enterprise pricing |
| A-4 | Price history and decline rate | Git history of [5] | 21 dated commits normalised through the live code path | **derived** | monthly | Matchers occasionally span model generations; provider set drifts within the basket |
| A-5 | Serving precision, uptime, jurisdiction, throughput, latency | OpenRouter API [6] | Weekly committed snapshot of per-provider endpoints | **observed** | weekly | Throughput and latency require an authenticated pull; they are gateway measurements at an unknown batch size and context length, so they are not like-for-like with a self-host estimate |
| A-6 | Second-source price agreement | A-1 against A-5 | Ratio of medians per model | **derived** | weekly | Sources are not independent; OpenRouter appears within A-1 for 10 models |
| A-7 | GPU purchase price and node cost | Vendor and reseller street pricing [10] | Manual, dated constant | **published** | manual | Varies by volume, region and vendor relationship; node cost is an allocation |
| A-8 | Model specifications | Model cards and provider documentation [12] | Hand-maintained catalogue | **published** | per review | Stales between reviews; knowledge cutoffs frequently unpublished |
| A-9 | Serving throughput | Published vLLM and SGLang benchmarks [2][3][17] | Fitted scaling factors; anchors committed | **published** | manual | Third-party benchmarks; ~100× variation with batch size; no batch or context term |
| A-10 | Capability tier | Editorial, informed by public reporting [13] | Coarse 1–4 classification | **estimate** | manual | Not a benchmark score; one of the two layers without a dated feed |
| A-11 | Data-control options | Provider policies and documentation [8][11] | Manual, dated | **published** | manual | Terms differ by provider and between self-serve and negotiated agreements |
| A-12 | Power and space | Public energy statistics [14]; colocation market ranges | Manual, dated defaults | **published** | manual | Single global defaults, and the shipped defaults are not themselves presets: $0.12/kWh and $150/kW·month sit outside the regional table |
| A-15 | Operations labour and own-fleet defaults | None; our own defaults | Manual, dated | **estimate** | manual | Staffing, overhead, PUE and the amortisation term are assumed, not measured; staffing alone is ~86% of the headline gap, and no cost of capital is modelled |
| A-13 | Routing split defaults | Published routing research [15] | Directional defaults | **published** | manual | Not a measurement of a specific workload; reported hard-shares span ~14–40% |
| A-14 | Cache and batch discounts | Provider published rates [5][16] | Feed rates with provider documentation | **observed** | 6h | Input tokens only; no cache-write premium; no TTL expiry |

**Declared gaps** (`/api/sources` → `knownGaps`): measured throughput; a benchmark-backed capability score; enterprise and contracted GPU pricing; actual customer traffic; regional cost variation.

---

## Appendix B — derived quantities and their assumptions

Each quantity below is computed rather than retrieved. Where a constant was chosen rather than measured, this is stated.

| # | Quantity | Method | Assumptions |
|---|---|---|---|
| B-1 | Duty cycle from traffic shape | `duty = 1 / peak-to-average ratio` | An exact identity. The ratio itself is a preset selected by the user (1, 2.5 or 4) |
| B-2 | VRAM footprint | `weights + KV + workspace + collective buffers + fragmentation` | Weights and KV are arithmetic. Workspace (8% of weights), collective buffers (4%) and fragmentation (7%) are **assumed fractions**, not measured. Replaces an earlier flat `×1.3` allowance |
| B-3 | KV cache | `2 × layers × kv_heads × head_dim × bytes × context × concurrency`; a compressed per-layer latent for MLA | Architecture parameters are `published` for 16 of 55 models and **estimated** for the remaining 39. The parameter table has 18 rows, two of which (DeepSeek V3, DeepSeek R1) carry their own `estimate` basis and are counted as estimated here; an earlier version counted table rows and reported 17, which overstated the published share. KV precision is assumed equal to serving precision. Sliding-window and hybrid attention are not yet represented |
| B-3b | Concurrency | `peak requests/min × residency`, residency = output tokens / per-stream decode rate. Fleet-wide; a replica is sized for `⌈N/replicas⌉` of it | Per-stream decode **assumed** at 30 tokens/second, and concurrency is strictly proportional to its inverse. Halving it moves cost ~22% and VRAM ~33%. Not self-cancelling; the earlier claim that it was is withdrawn. The per-replica split **assumes even load balancing** (A-4b in the assumption register); earlier versions charged every replica the full fleet figure, which is withdrawn (§5.1, §10) |
| B-3c | Prefill discount | Prefill counted at 1/10th of a decode token | **Assumed scalar, and known to be the wrong shape.** The phase asymmetry is well established — prefill is compute-bound, decode memory-bound [18, p. 61] — but no source supports a fixed ratio, and it cannot be constant: prefill attention scales with the square of input length while decode is linear in it [18, p. 67], so the true ratio moves with workload shape. Arithmetic intensity can be computed per kernel (`intensity = work / memory_traffic`, against an ops:byte ratio of about 295 for an H100 at fp16 [18, p. 62]), but that classifies a phase as compute- or memory-bound; it does not yield a cost weight. Full disaggregation is not modelled |
| B-4 | Fleet size | `replicaGPUs × replicas`, replicas from peak **decode-equivalent** demand, each replica sized for its share of concurrency | Assumes tensor parallelism adds no throughput (§6) — a modelling assumption. That same assumption is what makes the sizing a fixed point settling in one step: replica throughput does not depend on the replica's GPU count, so the replica count can be solved before the memory it holds |
| B-5 | Throughput | Bandwidth-scaled from a reference anchor; no GPU-count term | Four confounded anchors; bandwidth exponent from a single GPU pair; precision speedups from a single dense model; five points held out |
| B-6 | Bare-compute floor | GPU line only, full utilisation, no personnel, overhead or idle | **A floor, not a cost** |
| B-7 | Single-stream against aggregate throughput (§3) | Qualitative only | The specific multiple was **withdrawn** — the two figures came from different models at different batch sizes |
| B-8 | Break-even duty cycle | `selfHostMonthly / (apiMonthly / duty)` | Fleet size held fixed; reported as unreachable above 100% rather than extrapolated |
| B-9 | Break-even tokens per day | `selfHostMonthly / apiPer1M`, capped at fleet capacity | Null beyond what the fleet can physically serve |
| B-10 | Price index | Mean of price relatives over a fixed basket | **The estimator changes the result** — Carli 0.948, Jevons 0.807, median 1.000 (§7) |
| B-11 | Serving precision | Modal per-provider quantisation, requiring ≥3 providers and a clear plurality | Observed for 18 of 55 models; the remaining 37 fall back to model card (2), then to a release-generation heuristic (35) |
| B-12 | Effective API price | List rates with prompt-cache and batch discounts applied | Cache-read falls back to 10% of the input rate where none is published |

---

## Appendix C — proposed vocabulary

A discipline needs nouns before it needs tools. The terms below are offered for use and, more importantly, for disputing — a name that cannot be computed cannot be shown to be wrong, and a name that cannot be wrong will not survive contact with practice.

Each carries the same grade the data does. **Computed** means the tool calculates it from stated inputs and the arithmetic is in the repository. **Defined** means it is a precise concept with no number behind it yet. **Descriptive** means it names a pattern and makes no claim to measurement. Adopting the computed ones commits you to arithmetic you can check; adopting the descriptive ones commits you only to a distinction.

| Term | Grade | Definition |
|---|---|---|
| **The serving chain** | descriptive | The ten cost-bearing responsibilities between a published checkpoint and a billable token. One arrives in the download. |
| **Correlation tax** | **computed** | Capacity bought and idled per unit consumed, measured against *realised fleet utilisation*: `(1 / fleetUtil) − 1`. An earlier definition used duty cycle alone, which is an input rather than a result and which disagreed in direction with the model's own utilisation figure; it was corrected. Splits into a **temporal** component, `(1/duty) − 1`, and a **granular** one from integer GPU counts. Batch work has zero temporal tax and a 2.7× measured tax. |
| **Tenancy dividend** | *withdrawn* | An algebraic restatement of correlation tax, not an independent quantity. Two names for one number halves the adoption chance of both, and the appendix's own standard — that a term should be independently checkable — is not met by a rearrangement. |
| **Fit cliff** | **computed** | The point at which a replica gains a GPU, because KV cache crosses a device boundary. Expressed in the units a team can move: tokens of resident context, or concurrent requests. |
| **Step headroom** | **computed** | How much of the current fleet step remains before the next fit cliff. At 4% consumed, context is free; at 84%, the next token costs a card — §5.2's two operating points. The single most useful number a platform team does not currently have. |
| **Acquirability class** | defined | Which of four kinds a layer belongs to — *artifact* (arrives free), *engineering* (can be hired or bought), *operational* (must be run continuously), *structural* (a property of your tenant mix, not your competence). Only the structural class cannot be closed with budget. |
| **Demo debt** | descriptive | The nine layers a demonstration leaves unpaid. A laptop demo exercises layer 1 and measures latency for one user; the bill is set by layers 3, 4, 7 and 9 at concurrency. The debt is invisible at the moment the decision is taken. |
| **Time to adopt** | defined | Days from a model shipping publicly to it serving production traffic. The refresh cycle's headline number and the closest analogue to DORA's lead time. One of the four keys in §12.4. |
| **Refresh cadence** | defined | How often an organisation can succeed one model with another and remain in service. Section 9 argues this is a capability ceiling rather than a scheduling preference: the cadence you can sustain bounds the models you can adopt. |
| **Decode-equivalent token** | **computed** | The unit a fleet actually serves, after discounting prefill for being parallel and removing reused prefix. Billing is in raw tokens; capacity is in decode-equivalents, and confusing the two is why prompt-heavy workloads look more expensive than they are. |

**On coining terms at all.** An earlier draft of this paper named a quantity — the *Tensor Parallel Tax* — and then withdrew the name when the formula behind it turned out to omit KV cache and to be wrong at its own anchor configuration. That episode is the reason for the grades in the table above. A term whose arithmetic is published can be found wrong, corrected, and kept; a term that is only evocative can only be repeated. The term is not reinstated here.

**What would make any of these real.** Adoption by people who did not read this paper. That is the only test that matters, and it is not one an author can run.

---

## How to cite

The paper, the calculator and the dataset are archived on Zenodo. Zenodo mints two
DOIs: one pinned to a single deposit, and one — the concept DOI — that resolves to
whichever version is newest. Cite the concept DOI. It is permanent where a URL is
not, and because this paper has been corrected against itself three times, a reader
arriving at the newest version is the point.

```
Sudharshan, H. (2026). From Free Weights to Reliable Tokens: the ten layers of
open-model inference, and the discipline forming around them. Zenodo.
https://doi.org/10.5281/zenodo.24516237
```

```bibtex
@misc{sudharshan_serving_chain_2026,
  author    = {Sudharshan, Hariprasad},
  title     = {{From Free Weights to Reliable Tokens: the ten layers of
               open-model inference, and the discipline forming around them}},
  year      = {2026},
  publisher = {Zenodo},
  doi       = {10.5281/zenodo.24516237},
  url       = {https://doi.org/10.5281/zenodo.24516237},
  note      = {Working paper. Calculator: https://plimsoll.onrender.com}
}
```

ORCID: [orcid.org/0009-0002-7037-1408](https://orcid.org/0009-0002-7037-1408).

To cite the price series specifically, reference `server/price-history.json` within
the same record. Source code is Apache-2.0 licensed; the paper and dataset are CC BY 4.0.

---

## References

1. Kwon et al. *Efficient Memory Management for Large Language Model Serving with PagedAttention.* https://arxiv.org/abs/2309.06180
2. Spheron. *GPU Cost Per Token Benchmark 2026.* vLLM, continuous batching, 256 concurrent, 512 in / 512 out, A100/H100/H200/B200. https://www.spheron.network/blog/gpu-cost-per-token-benchmark-llm-inference-2026/
3. Cerebrium. *Benchmarking vLLM, SGLang and TensorRT-LLM for Llama 3.1.* https://cerebrium.ai/blog/benchmarking-vllm-sglang-tensorrt-for-llama-3-1-api
4. vLLM. *v0.6.0 — 2.7× Throughput Improvement and 5× Latency Reduction.* https://blog.vllm.ai/2024/09/05/perf-update.html
5. BerriAI. *LiteLLM `model_prices_and_context_window.json`* and its git history. https://github.com/BerriAI/litellm
6. OpenRouter. *Public API* — models, providers and per-provider endpoints including serving quantisation and uptime. https://openrouter.ai/docs
7. Vast.ai. *Public marketplace API.* https://vast.ai/
8. Groq. *Your Data in GroqCloud* — Zero Data Retention. https://console.groq.com/docs/your-data
9. ILO, IMF, OECD, Eurostat, UN and World Bank. *Consumer Price Index Manual: Concepts and Methods.* On Carli bias and the case for Jevons in elementary aggregates. https://www.imf.org/en/Data/Statistics/cpi-manual
10. CloudZero. *H100 GPU Cost Analysis.* https://www.cloudzero.com/blog/h100-gpu-cost/
11. OpenRouter. *Privacy and Logging.* https://openrouter.ai/docs/features/privacy-and-logging
12. Hugging Face. *Model cards.* https://huggingface.co/models
13. Artificial Analysis. *Intelligence Index.* Referenced as the industry capability reference; not redistributed. https://artificialanalysis.ai/
14. U.S. Energy Information Administration. *Electric Power Monthly.* https://www.eia.gov/electricity/
15. Ong et al. *RouteLLM: Learning to Route LLMs with Preference Data.* https://github.com/lm-sys/RouteLLM
16. OpenAI. *Batch API.* https://platform.openai.com/docs/guides/batch
17. Ornn Data. *The Economics of Open-Weight Inference.* 7 September 2026. Compute-only cost per million output tokens across open-weight models, and the observation that a sparse model reverses the hardware ranking. https://data.ornn.com/publications/the-economics-of-open-weight-inference
18. Kiely, Philip. *Inference Engineering.* Baseten Books (Baseten Labs, Inc.), 2026. ISBN 979-8-9943597-2-3. Practitioner text on serving: parallelism, batching, quantisation, caching, disaggregation and production operation. Published by an inference provider; cited here for mechanism, with page references throughout.

*Staffing cost bands cited in an early draft originated from two recruitment-firm marketing pages. They have been removed rather than re-cited: a firm selling placements is not a source for the price of placements.*

---

*Corrections are welcome, via the repository.*
