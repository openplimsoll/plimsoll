# Changelog

What changed, and why. Entries are grouped by what a reader would notice, not by the
area of the codebase they touched.

Where a change was forced by evidence — a measurement, a feed moving, a run failing —
the evidence is named. Where a claim was **withdrawn or weakened**, that is stated
plainly rather than quietly edited, because a document with a DOI should not revise
itself silently. The full run-by-run record is in
[docs/measurement-log.md](docs/measurement-log.md).

## Unreleased

### The project now measures things

- **First measured throughput data** (`data/benchmarks/`). Two single-GPU sweeps of
  Qwen3-0.6B at fp16 under vLLM 0.34.0, on an RTX A4000 and an RTX 4060 Ti, $0.04
  each. Throughput spans **11.0× from concurrency 1 to 32** — the first number put
  on the concurrency term §10 admits the cost model lacks. Across the two cards the
  scaling *shape* agrees to 4.7% while the *level* differs by 26.9%.
- Neither is `verified`, and that is the mechanism working: both are by one operator,
  so `bench:verify`'s independence check refuses them. A second operator can earn it
  for about five cents.
- The throughput grade stays **`published`**, not `measured`. The catalogue has no
  entry for a 0.6B model or a workstation card, so these anchors do not apply to it.
  Promoting the grade here would be the overclaim the project exists to criticise.

### The paper moved, deliberately

- **§13 reports the experiment it previously said had not been run.** Throughput and
  latency disclosure was published as 0% and read as a market-transparency finding;
  that reading was withdrawn on the grounds that the snapshot was unauthenticated.
  Re-measured with a key: **94% of endpoints carry both**. The zeroes measured our
  access, not the market.
  The corrected finding is sharper than the withdrawn one — performance is visible
  but no provider self-reports it, and **the same weights are served between 12 and
  619 tokens/sec across 22 providers, a 52× spread**. A 52× spread cannot be a
  property of the weights.
- **§8 was corrected against itself.** Observed 30-minute uptime was cited at
  27%–100% as evidence that operational competence varies widely. One quarter later
  the range is 87%–100% with a median of 100%. The feed cannot distinguish a
  tightening market from a transient outage in a weekly sample, so §8 now says
  short-window uptime is too volatile to carry that argument. The durable form rests
  on hardware failure rates, which are unaffected.
- Scoped with a new `refresh:paper --snapshot-only`, so a finding living entirely in
  §13 does not have to restate every price-driven table to be published.
- **Six places still said what the paper had already corrected.** None changes a
  computed figure; each was prose that lagged the model or the paper.
  - The README quoted a loaded range of 1.7-8.2x and bare compute of 0.15-1.8x, and
    put Gemma 4 31B on one card. Table 1 gives 1.7× to 3.0×, 0.07× to 0.48×, and two
    cards; 8.2 appears nowhere in the generated transcript.
  - §12.6 and the talk abstract still carried the withdrawn workload-shape spread
    (computed from the 6.0× upper bound §5.1 withdrew). Both now give 1.7× to 3.9×,
    and both phrasings are held by `test/paper-consistency.test.js`, which had
    missed them because it matched a different wording.
  - §4's grade table still counted four layers as `measured` and one `estimate`,
    on the definition Appendix A retired. It now reads 0 / 4 observed / 3 / 6 / 2,
    matching Appendix A row for row.
  - §8 said KV-cache architecture is not priced. §6 prices it, from parameters
    published for 16 of 55 models and estimated for 39.
  - §10 and register entry A-8 said prefix caching is absent on the self-host side.
    §5.1 credits it to both sides; Table 1 credits it to neither.
  - Figure 6's description said the elasticity near a riser "exceeds two". The figure
    and its caption both print 1.76.

### The data has a memory

- **`npm run observe`** appends the free feeds to `data/observations/<source>/YYYY-MM.jsonl`,
  committed to the repo. Rows are written only when a value moves; one digest line
  per source per run is written regardless, so a quiet day is distinguishable from a
  job that broke in August. Daily snapshots of ~400 models would be 17 MB/year; this
  is about a megabyte.
- **Provenance is recorded, never assumed.** The price digest carries `live: true|false`
  so a reading off the offline fallback is never mistaken for upstream confirming it
  today, and the OpenRouter source — which reads a weekly snapshot — writes *nothing*
  when that snapshot has not moved, rather than logging a daily verification that
  never happened.
