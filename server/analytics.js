// FIRST-PARTY, PRIVACY-PRESERVING REQUEST COUNTING.
//
// Why this exists rather than a script tag. The surfaces this project most wants
// measured are the ones client-side analytics cannot see at all: /paper.md and
// /canvas.md are markdown documents, /SKILL.md is an agent contract, /api/* is
// consumed by machines, and /figures/* are images people hotlink. None of those
// execute JavaScript, so a Plausible or GA snippet reports zero for every one of
// them while happily counting the landing page nobody was asking about.
//
// WHAT IS STORED: counts. Nothing else.
//   - no IP addresses, not even hashed
//   - no cookies, no localStorage, no identifiers of any kind
//   - no user-agent strings, only a coarse class derived from one and discarded
//   - no referrer URLs, only whether a referrer was same-origin or external
//   - no per-request records at all, so there is nothing to correlate later
//
// This is a deliberate choice and not only an ethical one. A project whose argument
// is that every number should carry its provenance cannot ship surveillance to
// measure whether anyone read the argument. It also means no consent banner is
// required, because there is no personal data and no terminal storage.
//
// DURABILITY: the counters are in memory. Render's free tier has an ephemeral
// filesystem and sleeps the service, so anything written locally is lost anyway.
// Totals are therefore periodically emitted as a single structured log line, which
// Render retains and which can be grepped or shipped anywhere later. A restart
// resets the live counters and loses nothing that was already logged.

const started = Date.now()

// Coarse surface classes. The point is to distinguish the artifact people came for
// from the shell that delivered it — a paper read is not the same event as a page view.
function surfaceOf(path) {
  // Exclusions FIRST. These were previously below the '/api/' prefix test, which
  // matched /api/health before the exclusion could run — so the health check was
  // counted anyway and remained 92 of 97 requests. Ordering is the whole logic here.
  if (path === '/api/health') return null           // Render's liveness poll, not a visitor
  if (path.startsWith('/assets/')) return null      // bundle noise, not a visit
  if (path === '/favicon.ico') return null

  if (path === '/paper.md') return 'paper'
  if (path === '/canvas.md') return 'canvas'
  if (path === '/SKILL.md') return 'skill'
  if (path === '/stats') return null                // looking at the counter is not traffic
  if (path.startsWith('/figures/')) return 'figure'
  if (path === '/api' || path.startsWith('/api/')) return 'api'
  return 'app'
}

// Who is calling, at the coarsest resolution that is still useful. The interesting
// question for this project is whether agents consume the API contract, and that is
// answerable without retaining anything about anyone.
function callerClass(ua = '') {
  const s = ua.toLowerCase()
  if (!s) return 'unknown'
  // Agent check first: several AI crawlers embed "bot" in the name, so a generic
  // crawler rule would swallow exactly the class this project most wants to see.
  if (/(gptbot|claude|anthropic|openai|perplexity|cohere|bytespider|ccbot)/.test(s)) return 'agent'
  if (/(bot|crawler|spider|slurp|bingpreview|facebookexternalhit)/.test(s)) return 'crawler'
  if (/(curl|wget|python-requests|httpx|axios|node-fetch|go-http|okhttp)/.test(s)) return 'script'
  if (/mozilla|safari|chrome|firefox|edge/.test(s)) return 'browser'
  return 'other'
}

const counts = {
  total: 0,
  surface: Object.create(null),   // paper / canvas / skill / figure / api / app
  caller: Object.create(null),    // browser / agent / script / crawler / other
  apiEndpoint: Object.create(null),
  referrer: { direct: 0, external: 0 },
  day: Object.create(null)        // YYYY-MM-DD -> count, so trend survives a restart in logs
}

const bump = (obj, key) => { obj[key] = (obj[key] || 0) + 1 }

// The endpoints this server actually serves. Anything else is bucketed, so the
// cardinality of this map is bounded by OUR routes rather than by callers.
const KNOWN_ENDPOINTS = new Set([
  '/api', '/api/health', '/api/stats', '/api/decide', '/api/compare',
  '/api/budget', '/api/affordable', '/api/models', '/api/frontier',
  '/api/history', '/api/sources', '/api/openrouter', '/api/providers',
  '/api/gpus', '/api/precisions', '/api/prices', '/api/benchmarks',
  '/api/subscribe'
])

function knownEndpoint(path) {
  if (KNOWN_ENDPOINTS.has(path)) return path
  // Kept separate from a 404: a request to a real prefix we have not listed is a
  // sign this set has gone stale, and should not look like a scanner.
  return path.startsWith('/api/') ? '(other /api/*)' : '(other)'
}

