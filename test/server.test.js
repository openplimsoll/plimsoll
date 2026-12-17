// HTTP route tests.
//
// These exist because of a near miss. Dependabot proposed Express 4 -> 5 with every
// check green, and the suite at the time did not start the server even once. Express
// 5 moves to path-to-regexp v8, where a bare `*` is no longer a valid path: both
// `app.all('/api/*')` and the `app.get('*')` SPA fallback throw at startup. The
// upgrade would have passed CI and taken the site down on deploy.
//
// So the first assertion here is the one that matters: the server starts at all.
// Everything after it is the contract the frontend and the paper's links depend on.

import { test, describe, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
// Some assertions only make sense against a built frontend, and `npm test` runs
// before `npm run build` in a clean checkout.
const hasDist = existsSync(join(ROOT, 'dist', 'index.html'))
let srv
let BASE

// Starts a server on an OS-assigned port and returns its base URL.
//
// Hand-picked port ranges were a mistake. node --test runs files in parallel, and
// an interrupted run leaves Express processes alive — `kill` sends SIGTERM, which
// Express ignores while keep-alive sockets are open. 15 orphans were found holding
// ports across every range this suite used. A test that binds "its" port and
// reaches an orphan instead fails as a product bug: a 301 from a forwarder where a
// 200 was expected, or a 30-second health-check wait that something else answers.
//
// PORT=0 lets the OS pick a port nothing holds, and the server prints the port it
// actually bound. No ranges to partition, no orphan to collide with.
async function startServer(env = {}) {
  const proc = spawn(process.execPath, [join(ROOT, 'server', 'index.js')], {
    cwd: ROOT,
    env: { ...process.env, PORT: '0', NODE_ENV: 'test', ...env },
    stdio: ['ignore', 'pipe', 'pipe']
  })
  let log = ''
  const collect = (d) => { log = (log + d.toString()).slice(-4000) }
  proc.stdout.on('data', collect)
  proc.stderr.on('data', collect)

  let exited = null
  proc.on('exit', (code) => { exited = code })

  const deadline = Date.now() + 30000
  while (Date.now() < deadline) {
    if (exited !== null) throw new Error(`server exited with ${exited} before listening:\n${log}`)
    const m = log.match(/listening on :(\d+)/)
    if (m) {
      const base = `http://127.0.0.1:${m[1]}`
      try {
        const r = await fetch(`${base}/api/health`)
        await r.text()
        if (r.ok) return { proc, base, log: () => log }
      } catch { /* bound but not answering yet */ }
    }
    await new Promise((r) => setTimeout(r, 100))
  }
  throw new Error(`server never answered /api/health within 30s:\n${log}`)
}

// SIGKILL, not the default SIGTERM: Express holds keep-alive sockets and ignores
// SIGTERM until they drain, so the child survives, its piped stdio stays an active
// handle, and the runner hangs after every assertion has already passed. Plain
// kill() is also how the orphans above were created.
const stopServer = (s) => { if (s?.proc && !s.proc.killed) s.proc.kill('SIGKILL') }

before(async () => {
  srv = await startServer()
  BASE = srv.base
})

after(() => stopServer(srv))

describe('the server starts and routes resolve', () => {
  test('health check answers', async () => {
    const res = await fetch(`${BASE}/api/health`)
    assert.equal(res.status, 200)
    assert.deepEqual(await res.json(), { ok: true })
  })

  test('the API index lists its routes', async () => {
    const res = await fetch(`${BASE}/api`)
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('content-type')?.includes('application/json'), true)
  })

  test('the measurement schema is served as JSON', async () => {
    const res = await fetch(`${BASE}/schema/measurement.schema.json`)

    assert.equal(res.status, 200)
    assert.equal(res.headers.get('content-type')?.includes('application/json'), true)

    const schema = await res.json()
    assert.equal(schema.$id, 'https://plimsoll.onrender.com/schema/measurement.schema.json')
  })

  test('API responses carry the CORS header', async () => {
    const res = await fetch(`${BASE}/api/health`)
    assert.equal(res.headers.get('access-control-allow-origin'), '*')
  })

  test('this server does not redirect, because REDIRECT_TO is unset', async () => {
    // The canonical deployment and the legacy forwarder run the SAME code; the only
    // difference is one environment variable (see legacy-redirect.test.js). If that
    // gate ever inverted, the live site would forward to itself. Asserted here
    // rather than by booting a fourth server, because this server is already the
    // REDIRECT_TO-unset case and spawning more of them is what made CI flake.
    const res = await fetch(`${BASE}/api`, { redirect: 'manual' })
    await res.text()
    assert.equal(res.status, 200)
  })
})