- **`npm run paper:drift`** regenerates every published figure against the live feeds
  and reports what re-pinning today would move. It changes nothing. A weekly workflow
  keeps **one** issue updated in place, because a job that opens a fresh issue every
  Monday teaches everyone to ignore it.
- Cadence follows cost: free sources run on a timer, anything that spends money runs
  only on a human dispatch. See [docs/data-pipeline.md](docs/data-pipeline.md).

### The app stopped contradicting the paper

- The app asserted that **nobody publishes throughput or latency** in five places,
  including a warning-styled statistic that rendered `94%` under a heading saying the
  opposite. `/api/openrouter` was shaping price, precision and uptime and discarding
  throughput and latency entirely.
- `byModel` now carries both as median/min/max across providers, and the Parity
  section's premise is corrected rather than deleted — it never was "nobody publishes
  speed", it is that no provider *self-reports* it.
- New caveat states explicitly that gateway throughput is **not** like-for-like with
  a self-host estimate. Presenting it as a direct comparison would be a worse error
  than the one being fixed.

### Measurement harness

Nine defects, each located by spending money. Full table with causes in the
measurement log.

- Provisioning no longer consumes the measurement budget: a money cap runs from
  billing start, a sweep budget from sweep start, and a sweep that cannot finish is
  refused rather than launched.
- A failed run now explains itself. vLLM's output streams to a log on the box and is
  fetched on any empty result; previously it lived in memory behind an error that
  fired after 45 minutes — longer than any sweep budget, so the failure path was
  unreachable by construction.
- A host that cannot start the container is given back immediately instead of billed
  for the full cap while its status sits at `created`.
- `--avoid <machine>` skips a bad host, because ranking is deterministic and the
  cheapest broken machine otherwise wins every retry.
- The container image is charged to the job-cost estimate. Counting it flips the
  ranking: a $0.10/hr box on a 7 Gbps link beats a $0.09/hr box on 898 Mbps. That is
  the same argument the paper makes about neoclouds, and the ranking had been making
  the error it exists to avoid.
- **A cloned historical result could be returned as a fresh measurement.** Fixed; see
  the measurement log, because it is the most serious defect found.
- Result filenames carry the time. `date+gpu+model` collided on exactly the case
  `verified` is built around: two independent runs of one configuration on one day.
- `--prompts` and `--submitter` reach the box. Neither did, and the second meant
  every cloud run was `unattributed` and so could never be verified.
- `ingest-benchmarks.mjs` no longer reports a single-TP run as having **supported**
  the §6 tensor-parallelism claim. The ratio was 1.00 by construction, and a vacuous
  confirmation of a published claim is the worst thing that script could print,
  because it reads like evidence.

### Testing and release engineering

- Express 5 upgrade closed 3 advisories. CI was green while the server could not
  start at all — `app.all('/api/*')` throws under path-to-regexp v8 and nothing in
  the suite started the server. 14 HTTP tests now exist, the first of which asserts
  that `listen` is reached.
- A syntax gate parses all source files with esbuild, after `npm test` twice passed
  while the build was broken by invalid JSX.
- CI fails on skipped tests; it previously reported 29 passed / 2 skipped as success.
- `paper-consistency.test.js` enforces that the app may not repeat a claim the paper
  has retracted. It found seven surviving instances on first run — and, writing this
  release, caught a retracted phrase in the new pipeline documentation's own
  explanation of that test.
- The observation log is validated in CI and before every automated commit:
  parseable, known kinds, right month, chronological, at least one digest per file.

### Documentation

- [docs/measurement-log.md](docs/measurement-log.md) — every paid run, its cost, its
  finding, and what changed as a result. Failures included.
- [docs/data-pipeline.md](docs/data-pipeline.md) — the contributor-facing design:
  what runs when, why rows are change-only, how provenance is recorded, and the
  re-pin ritual.
- The recommended smoke-test command was wrong — it omitted `--prompts`, so anyone
  following it would sit on one serial cell until their budget expired, which is what
  happened here twice. Corrected, with a table of observed failure modes.
- `data/benchmarks/README.md` claimed a rented sweep costs "about $4". Measured: four
  cents. A hundredfold overestimate is a deterrent, not a caution.