export function analytics(req, _res, next) {
  const surface = surfaceOf(req.path)
  if (!surface) return next()

  counts.total++
  bump(counts.surface, surface)
  bump(counts.caller, callerClass(req.get('user-agent')))
  bump(counts.day, new Date().toISOString().slice(0, 10))

  // Endpoint-level detail for the API only — that is where usage shape is
  // interesting and where the path itself carries no personal information.
  // ONLY KNOWN ENDPOINTS. req.path is whatever the caller sent, so counting it
  // directly let anyone grow this map without limit — a million distinct 404s is a
  // million keys, and on a free-tier instance that is a slow memory kill rather
  // than a clever exploit. Object.create(null) stops prototype pollution; it does
  // nothing about unbounded growth.
  //
  // It also made the data worse. An endpoint histogram where most rows are typos
  // and scanner probes is not a histogram of endpoints.
  if (surface === 'api') bump(counts.apiEndpoint, knownEndpoint(req.path))

  // Referrer reduced to a single bit: did someone link to us, or was this direct?
  // The URL itself is not retained, because it can identify a private page.
  const ref = req.get('referer') || ''
  if (!ref) counts.referrer.direct++
  else if (!ref.includes(req.get('host') || '')) counts.referrer.external++

  // Send the surfaces a script tag cannot see to the same dashboard as the ones it can.
  forwardToGoatCounter(req, surface)

  next()
}

export function snapshot() {
  const uptimeH = (Date.now() - started) / 3.6e6
  return {
    note: 'Counts only. No IPs, no cookies, no identifiers, no user-agent strings, no referrer URLs, no per-request records. Published openly because a project arguing for provenance should not measure its readers in private.',
    since: new Date(started).toISOString(),
    uptimeHours: Math.round(uptimeH * 10) / 10,
    total: counts.total,
    perHour: uptimeH > 0 ? Math.round((counts.total / uptimeH) * 10) / 10 : 0,
    surface: { ...counts.surface },
    caller: { ...counts.caller },
    apiEndpoint: { ...counts.apiEndpoint },
    referrer: { ...counts.referrer },
    day: { ...counts.day },
    // Published rather than kept quiet: forwarding to the third-party counter is
    // capped, so a burst is undercounted there, and the size of that gap is itself a
    // number this project should have to show.
    forwarded: forwardStatus(),
    durability: 'In-memory. Render free tier has an ephemeral filesystem and sleeps the service, so totals are emitted to the log every 15 minutes and survive there rather than here.'
  }
}

// One structured line, greppable out of Render's log retention. Cheaper and more
// durable than any store this project would otherwise have to add.
export function startAnalyticsLog(intervalMs = 15 * 60 * 1000) {
  const emit = () => {
    if (!counts.total) return
    console.log('ANALYTICS ' + JSON.stringify({
      at: new Date().toISOString(),
      total: counts.total,
      surface: counts.surface,
      caller: counts.caller,
      api: counts.apiEndpoint
    }))
  }
  const t = setInterval(emit, intervalMs)
  if (t.unref) t.unref()
  process.on('SIGTERM', emit)   // do not lose the last window on a deploy
  return emit
}

// FORWARD THE INVISIBLE SURFACES TO GOATCOUNTER.
//
// GoatCounter's script tag can only count things that execute JavaScript, so on its
// own it reports nothing for /paper.md, /canvas.md, /SKILL.md, /figures/* or the API —
// which is most of what this project publishes. GoatCounter also exposes a plain GET
// /count endpoint intended for exactly this case, so those hits are forwarded
// server-side and land in the same dashboard as the page views.
//
// PRIVACY: the visitor's IP is deliberately NOT forwarded. GoatCounter accepts an
// X-Forwarded-For and would use it for its own visitor counting; sending it would
// mean this server hands a third party an address it has itself chosen not to keep.
// The cost is that these hits count as pageviews without unique-visitor resolution,
// which is the right trade for a project that argues about provenance.
//
// NEITHER IS THE PATH OR THE REFERRER THE CALLER SENT. Both used to go out verbatim,
// which made the promise at the top of this file true of what is stored here and false
// of what is published to a third party:
//
//   - `p` was req.path, so any fabricated path — a scanner probe, a typo, a string of
//     markup — landed in the dashboard whose counts /stats presents as this project's
//     own traffic evidence. Commit 8db3be0 bounded the in-memory map to KNOWN_ENDPOINTS
//     and left this path alone, so the unbounded key space moved to the third party
//     rather than closing. It goes out bounded by OUR routes now, the same way.
//   - `r` was the full referrer URL. On /api/* that referrer is this app's own page,
//     and this app's query string IS the visitor's workload — model, request volume,
//     token mix. Forwarding it published exactly the thing the counter above reduces
//     to one bit on purpose. It is no longer sent at all; the same bit is still kept
//     locally in counts.referrer, where it was always enough.
//
// Fire-and-forget: never awaited, never blocks a response, and a failure is silent
// because analytics must not be able to take down the thing it is measuring.
//
// OPT-IN, NOT OPT-OUT, AND THE DIRECTION IS THE POINT.
//
// This gate used to read `GOATCOUNTER_DISABLE !== '1' && NODE_ENV === 'production'`,
// which made the condition for phoning home "somebody deployed this" — and the
// Dockerfile sets NODE_ENV=production and nothing else. So `docker run plimsoll`,
// the command in that file's own header, opened an outbound connection to a third
// party that the operator never asked for and was not told about.
//
// That is a bigger loss here than the same default would be elsewhere. The one
// property this project has that a hosted calculator cannot have is that it runs
// with nothing outbound at all: the suite passes with DNS blocked, every feed
// degrades to a dated committed constant, and docs/deployment.md sells exactly that
// to the air-gapped reader. An image that contacts gc.zgo.at on first request
// withdraws the claim for precisely the operator who will check it before anything
// else — and they will find it by watching egress, not by reading this file.
//
// Opt-out was the wrong shape for a second reason: it only works if you know the
// variable exists. GOATCOUNTER_DISABLE was documented nowhere — not in
// .env.example, not in docs/deployment.md, not in the Dockerfile — so the escape
// hatch was reachable only by reading this line.
//
// GOATCOUNTER_DISABLE is gone rather than kept as a second lever. Anyone who had set
// it wanted no forwarding, and under an opt-in default they still get none; there is
// no configuration whose meaning this reversal changes in the dangerous direction.
//
// NODE_ENV stays in the condition. It is not the permission — GOATCOUNTER_ENABLE is —
// but it keeps a developer's own `npm run dev` out of the dashboard.
const GC = process.env.GOATCOUNTER_URL || 'https://brettleehari.goatcounter.com/count'
const GC_ENABLED = process.env.GOATCOUNTER_ENABLE === '1' && process.env.NODE_ENV === 'production'