describe('wildcard routes — the Express 5 breakage', () => {
  // Both of these are bare `*` patterns in Express 4 and must be named captures in
  // Express 5. If either regresses, the process will not have started at all and
  // `before` has already failed loudly.
  test('an unknown /api path returns a JSON 404, not the SPA shell', async () => {
    const res = await fetch(`${BASE}/api/definitely-not-a-route`)
    assert.equal(res.status, 404)
    assert.equal(res.headers.get('content-type')?.includes('application/json'), true)
    const body = await res.json()
    assert.ok(body.error || body.message, 'a 404 from the API should say something')
  })

  test('an unknown non-API path falls through to the SPA', { skip: !hasDist && 'dist not built' }, async () => {
    const res = await fetch(`${BASE}/some/deep/client/route`)
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('content-type')?.includes('text/html'), true)
  })

  test('the root serves the app', { skip: !hasDist && 'dist not built' }, async () => {
    const res = await fetch(`${BASE}/`)
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('content-type')?.includes('text/html'), true)
  })

  test('the static OG fallback is a PNG', { skip: !hasDist && 'dist not built' }, async () => {
    const res = await fetch(`${BASE}/og.png`)
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('content-type')?.includes('image/png'), true)
    assert.equal(Buffer.from(await res.arrayBuffer()).subarray(0, 8).toString('hex'), '89504e470d0a1a0a')
  })

  test('dynamic OG previews are rate-limited per forwarded IP', async () => {
    const results = await Promise.all(Array.from({ length: 61 }, async () => {
      const res = await fetch(`${BASE}/og.png?model=qwen-72b`, {
        headers: { 'x-forwarded-for': '198.51.100.42' }
      })
      const status = res.status
      const retryAfter = res.headers.get('retry-after')
      await res.arrayBuffer()
      return { status, retryAfter }
    }))
    const limited = results.filter((result) => result.status === 429)
    assert.equal(limited.length, 1)
    assert.equal(limited[0].retryAfter, '60')
  })
})

// A missing frontend build must be loud, because the implicit version was a silent
// outage: a deploy ran without `npm run build`, sendFile failed into Express's
// default handler, and the site served `404 Not Found` with an `<title>Error</title>`
// body while every API route answered 200. Health checks green, nothing red, no
// failed build. The only way to find it was requesting / by hand.
describe('a deployment with no frontend build says so', () => {
  test('/ returns 503 naming the cause, and the API still works', async () => {
    // An empty directory via DIST_DIR, rather than moving the real dist/ aside.
    // That earlier approach raced other test files and failed in the Docker build
    // with EXDEV, because /app/dist is on a different layer and rename cannot
    // cross devices. This mutates nothing anybody else reads.
    const empty = mkdtempSync(join(tmpdir(), 'plimsoll-nodist-'))
    let s2
    try {
      s2 = await startServer({ DIST_DIR: empty })
      const page = await fetch(`${s2.base}/`)
      const body = await page.text()
      assert.equal(page.status, 503, 'a missing build must not look like a 404')
      assert.match(body, /dist\/index\.html is missing/)
      assert.match(body, /npm run build/, 'the message must name the fix')

      const api = await fetch(`${s2.base}/api/health`)
      assert.equal(api.status, 200, 'the API does not depend on the build')
      await api.text()
    } finally {
      stopServer(s2)
      rmSync(empty, { recursive: true, force: true })
    }
  })
})

describe('the documents the paper links to', () => {
  test('/paper.md serves markdown', async () => {
    const res = await fetch(`${BASE}/paper.md`)
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('content-type')?.includes('text/markdown'), true)
    const body = await res.text()
    assert.match(body, /^# From Free Weights to Reliable Tokens/, 'should be the paper itself')
  })

  test('/paper.pdf serves a PDF inline', async () => {
    const res = await fetch(`${BASE}/paper.pdf`)
    assert.equal(res.status, 200)
    assert.equal(res.headers.get('content-type')?.includes('application/pdf'), true)
    assert.match(res.headers.get('content-disposition') ?? '', /inline/)
    const head = Buffer.from(await res.arrayBuffer()).subarray(0, 5).toString()
    assert.equal(head, '%PDF-', 'should begin with the PDF magic bytes')
  })

  test('/canvas.md and /SKILL.md resolve', async () => {
    for (const path of ['/canvas.md', '/SKILL.md']) {
      const res = await fetch(BASE + path)
      assert.equal(res.status, 200, `${path} should resolve`)
    }
  })
})

