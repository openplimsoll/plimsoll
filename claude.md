# plimsoll — working notes for anyone, human or agent, changing this repository

**Open weights are not open inference.** A weight file is an artefact; a served token
is a system. This repository measures the distance between them.

This file used to be the original weekend-project brief. It had gone stale in a way
that mattered — it listed measured throughput benchmarks as "explicitly deferred"
long after two of them existed — so it now describes the project as it is. The brief
is in git history if anyone wants it.

---

## What this is, in order of importance

1. **A paper.** `docs/from-free-weights-to-reliable-tokens.md`, with a DOI. It is the
   source of truth, and the calculator is computed from the same model, so changing
   `client/src/hwcalc.js` changes what the paper claims.
2. **A calculator.** Prices a specific model and workload across the ten layers
   between a checkpoint and a billable token.
3. **A dataset.** A reconstructed monthly price series, plus a daily append-only
   observation log.
4. **A measurement programme.** It spends real money to check numbers nobody
   publishes. Two measurements so far, $7.86 to get the first usable one.

## Before you change anything

Read `.github/REVIEW.md`. It lists ten traps specific to this repository, and every
one has already caused a real failure here. That file is the single highest-value
thing to read, and it is shorter than this one.

Then know these three:

**The golden transcript will fail, and that is the feature.** `npm test` regenerates
every number the paper publishes and diffs it against a committed transcript. If you
change the cost model, it fails and *names the figures you moved.* Explain them in the
PR. A changed golden file with no explanation is the only thing a reviewer cannot
check for you.

**The app may not say what the paper has retracted.** `test/paper-consistency.test.js`
holds withdrawn phrasings and fails anywhere they survive — UI copy, docs, comments,
this file. It has caught the same retracted claim three separate times, twice in
writing meant to explain the test.

**Confidence grades are never upgraded quietly.** `measured` / `observed` /
`derived` / `published` / `estimate` — five rungs, not four. `observed` is the one
most easily dropped, and it exists because `measured` had been awarded to data the
project merely fetched; it now carries 4 of the 15 layers, while nothing holds
`measured`. An estimate that becomes more *confident* is still an estimate.
Throughput is graded `published` despite two real measurements existing, because
they are a 0.6B model on cards outside the catalogue by one operator.

## What is deliberately unfinished

Stated here so nobody mistakes a gap for an oversight. The full list with grades is
`docs/wiki/The-Assumption-Register.md`.

- **Tensor parallelism** is a modelling assumption, untested. Both measurements are
  single-GPU. (#35)
- **Throughput** rests on ten of eleven anchors from one third-party run, with no
  batch-size and no GPU-count term. (#6)
- **KV architecture** is published for 16 of 55 models, estimated for the other 39 — and
  it drives fleet size directly. (#9)
- **The capability tier is editorial.** One of two `estimate` rows in the provenance
  table. (#39)
- **No latency objective**, so goodput cannot be computed. (#38)
- **`verified` has never been awarded**, because it requires an operator who is not
  the maintainer. That is the single most valuable open contribution, and it costs
  about five cents.

## Conventions that are not negotiable

- **Every number traces to an input or a dated feed.** An unsourced constant will be
  asked where it came from.
- **Comment for *why*, not *what*.** If a constant is assumed rather than measured,
  say so where it is defined.
- **Cadence follows cost.** Free data sources run on a timer. Anything that spends
  money runs only on a human dispatch, never a cron.
- **Provenance is recorded, never assumed.** A reading from a cached snapshot is never
  logged as if an upstream confirmed it today.
- **Sign commits** (`git commit -s`). CI checks it.
- **Never commit refreshed snapshots** in a feature PR. `server/*snapshot.json` and
  `price-history.json` are CI-maintained, and committing them fails CI on arithmetic
  your diff never touched.
- No linter, no formatter, deliberately. Match the surrounding style.

## A result that contradicts the paper is more welcome than one confirming it

This is not a slogan. The paper has been corrected against itself three times —
§13's throughput finding withdrawn, §8's uptime evidence weakened, §10's
self-cancelling claim about the decode rate withdrawn outright — and each correction
is recorded rather than quietly edited.

`scripts/ingest-benchmarks.mjs` once reported that a published claim was "supported"
on evidence that could not have supported it: a single-degree sweep where the ratio is
1.00 by construction. That is the most dangerous class of bug here, because the output
reads like a result. When writing anything that validates a claim, ask whether it
could report success without the evidence existing.
