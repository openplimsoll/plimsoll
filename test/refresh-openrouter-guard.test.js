// `npm run refresh:openrouter` run by hand, off CI, used to write a null-stripped
// snapshot over a populated one without complaint. The workflow could be taught to
// refuse; a laptop could not. So the guard lives in server/snapshot-guard.js and the
// refresh writes through it, and this file holds it to that.
//
// The rule that matters most here is the one that does NOT compare: the committed
// snapshot is itself already at 0 of 180 provider records, so a guard built only on
// "did coverage fall by half" can never fire again — zero is not less than half of
// zero. The ZERO rule is what still catches an unauthenticated refresh today, and
// the first test below is the one that proves it on exactly that baseline.

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdtempSync, existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { checkCoverage, coverage, writeSnapshotGuarded } from '../server/snapshot-guard.js'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const TMP = mkdtempSync(join(tmpdir(), 'plimsoll-guard-'))

// `providers` provider records in one endpoint group, the first `withField` of them
// carrying throughput and latency. Null on both is what an unauthenticated call
// returns; the shape is otherwise exactly the snapshot's.
const snapshot = (providers, withField = providers) => ({
  endpoints: {
    'model-a': {
      providers: Array.from({ length: providers }, (_, i) => ({
        provider: `p${i}`,
        in: 0.5,
        out: 1.5,
        throughput30m: i < withField ? 40 + i : null,
        latency30m: i < withField ? 0.4 : null
      }))
    }
  }
})

describe('the coverage rules', () => {
  test('a refresh carrying the field on nothing is refused even when the file it replaces had none either', () => {
    // The committed snapshot's real state since 2026-12-13: 180 records, 0 covered.
    const degraded = snapshot(180, 0)
    const { problems } = checkCoverage(degraded, degraded)
    assert.equal(problems.length, 2, `expected both fields to be refused, got: ${problems.join(' | ')}`)
    assert.match(problems[0], /throughput30m is absent from every one of the 180 provider records/)
    assert.match(problems[0], /OPENROUTER_API_KEY/)
    assert.match(problems[1], /latency30m/)
  })

  test('a refresh that halves the share of records carrying the field is refused', () => {
    const { problems } = checkCoverage(snapshot(100, 100), snapshot(100, 40))
    assert.equal(problems.length, 2)
    assert.match(problems[0], /collapsed from 100\/100 provider records \(100%\) to 40\/100 provider records \(40%\)/)
  })

  test('ordinary churn — a provider leaving — is not a collapse', () => {
    assert.deepEqual(checkCoverage(snapshot(30), snapshot(27)).problems, [])
  })

  test('a partial run is judged on share, not on count', () => {
    // `npm run refresh:openrouter -- 10` pulls a fraction of the catalogue. Counting
    // records would read that as the field vanishing from 170 of them.
    assert.deepEqual(checkCoverage(snapshot(180), snapshot(18)).problems, [])
  })

  test('latency is judged on its own terms, not inferred from throughput', () => {
    const lost = snapshot(30)
    for (const p of lost.endpoints['model-a'].providers) p.latency30m = null
    const { problems } = checkCoverage(snapshot(30), lost)
    assert.equal(problems.length, 1)
    assert.match(problems[0], /latency30m/)
  })

  test('a snapshot that fetched nothing at all is left to the other sanity checks', () => {
    // Zero provider records is an upstream outage, not a stripped field, and the
    // workflow's own snapshot sanity-check is what speaks to it.
    assert.deepEqual(checkCoverage(snapshot(30), { endpoints: {} }).problems, [])
  })

  test('coverage counts provider records, not the endpoint groups they nest in', () => {
    const snap = { endpoints: { a: { providers: [{ throughput30m: 1 }, { throughput30m: 2 }] }, b: { providers: [{ throughput30m: null }] } } }
    assert.deepEqual(coverage(snap, 'throughput30m'), { covered: 2, total: 3, share: 2 / 3 })
  })
})