describe('data endpoints', () => {
  // These read committed snapshots, falling back when a live feed is unreachable,
  // so they must answer on a machine with no network.
  test('/api/sources describes every data layer', async () => {
    const res = await fetch(`${BASE}/api/sources`)
    assert.equal(res.status, 200)
    const body = await res.json()
    const layers = body.layers ?? body.sources ?? []
    assert.ok(layers.length >= 10, 'expected the full provenance table')
  })
  test('/api/benchmarks discovers committed benchmark runs', async () => {
    const res = await fetch(`${BASE}/api/benchmarks`)
    assert.equal(res.status, 200)

    const body = await res.json()
    assert.ok(Array.isArray(body.runs))
    assert.ok(body.runs.length >= 2)

    for (const run of body.runs) {
      assert.ok(run.filename.endsWith('.json'))
      assert.ok(run.url.startsWith('/api/benchmarks/'))
      assert.ok(run.measuredAt)
      assert.ok(run.environment?.gpuName)
    }
  })

  test('/api/benchmarks serves an individual measurement file', async () => {
    const list = await fetch(`${BASE}/api/benchmarks`)
    const { runs } = await list.json()
    const run = runs[0]

    const res = await fetch(`${BASE}${run.url}`)
    assert.equal(res.status, 200)

    const original = await res.json()
    assert.equal(original.model, run.model)
    assert.equal(original.measuredAt, run.measuredAt)
  })

  test('/api/models returns the catalogue', async () => {
    const res = await fetch(`${BASE}/api/models`)
    assert.equal(res.status, 200)
    const body = await res.json()
    const list = Array.isArray(body) ? body : (body.models ?? [])
    assert.ok(list.length >= 20, 'expected a populated catalogue')
  })

  test('/api/prices always carries an as-of date', async () => {
    const res = await fetch(`${BASE}/api/prices`)
    assert.equal(res.status, 200)
    const body = await res.json()
    // Live or fallback, the contract is that a price never appears undated.
    assert.match(body.asOf ?? '', /^\d{4}-\d{2}-\d{2}$/, 'prices must be dated')
    assert.ok(typeof body.live === 'boolean', 'the response must say whether it is live')
  })
})

describe('SVG model badges', () => {
  test('a known model returns a dated SVG badge with an estimate link', async () => {
    const res = await fetch(`${BASE}/badge/llama-70b.svg`)

    assert.equal(res.status, 200)
    assert.match(res.headers.get('content-type') ?? '', /image\/svg\+xml/)

    const svg = await res.text()
    assert.match(svg, /llama-70b/)
    assert.match(svg, /\$0\.27 \/ 1M tokens/)
    assert.match(svg, /as of 2026-12-13/)
    assert.match(svg, /https:\/\/plimsoll\.onrender\.com\/\?model=llama-70b/)
  })

  test('an unknown model returns 404 instead of inventing a price', async () => {
    const res = await fetch(`${BASE}/badge/unknown-model.svg`)

    assert.equal(res.status, 404)
    assert.match(await res.text(), /No committed snapshot price/)
  })
})

