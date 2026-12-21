# Contributing to plimsoll

This repository holds two things with different rules:

- **A tool** — the calculator, the model, the catalogue and the data pipeline. Pull
  requests welcome, including ones that prove it wrong.
- **A paper** — an argument published under a named author. Corrections are welcome
  as issues and are credited; edits to its prose go through the author.

That split exists because the tool's numbers *are* the paper's numbers. Changing
`client/src/hwcalc.js` changes what the paper claims, which is why the test suite
is built the way it is.

## Getting set up

```bash
git clone https://github.com/openplimsoll/plimsoll
cd plimsoll
npm install
npm test          # the suite — about half a second
npm start         # the calculator on http://localhost:3001
```

Node 20 or newer. No build step is needed to run the tests.

**Changing the frontend?** `npm start` serves whatever is in `dist/`, so your edits
to `client/src` will not appear until you rebuild. Use two terminals instead:

```bash
npm run dev:server   # the API, on :3001
npm run dev:web      # Vite with hot reload, on :5173 — open this one
```

Open `:5173`, not `:3001`. Vite proxies `/api` through to the server, so both halves
work. This is in here because the first thing a frontend contributor does is edit a
component, reload `:3001`, see nothing change, and conclude the project is broken.

**No credentials are required** for any of that, or to reproduce every table in the
paper — it all runs from committed snapshots with no network. Keys only matter if you
want to improve the numbers, and this project keeps no shared ones: you use your own
and submit the result. [`docs/credentials.md`](docs/credentials.md) covers which are
free, which cost money, and what you can contribute with a single GPU from a free
tier.

> On Apple Silicon, check `file $(which node)` reports `arm64`. A stray x86_64 node
> in `/usr/local/bin` shadows nvm and every `npm run …` fails with
> `Bad CPU type in executable`.

## The paper is the source of truth

The calculator and the paper are computed from the same model, but their *prose* is
written twice — once in the paper, once in the UI. When the paper retracts a claim,
the app has to stop saying it. That is not a style preference: the two are read by the
same person, and a tool contradicting the paper it is computed from discredits both.

`test/paper-consistency.test.js` enforces it. When a claim is withdrawn or narrowed,
add the old phrasing to its `RETRACTED` list with a note on why; the test then fails
anywhere it survives, including UI copy, docs, `SKILL.md` and code comments. It caught
seven instances the first time it ran.

## The one thing to know before you change the model

`npm test` runs a **golden transcript** test. `scripts/paper-figures.mjs` regenerates
every number the paper publishes, deterministically, from pinned feed snapshots. The
test diffs its output against `test/golden/paper-figures.txt`.

If you change the cost model, the catalogue or the throughput fit, **that test will
fail, and it is supposed to.** It is telling you which published figures your change
moves. When you have satisfied yourself the new numbers are right:

```bash
npm run test:update
```

Then say in your pull request **which figures moved and why**. A changed golden file
with no explanation is the only thing a reviewer cannot check for you.

## Where the numbers come from

The paper's tables are computed against *pinned* feed snapshots so its published
figures stay reproducible; the app reads live feeds. Those two drift apart, by
design, and a weekly job measures the gap and files it as an issue rather than
silently fixing it:

```bash
npm run paper:drift      # what would re-pinning the feeds move today?
```

The free feeds are also observed daily into an append-only log committed to this
repository (`data/observations/`), which is the only thing here that can answer
"is self-hosting actually getting cheaper". Two rules govern all of it:

- **Cadence follows cost.** Free sources run on a timer. Anything that spends
  money — the GPU benchmark sweep — runs only on a human dispatch, never a cron.
- **Provenance is recorded, never assumed.** A reading taken from a cached
  snapshot is never logged as if an upstream confirmed it today.

**Do not commit refreshed snapshots in a feature PR.** The files under `server/`
ending in `snapshot.json`, `price-history.json` and the `paper-*.json` pins are
maintained by `.github/workflows/refresh-data.yml`. Running `npm run refresh:*`
locally is harmless, but committing the output puts unrelated data churn in your
diff and can fail CI on arithmetic your change never touched — which is what
happened to the first contributor PR here. If you have already committed them:

```bash
git checkout origin/main -- server/*snapshot.json server/price-history.json
```

If you run a measurement, add an entry to
**[docs/measurement-log.md](docs/measurement-log.md)** — the command, the box, the
cost, what it found, and anything it changed. Include it even if it failed; most of
the entries there are failures, and each one bought a fix. A result whose
circumstances were not written down at the time becomes an anecdote with a number
attached, which is what the paper criticises in published benchmarks.

Read **[docs/data-pipeline.md](docs/data-pipeline.md)** before adding a data
source or changing how one is refreshed. It covers the log format, the gate that
protects it, and the re-pin ritual for moving the paper.

## What is most useful

**Correcting the KV-cache architecture table.** The highest-value contribution, and
it needs no knowledge of this codebase. `KV_ARCH` in `client/src/hwdata.js` holds
attention parameters that are `published` for 16 of 55 catalogue models; the other 39
are estimated, and the estimates drive fleet sizing directly. Count grades, not rows:
the table has more rows than that, two of which carry their own `estimate` basis.
One model card, four numbers, one citation.
See [the tracking issue](../../issues) and `docs/kv-architecture-wanted.md`.

