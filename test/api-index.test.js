// GET /api claims to list every endpoint. This checks that the claim is true.
//
// It was not. /api/benchmarks — the only `measured` evidence this project owns, two
// runs that cost $7.86 — was missing from API_INDEX while the /api 404 body told
// callers "GET /api lists every available endpoint" and handed them that same
// incomplete list. An agent discovering the API the way SKILL.md directs could not
// reach the measurements at all. /api/health, /api/stats and /api/subscribe were
// missing with it.
//
// The list is derived from server/index.js rather than kept by hand, because a list
// kept by hand is exactly how four routes went missing from one kept by hand.

import { test, describe } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

import { API_INDEX } from '../server/api.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')

// Every `app.get('/api...')` / `app.post('/api...')` in the server, as METHOD PATH —
// the same spelling API_INDEX.endpoints uses for its keys, including ':filename'.
// app.use is deliberately not matched: those are the CORS preamble, the rate limiter
// and the 404 handler, none of which is an endpoint a caller can ask for.
function routesInServer() {
  const src = readFileSync(join(ROOT, 'server', 'index.js'), 'utf8')
  const found = new Set()
  for (const m of src.matchAll(/^app\.(get|post|put|patch|delete)\(\s*'(\/api[^']*)'/gm)) {
    found.add(`${m[1].toUpperCase()} ${m[2]}`)
  }
  return found
}

describe('the API index lists every route the server serves', () => {
  test('the route list is derived, and it is not empty', () => {
    // §5 of REVIEW.md: a validator must not be able to report success without the
    // evidence existing. A regex that stops matching would otherwise turn this whole
    // file into a test that passes because it checked nothing.
    const routes = routesInServer()
    assert.ok(routes.size >= 15, `expected the server's /api routes, found ${routes.size}`)
    assert.ok(routes.has('GET /api/benchmarks'), 'the route this test exists for must be found')
    assert.ok(routes.has('POST /api/subscribe'), 'POST routes must be found too, not only GET')
  })

  test('no route is missing from the index', () => {
    const missing = [...routesInServer()].filter((r) => !(r in API_INDEX.endpoints))
    assert.deepEqual(missing, [],
      'GET /api says it lists every endpoint, and the /api 404 body repeats that claim')
  })

  test('the index invents nothing the server does not serve', () => {
    // The failure in the other direction: an index that lists a route nobody can call
    // sends an agent to a 404 with as much confidence as it sends it to a real answer.
    const routes = routesInServer()
    const phantom = Object.keys(API_INDEX.endpoints).filter((r) => r !== 'GET /api' && !routes.has(r))
    assert.deepEqual(phantom, [], 'every listed endpoint must exist in server/index.js')
  })

  test('each entry says what the endpoint returns', () => {
    for (const [route, description] of Object.entries(API_INDEX.endpoints)) {
      assert.equal(typeof description, 'string', `${route} needs a description`)
      assert.ok(description.length > 30, `${route} is listed but not described`)
    }
  })
})