// Every case below was found by walking the API as a machine consumer would —
// no human reading the docs, only the JSON. All of them returned HTTP 200 with a
// fluent, confidently wrong answer, which is the one failure mode a caller cannot
// detect. The status code is as much the contract as the body.
describe('/api/decide refuses inputs it does not understand', () => {
  const decide = (qs) => fetch(`${BASE}/api/decide?${qs}`)

  test('a misspelled workload param is rejected, not silently defaulted', async () => {
    // `requests=200000` used to return the 100k tok/min default's answer — 43.2M
    // tokens/day instead of 500M, a 21x error, under HTTP 200.
    const res = await decide('requests=200000')
    assert.equal(res.status, 400)
    const body = await res.json()
    assert.match(body.error, /unknown query parameter 'requests'/)
    assert.match(body.hint, /dailyRequests/, 'should name the param the caller meant')
    assert.ok(body.acceptedParams.includes('dailyRequests'))
  })

  test('a non-numeric number does not become Infinity in the prose', async () => {
    // Previously: "cost ~Infinity× the neocloud bill at NaN% duty", verdict
    // "neocloud", HTTP 200, no error key.
    const res = await decide('model=llama-70b&dutyPct=banana')
    assert.equal(res.status, 400)
    const body = await res.json()
    assert.match(body.error, /'dutyPct' must be a finite number/)
    assert.equal(body.recommendation, undefined)
  })

  test('a non-numeric peakiness alongside a valid dailyRequests is rejected', async () => {
    // This one only reproduced with dailyRequests present: deriveWorkload divided
    // by NaN, giving mult Infinity, gpus null, duty NaN%.
    const res = await decide('dailyRequests=200000&peakiness=steady')
    assert.equal(res.status, 400)
    assert.match((await res.json()).error, /'peakiness' must be a finite number/)
  })

  test('negative volume does not produce negative money', async () => {
    const res = await decide('model=llama-70b&dutyPct=-50')
    assert.equal(res.status, 400)
    assert.match((await res.json()).error, /out of range/)
  })

  test('a duty cycle above 100% is rejected rather than served on the same fleet', async () => {
    // dutyPct=100000 kept the fleet at 3 GPUs and served 4.3e12 tokens/month on
    // them, flipping the verdict to self-host on impossible throughput.
    const res = await decide('model=llama-70b&dutyPct=100000')
    assert.equal(res.status, 400)
  })

  test('an unknown mode is rejected like an unknown gpu already was', async () => {
    const res = await decide('model=llama-70b&mode=borrow')
    assert.equal(res.status, 400)
    assert.deepEqual((await res.json()).accepts, ['rent', 'own', 'auto'])
  })

  test('an unknown model errors with 400, not 200', async () => {
    const res = await decide('model=totally-fake-model-9000')
    assert.equal(res.status, 400)
    const body = await res.json()
    assert.ok(body.availableModels.length > 20, 'the body should still enumerate the valid set')
    assert.equal(body.status, undefined, 'status belongs in the header, not the payload')
  })

  test('a valid request still answers 200 with a verdict', async () => {
    const res = await decide('model=llama-70b&dailyRequests=200000&avgTokensIn=2000&avgTokensOut=500')
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.match(body.verdict, /^(self-host|neocloud|self-host-required)$/)
    assert.doesNotMatch(body.recommendation, /NaN|Infinity/)
  })

  // The non-numeric path above was closed with a 400. The in-range zero path could
  // not be: resolveWorkload states that `peakTokPerMin=0` ("what does idle cost?")
  // is a question this endpoint must answer. So it answers 200 — and used to answer
  // it with "~Infinity× the neocloud bill" beside a correctly-null per1MUSD. Every
  // parameter set below is inside the published bounds and reproduced it.
  for (const qs of [
    'model=llama-70b&dutyPct=0',
    'model=llama-70b&peakTokPerMin=0',
    'model=llama-70b&dailyRequests=0',
    'model=llama-70b&dailyRequests=200000&avgTokensIn=0&avgTokensOut=0',
    // The sovereign branch quotes its own multiple on a separate line, which is
    // how it survived the first pass over this sentence.
    'model=llama-70b&dutyPct=0&sovereign=true'
  ]) {
    test(`a zero-volume workload is answered without a multiple: ?${qs}`, async () => {
      const res = await decide(qs)
      assert.equal(res.status, 200, 'zero volume is a question, not bad input')
      const body = await res.json()
      assert.doesNotMatch(body.recommendation, /NaN|Infinity/)
      assert.equal(body.neocloud.monthlyUSD, 0, 'precondition: there is no neocloud bill')
      assert.match(body.recommendation, /no billable tokens/)
      // The fixed cost is the whole answer at zero volume, so the sentence that
      // withholds the ratio still has to carry it.
      assert.ok(body.selfHost.monthlyUSD > 0)
      const quoted = body.recommendation.match(/fixed \$([\d,.]+)\/mo/)
      assert.ok(quoted, `recommendation should name the fixed monthly cost: ${body.recommendation}`)
      // Within a dollar, not exact: the prose rounds for reading and the payload
      // rounds to cents. The point is that the sentence quotes the figure beside
      // it rather than a number of its own.
      assert.ok(Math.abs(Number(quoted[1].replace(/,/g, '')) - body.selfHost.monthlyUSD) < 1)
    })
  }

  test('break-even duty is readable against the duty input without a unit trap', async () => {
    const res = await decide('model=llama-8b&dutyPct=51&peakTokPerMin=50000000')
    assert.equal(res.status, 200)
    const { workload, selfHost } = await res.json()
    if (selfHost.breakEvenDutyPct != null) {
      // The whole point: `dutyPct > breakEvenDutyPct` must agree with the verdict.
      // breakEvenDuty 0.51 sitting beside dutyPct 51 did not.
      assert.ok(selfHost.breakEvenDutyPct > 1, 'breakEvenDutyPct must be on the 0-100 scale')
      assert.equal(round2(selfHost.breakEvenDutyPct / 100), round2(selfHost.breakEvenDuty))
      assert.ok(typeof workload.dutyPct === 'number')
    }
  })
})

