# Measurements

Every measured throughput run this project holds. **This is the measurements
folder** — it sits under `data/` because the committed snapshots the paper reads
live there too, and the benchmark scripts have always written here.

These are the only throughput numbers in the repository that were measured rather
than read from somebody else's blog post. The model's throughput layer is currently
graded `published`, which is its weakest grade and the one thing a determined reader
can dismiss. Every file added here moves that.

## How to submit

**1. Measure.** Less than you would think. [`../../docs/credentials.md`](../../docs/credentials.md)
lists free routes — Kaggle, Colab, university allocations — and paid ones. You do
**not** need eight GPUs, and you do not need an hour: the model has no batch-size
term at all, so a single-GPU concurrency sweep closes a real gap on its own.

The first measurement in this folder cost **$0.04** — one RTX A4000 at $0.09/hr for
27 minutes, most of it spent pulling the container image. A small model on one cheap
card is a genuine contribution, not a toy.

```bash
# on the GPU box, with vLLM installed
node scripts/benchmark-tp.mjs --model Qwen/Qwen3-30B-A3B --precision fp8 \
  --tp 1 --conc 1,8,32,64,128,256 --prompts 32
```

**`--prompts` matters more than it looks.** The default is 200 requests per cell,
raised to `concurrency × 2` when that is larger — so it only ever binds the *low*
concurrency cells, and those are the serial ones. 200 prompts at concurrency 1 is
200 sequential generations, about a quarter of an hour for a single cell. Three
rented runs died that way before the cause was understood.

Or rent one automatically — pricing needs no account:

```bash
npm run bench:cloud -- --survey     # what is on the market today
npm run bench:cloud -- --dry-run    # the cheapest box that fits, and the cost
```

**2. Add who you are.** Open the JSON and fill in `submitter`:

```json
"submitter": { "name": "Your Name", "github": "yourhandle", "affiliation": "optional" }
```

State an affiliation if you work for a GPU provider, a neocloud, a gateway or a lab
whose model is in the catalogue. It does not disqualify the result — people running
this infrastructure know things the rest of us do not. It just has to be visible.

**What you are granting.** This was not written down anywhere a submitter would see
it until December 2026, and the submission path collects a name and sometimes an
employer, so it is worth five lines.

- The measurement is published under **CC BY 4.0**, like everything else under
  `data/` ([`../LICENSE`](../LICENSE)). Anyone may reuse it with attribution.
- `submitter.name`, `submitter.github` and `submitter.affiliation` are published
  permanently and travel with the file, including into any archived deposit. That is
  deliberate: a measurement nobody can question is not evidence, and the inability to
  question published benchmarks is this project's main complaint about them.
- Your `Signed-off-by` line is the certification that you have the right to
  contribute it ([`../../DCO`](../../DCO)). There is nothing to sign and no copyright
  is assigned.
- Nothing here grants anything about the hardware, the engine or the model. Those are
  named, not licensed.

If your employer's rules make any of that a problem, say so in the pull request
rather than quietly dropping the affiliation — a submission with a stated constraint
is more useful than one with a hole in it.

**3. Check it.**

```bash
npm run bench:validate -- data/benchmarks/<your-file>.json
npm run bench:ingest   -- data/benchmarks/<your-file>.json   # what it does to the paper
```

**4. Open a pull request** with the JSON file. CI validates every submission.

## What the validator insists on

Not style — substance. A file with the right keys is easy to write; a run whose
numbers hold together is not.

- **The interconnect, on any multi-GPU run.** NVLink and PCIe answer different
  questions about tensor parallelism, and published benchmarks almost never say
  which. This is the single most common omission.
- **Engine and version.** Throughput moves by roughly 2× per serving-engine
  generation, so an unversioned number cannot be compared.
- **Internal consistency.** Output throughput cannot exceed total; p99 cannot sit
  below p50; the tensor-parallel degree cannot exceed the GPUs present.
- **Behaviour like a serving stack.** A curve that stays flat from concurrency 1 to
  256 earns a warning: continuous batching should scale there, and a flat curve
  usually means the load generator was the bottleneck, not the server.

Keep failed rows in the file. A sweep with holes is more honest than one quietly
trimmed.

## `verified` means somebody else got the same answer

Every submission starts `"verified": false`. A single run is one machine on one day —
it could be a careful measurement, or a throttled box, or a misconfigured client, and
nothing in the file distinguishes those.

It becomes verified when a **second, independent** submitter reproduces the same
configuration:

```bash
npm run bench:verify -- data/benchmarks/original.json data/benchmarks/reproduction.json --write
```

Default tolerance is 25%, deliberately loose: throughput varies with driver, cooling,
host CPU and neighbours on a shared machine, and a tolerance tight enough to reject
honest variation would make the flag meaningless. The same person submitting twice is
rejected — that is repetition, not verification.

**If two careful runs disagree, that is a result, not a failure.** It means something
differs that neither file records, and finding out what is worth more than the
agreement would have been.

## The contract

[`../../schema/measurement.schema.json`](../../schema/measurement.schema.json) —
every field, what it means, and why it is required.
