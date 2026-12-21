# Observation Logs

This directory contains the append-only history of the project's free price and capacity feeds: token prices, GPU spot rates, and OpenRouter provider details.

**Licence.** CC BY 4.0, like everything under `data/` — see [`../LICENSE`](../LICENSE). Reuse it for anything, including commercially, with attribution. The readings are derived from upstream feeds this project does not own (LiteLLM, Vast.ai, OpenRouter), which carry their own terms; `NOTICE` and `METHODOLOGY.md` name each one.

The logs are committed to the repository as JSON Lines (`.jsonl`) files. Each line is an independent JSON object, making the history easy to read, search, and process without credentials or a database.

## Directory layout

Each source has its own directory, with one file per month:

```text
data/observations/
|-- gpu-prices/
|   `-- YYYY-MM.jsonl
|-- openrouter/
|   `-- YYYY-MM.jsonl
`-- token-prices/
    `-- YYYY-MM.jsonl
```

Records use `YYYY-MM-DD` dates and are appended in chronological order. Existing history is not overwritten.

## Two kinds of records

The `k` field identifies the kind of record. The log uses two kinds to capture both **what changed** and **whether the pipeline checked for changes**.

### `obs` — a value changed

An observation (`obs`) records a value when it is first seen or when a previously recorded value changes. It contains:

- `id`: the model or GPU identifier.
- `v`: the current value.
- `was`: the previous value, so readers can see what changed without scanning backwards through the log.
- `first: true`: marks the first recorded value for an identifier, when there is no previous value.

For example:

```json
{"k":"obs","t":"2026-11-30","id":"a100","v":{"median":0.84,"min":0.36,"max":1.94,"n":45},"was":{"median":0.83,"min":0.36,"max":1.94,"n":44}}
```

**Why record changes only?** A daily snapshot of around 400 models would produce approximately 17 MB of mostly identical data per year. Recording only movements turns the log into a useful changelog and keeps the history to roughly 1 MB per year.

### `digest` — a collection run

A digest (`digest`) summarises a collection run, including how many items were checked and how many changed.

For example:

```json
{"k":"digest","t":"2026-11-30","checked":6,"moved":1,"asOf":"2026-11-30","live":true}
```

**Why record digests?** A day with no changes should not look the same as a collection job that has stopped running. Without a digest, silence is ambiguous. The digest provides evidence that the pipeline ran and records how many items it checked.

Depending on the source and run, a digest can also contain:

- `live`: records whether the price feed was read from the live upstream source (`true`) or a committed offline fallback (`false`). A fallback reflects what the app would serve, but it is not evidence that upstream reported that value today.
- `belowThreshold`: records the number of changes detected but deliberately not written as `obs` records. GPU offer counts fluctuate as listings come and go, so only a shift of at least 25% is recorded. This discloses suppressed changes rather than silently dropping them.
- `asOf`: the date of the underlying feed or snapshot, which may differ from the date the log record was written.

Not every digest contains every field; optional fields depend on the source and the result of the run.

**Source cadence matters:** OpenRouter reads a snapshot refreshed weekly. Unlike sources that write a digest on every run, OpenRouter writes nothing when its snapshot has not changed. Writing a daily digest in that situation would imply a daily verification that never happened.

## Validation

Run the observation-log check from the repository root:

```bash
npm run observe:check
```

The check validates that log lines contain parseable JSON, use recognised record kinds and valid dates, belong to the correct monthly file, follow chronological order, and that each monthly file contains at least one digest.

For the full explanation of the collection process and its design decisions, see [The observation log — Data pipeline, §3](../../docs/data-pipeline.md#3-the-observation-log).