const round2 = (n) => Math.round(n * 100) / 100

describe('/api/compare says how much of the catalogue it showed', () => {
  test('a truncated comparison is labelled as truncated and carries its caveats', async () => {
    const res = await fetch(`${BASE}/api/compare?limit=3`)
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.equal(body.count, 3)
    assert.ok(body.catalogTotal > 3)
    assert.equal(body.truncated, true)
    // PRD acceptance criterion 6: no throughput number without its caveat. This
    // endpoint emitted selfHostPer1MUSD and breakEvenTokensPerDay with none.
    assert.ok(body.caveats.some((c) => /throughput/i.test(c)), 'throughput figures need their grade')
    assert.ok(body.caveats.some((c) => /\b3 of \d+\b/.test(c)), 'truncation belongs in the caveats too')
  })

  test('an out-of-range limit is rejected rather than clamped in silence', async () => {
    assert.equal((await fetch(`${BASE}/api/compare?limit=-5`)).status, 400)
    assert.equal((await fetch(`${BASE}/api/compare?limit=9999`)).status, 400)
  })

  test('model is not an accepted param here, because it is set per row', async () => {
    const res = await fetch(`${BASE}/api/compare?model=llama-70b`)
    assert.equal(res.status, 400)
    assert.match((await res.json()).error, /unknown query parameter 'model'/)
  })
})

// "Which model can I afford?" — the question the per-model budget view cannot ask,
// and the one every competing budget tool answers. Ours ranked one model at a time,
// which tells a team whether a model they already picked fits, not which to pick.
describe('/api/affordable ranks the catalogue against a budget', () => {
  test('it separates what fits from what does not, and says by how much', async () => {
    const res = await fetch(`${BASE}/api/affordable?dailyRequests=200000&capitalNow=0&monthlyBudget=4000&limit=12`)
    assert.equal(res.status, 200)
    const body = await res.json()

    assert.ok(body.affordableCount > 0, 'something must fit a $4k budget')
    assert.ok(body.affordableCount < body.considered, 'and something must not')
    assert.ok(body.largestAffordable, 'the biggest model that fits is the useful answer')

    const yes = body.models.filter((m) => m.affordable)
    const no = body.models.filter((m) => !m.affordable)
    for (const m of yes) assert.ok(m.monthlyUSD > 0 && m.bestOption, 'an affordable row names its option')
    // A near miss has to be actionable, not just a refusal.
    for (const m of no) assert.ok(m.shortBy, 'an unaffordable row says what it would take')

    // Affordable rows sort first, so the answer is at the top.
    assert.deepEqual(
      body.models.map((m) => m.affordable),
      [...yes.map(() => true), ...no.map(() => false)]
    )
  })

  test('a budget nothing can meet is a result, not an error', async () => {
    const res = await fetch(`${BASE}/api/affordable?dailyRequests=200000&monthlyBudget=1&limit=5`)
    assert.equal(res.status, 200)
    const body = await res.json()
    assert.equal(body.affordableCount, 0)
    assert.equal(body.largestAffordable, null)
    assert.ok(body.models.every((m) => m.shortBy), 'every row still says what it would take')
  })

  test('it carries the assumptions that bias the answer', async () => {
    const body = await (await fetch(`${BASE}/api/affordable?dailyRequests=200000&monthlyBudget=4000&limit=3`)).json()
    assert.ok(body.caveats.some((c) => /resale/i.test(c)), 'the zero-residual bias must be stated')
    assert.ok(body.caveats.some((c) => /cost of capital/i.test(c)), 'and the one that offsets it')
  })
})
