# How to review a change here

Written for whoever reviews next — a human, or the Claude workflow in
`.github/workflows/claude-review.yml`, which reads this file.

Generic review advice is not the gap. This project has specific traps, and **every
one below has already happened at least once.** They are listed in the order they
have actually caused damage.

---

## 1. Data snapshots do not belong in a feature PR

Files maintained by automation, not by hand:

```
server/openrouter-snapshot.json   server/snapshot.json
server/price-history.json         server/paper-*.json
data/observations/**              data/benchmarks/**   (except a new measurement)
```

**What went wrong:** a contributor ran the refresh scripts locally, committed the
output, and failed CI on twelve lines of deflation arithmetic their diff never
touched. The code was innocent; the review time went on the wrong thing entirely.

**Flag it as:** unrelated churn, with the one-line fix —
`git checkout origin/main -- server/*snapshot.json server/price-history.json`.

`server/paper-*.json` are pinned *deliberately* so the paper stays reproducible.
Moving them is a separate, explained PR, never a side effect.

## 2. A moved published figure must be explained, not just accepted

`npm test` diffs `scripts/paper-figures.mjs` output against
`test/golden/paper-figures.txt`. If that test fails, the change moved a number the
paper publishes.

**That failure is a feature.** The question is never "how do I make it pass" — it is
*which figures moved, and is the new value right?* A PR with an updated golden file
and no explanation is the one thing a reviewer cannot check on the author's behalf.

**Ask for:** which figures moved, and why the new numbers are correct.

## 3. The app may not repeat a claim the paper has retracted

`test/paper-consistency.test.js` holds withdrawn phrasings and fails anywhere they
survive — UI copy, docs, comments, `SKILL.md`.

**What went wrong:** §6 narrowed what tensor parallelism does to latency, and the app
kept telling users the withdrawn version **in seven places**. Separately, the app
asserted "nobody publishes throughput" in five places, including a warning-styled
statistic that rendered `94%` directly under a heading saying the opposite.

**Watch for:** new prose that restates something the paper has softened. If a PR
needs to discuss a retracted claim, it must paraphrase — adding an exemption to the
test defeats the test.

## 4. Confidence grades are never upgraded quietly

Grades are `measured` / `observed` / `derived` / `published` / `estimate`, defined in
`client/src/sources.js`. There are five. `observed` exists because `measured` had been
awarded to data the project merely fetched, and it now carries 4 of the 14 layers;
a ladder written with four rungs silently reinstates the mistake that added the fifth.

**The rule:** an `estimate` that becomes *more confident* is still an estimate. Only
a measurement makes something `measured`.

**Live example to reason from:** this repo holds two real throughput measurements,
and the throughput layer is *still* graded `published`. They are a 0.6B model on
cards outside the catalogue, by one operator, so they are not anchors the cost model
can use. Writing a measurement into the paper is not the same as earning the grade.

**Reject:** any PR that promotes a grade without a measurement behind it, however
well-intentioned.

## 5. Beware a confirmation that could not have been earned

**What went wrong:** `ingest-benchmarks.mjs` compared peak throughput across the
tensor-parallel degrees swept and printed that §6 was **"supported"**. On a
single-degree run the ratio is 1.00 by construction — so a one-GPU run produced what
read like evidence for a published claim it had no bearing on.

**This is the most dangerous class of bug in this repository**, because the output
looks like a result. When reviewing anything that validates a claim, ask: *could this
code report success without the evidence existing?*

## 6. Cost-safety must not be weakened

`scripts/bench-cloud.mjs` spends real money. Non-negotiable:

- `--yes` required to rent anything
- `--max-price` a hard hourly ceiling
- `--max-minutes` a money cap from billing start, enforced in a `finally` and on SIGINT
- the instance id printed before anything else, so a human can always kill it

**What went wrong, repeatedly:** teardown routed to the wrong API version and
silently failed while the box billed; one clock covered both provisioning and
measurement, so the image pull ate the budget; a health wait outlasted the sweep
budget, making the error path that carries vLLM's output *unreachable*. Roughly
$7.86 went to these before the first usable measurement.

**Flag:** any change that removes a guard, lengthens a timeout past a budget, or
makes a failure path unreachable.

## 7. No number ships without a date and a grade

Every figure a user sees carries its as-of date and confidence. This holds *most*
strongly on decontextualised surfaces — a shared link, an embeddable badge, a copied
estimate — because those travel without the caveat panel.

**Ask:** if someone screenshots this, does the number still say when it was true?

## 8. Provenance is recorded, never assumed

In the observation pipeline:

- `live: true|false` — a reading from the offline fallback is real, but is **not**
  evidence that upstream said so today
- a source reading a weekly snapshot writes **nothing** when unchanged, rather than
  logging a daily verification that never happened
- absent rows mean *unchanged*, not *unknown* — a reader that treats them as gaps
  computes nonsense

**What went wrong:** committing a measurement meant the repo contained one; the box
clones the repo; and result-recovery globbed `*.json` and returned that committed
file as a **fresh measurement**, with only the rental metadata rewritten. It was
caught because a p99 latency cannot reproduce exactly. A rounder number would have
passed.

**The gravest failure mode here is fabricated agreement.** Treat any code that
reports a reproduction with suspicion.

## 9. Tests that skip are not tests that pass

CI fails on any skipped test. It once reported 29 passed / 2 skipped as success —
while the server could not start at all, because nothing in the suite started it.

**Watch for:** conditional skips, and assertions that pass vacuously.

## 10. Keep workflow action versions consistent

All workflows should use the same major of each action. A mix of `checkout@v4` and
`@v5` let a grouped Dependabot bump normalise `setup-node` from v7 **down** to v6
across five files.

---

## What a good review comment looks like here

- **Name the evidence.** "This moves Table 1's loaded multiple from 1.93 to 2.07"
  beats "numbers changed".
- **Distinguish the contributor's bug from ours.** In #18 the CI failure was a
  reproducibility hole in *this* repo, and saying so plainly is what made the PR
  mergeable instead of abandoned.
- **Say what would change your mind.** A review that cannot be answered is a veto
  dressed as feedback.
- **Welcome contradiction.** A result that contradicts the paper is more valuable
  than one confirming it, and reviews should say so when the opportunity arises.

## What not to comment on

Style, formatting, import order, and anything a linter would catch. Nobody is
persuaded by it and it buries the findings that matter.