const GC_TITLE = {
  paper: 'Paper (markdown)', canvas: 'Canvas', skill: 'SKILL.md (agent contract)',
  figure: 'Figure', api: 'API'
}

// The path forwarded for each surface, chosen by us rather than read off the request.
// /figures/* is bucketed because the filename is whatever was hotlinked: per-figure
// detail is a real loss, and it is the price of a key space a stranger cannot grow.
const GC_PATH = {
  paper: '/paper.md', canvas: '/canvas.md', skill: '/SKILL.md', figure: '/figures/'
}

// ONE INBOUND REQUEST MUST NOT BUY ONE OUTBOUND REQUEST.
//
// analytics is mounted ahead of every rate limiter, deliberately — a request that is
// refused is still a request, and a counter blind to refusals cannot show a scrape.
// But that ordering also meant each inbound request forwarded regardless of how hard
// the inbound side was throttled: 300 requests to a path that 404s produced 240 of
// those 404s, 60 rate-limited responses, and 300 outbound calls. That is a request
// amplifier with this project's own egress behind it, and no limiter was in a
// position to stop it. A ceiling here is independent of mount order and of all of them.
//
// ASSUMED, NOT MEASURED. 300/min is roughly two orders of magnitude above anything
// this project's traffic has produced and well under what would look like an attack
// from the receiving end. It is not derived from a GoatCounter limit, because none is
// published. GOATCOUNTER_MAX_PER_MINUTE overrides it — for anyone self-hosting with a
// different counter, and for the test that has to prove the ceiling engages at all.
// Forwarding stops at the ceiling rather than queueing, so the dashboard undercounts
// a burst; `dropped` below says by how much, because an undercount nobody can see is
// worse than one that is labelled.
const GC_MAX_PER_MINUTE = Math.max(1, Number(process.env.GOATCOUNTER_MAX_PER_MINUTE) || 300)
const GC_WINDOW_MS = 60 * 1000
let gcWindowStart = 0
let gcSent = 0        // this window only; reset when the window rolls
let gcForwarded = 0   // cumulative, never reset — the published counterpart to gcDropped
let gcDropped = 0

function withinForwardBudget() {
  const now = Date.now()
  if (now - gcWindowStart >= GC_WINDOW_MS) {
    gcWindowStart = now
    gcSent = 0
  }
  if (gcSent >= GC_MAX_PER_MINUTE) {
    gcDropped++
    return false
  }
  gcSent++
  gcForwarded++
  return true
}

// `sent` is cumulative and `dropped` is cumulative, so sent + dropped is every forward
// this process has attempted — which is also every counted request bar the 'app'
// surface. Publishing both rather than only the gap makes the undercount checkable
// instead of merely visible: a reader, or a test, can confirm the two sides add up
// without counting requests by hand. (gcSent is per-window and resets; gcForwarded
// does not, which is why they are separate counters.)
export function forwardStatus() {
  return { ceilingPerMinute: GC_MAX_PER_MINUTE, sent: gcForwarded, dropped: gcDropped }
}

export function forwardToGoatCounter(req, surface) {
  // 'app' is already counted by the browser script; forwarding it would double-count.
  if (!GC_ENABLED || surface === 'app') return
  if (!withinForwardBudget()) return
  try {
    const u = new URL(GC)
    u.searchParams.set('p', surface === 'api' ? knownEndpoint(req.path) : GC_PATH[surface])
    u.searchParams.set('t', GC_TITLE[surface] || surface)
    fetch(u, {
      method: 'GET',
      headers: { 'User-Agent': req.get('user-agent') || 'plimsoll-server' }
      // No X-Forwarded-For and no referrer on purpose — see above.
    }).catch(() => {})
  } catch { /* never let counting break serving */ }
}