**Adding a model to the catalogue.** New open-weight releases go stale fast. See
`MODELS` in `client/src/hwdata.js`.

**A measured throughput anchor.** The weakest layer in the whole model, and the
harness is written and waiting: `npm run bench` sweeps tensor parallelism and
concurrency, records every confounder, and `npm run bench:ingest` tells you which
published figures your measurement moves. See
[`docs/benchmark-protocol.md`](docs/benchmark-protocol.md). If you have access to a
multi-GPU box, this is the single most valuable thing anyone can contribute — and
a result that contradicts the paper is more welcome than one that confirms it.

**Telling us a number is wrong.** Open an issue with the number, where you got
yours, and how it was produced. The paper has been corrected this way repeatedly and
the history is in git.

## House style

The code is commented for *why*, not *what*. If a constant is assumed rather than
measured, say so where it is defined — several already do, and that honesty is the
point of the project. Match the surrounding style; there is no linter and no
formatter, deliberately.

Every number a user sees must trace to an input or a dated feed. A pull request that
introduces an unsourced constant will be asked where it came from.

## Who you are building for

Five people arrive here for different reasons, and when two of them want different
things, [`docs/personas.md`](docs/personas.md) says which order to resolve it in.
Worth two minutes before a UI or docs change — it also lists the path each one walks,
so you can walk it yourself and see what you broke.

## Claiming issues

Comment on anything you want and it's yours — we'll assign it. No form, no waiting
for approval.

**Take as many as you like.** There's no cap and we'd rather you took five than one.
If you want a whole milestone, say so. This project's problem is not too many people
reaching for the same work.

Two things that help a batch actually land:

- **Ask for the order.** Some issues unblock others — the share buttons are pointless
  until links preview properly, and the dynamic card needs the static one to fall back
  to. We'll tell you which one to do first so the batch ships instead of stalling.
- **Say when you're stuck or out of time.** That's normal and useful, and it costs you
  nothing — we'll unassign and you can pick it up again later. Going quiet is the only
  version that wastes anybody's time.

Nothing reserves an issue except an assignment, and nothing is held against you for
dropping one.

## Sign your commits

Commit with `-s`:

```bash
git commit -s -m "your message"
```

That appends a `Signed-off-by:` line. By adding it you assert the
[Developer Certificate of Origin](DCO) — in short, that you wrote the work, or
otherwise have the right to contribute it under this project's licence. It is one
line, there is nothing to sign, and no copyright is assigned to anyone.

**This project has two licences, and your sign-off covers both:** code under
Apache-2.0, and prose or data under CC BY 4.0 — the paper, the essays, and
everything in [`data/`](data/LICENSE), including a benchmark you submit. That used
to be one sentence at the very end of this file, which is not where anybody reads
it. If you are submitting a measurement,
[`data/benchmarks/README.md`](data/benchmarks/README.md) spells out what gets
published alongside it and for how long.

Forgot? Nothing is lost:

```bash
git commit --amend -s --no-edit && git push --force-with-lease   # last commit
git rebase --signoff origin/main && git push --force-with-lease  # whole branch
```

CI checks it and tells you which commits are missing it. A DCO rather than a CLA
because a CLA asks a stranger to sign a legal document before their first patch,
and that is friction this project would rather not impose.

## How your PR gets reviewed

A human merges, but you may get a first pass from Claude within a minute or two of
opening the PR — it reads [`.github/REVIEW.md`](.github/REVIEW.md), which is a list
of traps specific to this project rather than generic advice.

It is **advice, not a gate.** Nothing it says is a required check, and it is wrong
sometimes. Push back in the thread if it is; that is a normal part of review here.
Mention `@claude` on the PR to ask for another look, or a question about a specific
line.

If it misses something it should have caught, the fix is a line in `REVIEW.md` — it
starts each run with no memory of previous ones, so anything worth knowing has to
live in the repository.

## Pull requests

- Branch from `main`, keep it focused, and describe what changed and why.
- Commits are signed off (see above). CI will tell you if one is not.
- `npm test` must pass. CI runs it on Node 20, 22 and 24.
- If the golden transcript changed, explain the diff.
- Data snapshots under `server/` are refreshed by automation; you should not need to
  edit them by hand. `server/paper-*.json` are pinned deliberately so the paper stays
  reproducible — changing them is a separate, explained PR.

## Credit, and when a contribution becomes co-authorship

This project produces a cited paper as well as software, so credit is explicit:

- **Code, docs, bug reports, data corrections** — named in the release notes and the
  contributor list.
- **A measured benchmark that becomes an anchor** — named in the dataset record and
  the paper's acknowledgements, with your run cited.
- **Substantive research** — a new section, a result that changes a conclusion,
  analysis that would not exist without you — **co-authorship** on the next version
  of the paper, agreed by discussion *before* the work starts.

If you think your idea is in the third category, open an issue and say so. That
conversation is far easier before the work than after it.
[GOVERNANCE.md](GOVERNANCE.md) has the full policy, including conflict of interest —
if you work for a GPU provider, a neocloud, a gateway or a lab whose model is in the
catalogue, please say so in your first pull request. It does not disqualify you; it
just has to be visible.

## Questions

Use [Discussions](../../discussions) to ask anything, propose a direction, or argue
with the paper. Issues are for specific, actionable things.

By contributing you agree your code is Apache-2.0-licensed and any prose or data is
CC BY 4.0, matching the repository.