describe('the guarded write', () => {
  const write = async (name, before, after, opts) => {
    const path = join(TMP, `${name}.json`)
    if (before) writeFileSync(path, JSON.stringify(before))
    await writeSnapshotGuarded(path, after, { log: () => {}, ...opts })
    return path
  }

  test('it refuses to overwrite a populated snapshot with a stripped one', async () => {
    const path = join(TMP, 'refuse.json')
    writeFileSync(path, JSON.stringify(snapshot(30)))
    await assert.rejects(
      () => writeSnapshotGuarded(path, snapshot(30, 0), { log: () => {} }),
      /Refusing to write/
    )
    assert.equal(coverage(JSON.parse(readFileSync(path, 'utf8')), 'throughput30m').covered, 30,
      'the file on disk was overwritten by a write that was supposed to have been refused')
  })

  test('--force is the documented way through, and says so when taken', async () => {
    const path = join(TMP, 'forced.json')
    writeFileSync(path, JSON.stringify(snapshot(30)))
    const said = []
    await writeSnapshotGuarded(path, snapshot(30, 0), { force: true, log: (l) => said.push(l) })
    assert.equal(coverage(JSON.parse(readFileSync(path, 'utf8')), 'throughput30m').covered, 0)
    assert.ok(said.some((l) => l.includes('--force')), said.join('\n'))
  })

  test('a healthy refresh is written', async () => {
    const path = await write('healthy', snapshot(30), snapshot(31))
    assert.equal(coverage(JSON.parse(readFileSync(path, 'utf8')), 'throughput30m').covered, 31)
  })

  test('a first run with no file to compare against is still held to the zero rule', async () => {
    const path = join(TMP, 'first.json')
    await assert.rejects(() => writeSnapshotGuarded(path, snapshot(30, 0), { log: () => {} }), /absent/)
    assert.equal(existsSync(path), false)
    await writeSnapshotGuarded(path, snapshot(30), { log: () => {} })
    assert.equal(coverage(JSON.parse(readFileSync(path, 'utf8')), 'throughput30m').covered, 30)
  })
})

// --- the script, end to end -------------------------------------------------
//
// The rules above are only worth their lines if the refresh actually writes through
// them. Running the real script against a stubbed OpenRouter and a scratch snapshot
// path is the only way to know that; asserting the source imports the module would
// pass just as well with the import unused.

const endpointPayload = (populated) => ({
  data: {
    endpoints: [{
      provider_name: 'Stub', quantization: 'fp8', context_length: 128000,
      pricing: { prompt: '0.0000005', completion: '0.0000015' },
      uptime_last_30m: 99.9, uptime_last_1d: 99.5, uptime_last_5m: 100, status: 0,
      throughput_last_30m: populated ? { p50: 42, p90: 70 } : null,
      latency_last_30m: populated ? { p50: 0.4, p90: 0.9 } : null
    }]
  }
})

const stub = (populated) => 'data:text/javascript,' + encodeURIComponent(`
  import { OR_MODEL_MAP } from ${JSON.stringify(new URL('../server/openrouter.js', import.meta.url).href)}
  const ids = Object.values(OR_MODEL_MAP).map((alts) => alts[0])
  const reply = (body) => ({ ok: true, status: 200, json: async () => body })
  globalThis.fetch = async (url) => {
    const path = String(url).replace('https://openrouter.ai/api/v1', '')
    if (path === '/models') return reply({ data: ids.map((id) => ({ id, name: id, context_length: 128000, pricing: { prompt: '0.0000005', completion: '0.0000015' } })) })
    if (path === '/providers') return reply({ data: [{ name: 'Stub', slug: 'stub', headquarters: 'US' }] })
    if (path.endsWith('/endpoints')) return reply(${JSON.stringify(endpointPayload(populated))})
    throw new Error('the refresh asked for an unstubbed path: ' + path)
  }
`)

function runRefresh({ populated, existing, args = ['2'] }) {
  const path = join(TMP, `script-${populated}-${args.join('')}.json`)
  writeFileSync(path, JSON.stringify(existing))
  const result = spawnSync(
    process.execPath,
    ['--import', stub(populated), join(ROOT, 'server/refresh-openrouter.js'), ...args],
    { encoding: 'utf8', timeout: 30000, env: { ...process.env, OPENROUTER_SNAPSHOT_PATH: path } }
  )
  assert.ifError(result.error)
  return { ...result, written: JSON.parse(readFileSync(path, 'utf8')) }
}

describe('npm run refresh:openrouter, run by hand', () => {
  test('an unauthenticated refresh exits non-zero and leaves the committed snapshot alone', () => {
    const run = runRefresh({ populated: false, existing: snapshot(30) })
    assert.notEqual(run.status, 0, `the refresh wrote a stripped snapshot and was happy about it:\n${run.stdout}`)
    assert.match(run.stderr, /Refusing to write/)
    assert.equal(coverage(run.written, 'throughput30m').covered, 30,
      'the snapshot on disk was replaced by the refusal path')
  })

  test('--force writes anyway, for the human who has looked at the diff', () => {
    const run = runRefresh({ populated: false, existing: snapshot(30), args: ['2', '--force'] })
    assert.equal(run.status, 0, run.stderr)
    assert.equal(coverage(run.written, 'throughput30m').covered, 0)
  })

  test('an authenticated refresh writes, and the flag did not eat the model limit', () => {
    const run = runRefresh({ populated: true, existing: snapshot(30) })
    assert.equal(run.status, 0, run.stderr)
    assert.equal(run.written.counts.catalogMatched, 2, 'the `2` argument did not limit the run')
    assert.ok(coverage(run.written, 'throughput30m').covered > 0)
  })
})
