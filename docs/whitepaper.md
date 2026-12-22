# Should you self-host that open model?

### A two-page answer for the person who has to approve the budget

**Hariprasad Sudharshan** · [plimsoll.onrender.com](https://plimsoll.onrender.com) · [full paper](https://doi.org/10.5281/zenodo.24516237)

---

## The question that keeps getting answered with the wrong arithmetic

A lab publishes open weights. Someone runs the model on a laptop, it works, and a
reasonable conclusion follows: *the weights are free, so serving them ourselves must
be cheaper than paying per token.*

That conclusion is usually wrong, for a reason no demonstration can reveal.
**A demonstration measures how fast one model answers one person. A production bill is
set by how many it answers at once.** Those are different quantities, and the
demonstration measures the one that does not scale — so the decision gets made on a
number that was never about cost, often with input from someone selling one side of
the answer.

## What we actually found

We priced five representative open models against what a neocloud charges for the
identical weights, using dated public price feeds, and separated two figures that are
routinely conflated:

| | What it is | Result |
|---|---|---|
| **Bare compute** | the GPU line alone, running flat out, nobody paid | **0.07× to 0.48×** the API price |
| **Fully loaded** | the same fleet with idle hours, people and overhead | **1.7× to 3.0×** the API price |

**Both are true at once, and that is the finding.** The silicon really is two to
fourteen times cheaper than renting; the bill is still higher, because the hardware was
never the expensive part. The gap is capacity provisioned for peak and paid for all
night, plus demand pooled across thousands of tenants that one company cannot
reproduce. That second part is structural, not technical: a provider's customers peak
at different hours for unrelated reasons, while your applications peak together because
they serve the same business on the same working day.

## Not all tokens are the same, any more than all calories are

A calorie is a real unit and a nutrition label is not lying to you. But nobody who has
tried to change their body believes that two thousand calories of sugar and two
thousand calories of fish do the same thing. The number is identical. What it does is
not.

**A token is the calorie of this industry.** Price lists quote dollars per million and
every planning conversation treats those millions as interchangeable. They are not. A
million tokens dribbled out to one user at a time, each reply waited on, is a
completely different physical event from a million tokens produced overnight in a
batch — different hardware, different utilisation, different bill. Same count. Same
price per million on the page.

This is the part the arithmetic misses, and it is measurable.

## The number nobody asks for, and should

Hold the model, the hardware and the token volume constant. Change only the *shape* of
the work:

| Workload | GPUs | vs. API |
|---|---|---|
| Batch / offline | 2 | **1.7×** |
| Interactive chat | 3 | **2.0×** |
| Coding assistant | 5 | **3.0×** |
| Reasoning / long generation | 12 | **3.9×** |

*Same model, same hardware, same 500 million tokens a day.*

*Correction: the reasoning row and the spread below have both fallen since an earlier
version. The model charged every replica the whole fleet's concurrent requests, so a
two-replica fleet provisioned its KV cache twice over and bought ten GPUs it did not
need. The figures above are the corrected ones; the withdrawn ones, and the arithmetic
that withdrew them, are recorded in §5.1 of the full paper.*

**Workload shape moves the answer by more than two-fold — more than choosing a
different model does.** That is the calorie problem with a number on it: the same
count of tokens, bought at the same price per million, costing more than twice
as much to actually serve. A reasoning product and a batch pipeline on identical
infrastructure are not the same decision, and "should we self-host?" has no answer
that survives the removal of "for what workload."

Two more results that change procurement conversations. **Whether the model fits one
GPU matters more than its parameter count** — only 36% of catalogue models fit a single
H100 at the precision providers actually serve, and one needing four cards to *fit*
costs roughly four times as much for the same aggregate tokens. And **prices are not
falling tenfold a year**: across a fixed basket of the same models over twenty months
the decline is about **19% a year**. What falls fast is the *cheapest option
available*, because cheaper models keep arriving — which only helps you if you
re-platform, and re-platforming is work nobody costs.

## When self-hosting does win

This is not an argument against it. It pays on **sustained, predictable volume**,
because idle capacity is the largest term in the gap and batch work runs flat out; on
**data control** an API cannot give you, now at a price you can put a number on; on
**multi-adapter serving**, which has no per-token equivalent at any price; and **at
scale** — below roughly a hundred million tokens a day the operational work costs more
than it saves.

Self-hosting is a fixed cost and an API is a variable one, so the deciding variable is
how busy you keep the hardware, not the price of the hardware.

## What this is

**[plimsoll](https://plimsoll.onrender.com)** is a free, open-source calculator for
that decision. Enter your workload; it sizes the fleet, prices both sides against live
public feeds, and shows the break-even.

Unlike the spreadsheets circulating internally, **every number carries its
provenance** — fifteen data layers, each graded `measured`, `observed`, `derived`,
`published` or `estimate`, with the two estimates labelled as such. Code, data and method are public,
every figure regenerates from a committed script, and the accompanying paper records
every correction, including several that weakened its own conclusions.

We are not selling GPUs, gateways or inference. You can check the arithmetic, which is
more than most published break-even numbers allow.

---

**Try it:** [plimsoll.onrender.com](https://plimsoll.onrender.com) · **The full argument, with every number sourced:** [doi.org/10.5281/zenodo.24516237](https://doi.org/10.5281/zenodo.24516237) · **Code and data:** [github.com/openplimsoll/plimsoll](https://github.com/openplimsoll/plimsoll)

*Figures as of the dated feeds behind the calculator. List prices only; negotiated rates and committed-use discounts are excluded, all of which favour the buyer. Serving throughput is fitted to published benchmarks, not measured in-house — a limitation we state rather than bury.*
