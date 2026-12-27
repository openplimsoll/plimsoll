// WHETHER THE BUILT PAGE CONTACTS A THIRD PARTY IS DECIDED HERE, AT BUILD TIME.
//
// client/index.html used to carry the GoatCounter script tag inline, so every
// `npm run build` — including the one inside the Dockerfile — baked an unconditional
// fetch of https://gc.zgo.at/count.js into dist/index.html. Nothing could turn it
// off: GOATCOUNTER_DISABLE gated the server's own forwarding and had no bearing on
// the page, so an operator who set it still shipped a page that phoned home on first
// paint. A sealed network saw the request; the operator had no switch that stopped it.
//
// BUILD TIME RATHER THAN RUNTIME, deliberately. A runtime flag would mean the
// published dist always contains the tag and the operator has to trust that a
// condition somewhere upstream held. Deciding at build time means the question is
// answerable by looking:
//
//   grep -ro 'src="http[^"]*"' dist/
//
// Empty output is the whole proof, and it needs no server running and no trust in
// this file. For the operator who audits egress before deploying anything, a
// greppable artefact beats a documented default.
//
// The default is off. Opting in is GOATCOUNTER_ENABLE=1 in the build environment —
// the same variable name the server reads at runtime for the surfaces a script tag
// cannot see, so one setting covers both halves of the same decision. They are read
// at different times, though, which matters for the container: the image's dist is
// built during `docker build`, so turning the page counter on there is a rebuild
// (`--build-arg GOATCOUNTER_ENABLE=1`), not a `docker run -e`.

const DEFAULT_URL = 'https://brettleehari.goatcounter.com/count'

// No cookies and no personal data, so no consent banner is owed — but that is an
// argument for GoatCounter over the alternatives, not an argument for sending it
// without being asked.
//
// Absolute https URL rather than protocol-relative: Vite resolves a leading // as a
// local path and silently drops the tag from the build.
//
// This only sees pages that run JavaScript — /paper.md, /canvas.md, /SKILL.md,
// /figures/* and /api/* are forwarded server-side in server/analytics.js so they land
// in the same dashboard.
export function goatcounterTag(env = process.env) {
  if (env.GOATCOUNTER_ENABLE !== '1') return ''
  const url = env.GOATCOUNTER_URL || DEFAULT_URL
  return `<script data-goatcounter="${url}"\n            async src="https://gc.zgo.at/count.js"></script>`
}

// The marker is a comment rather than a bare placeholder string so that a build which
// somehow skips this plugin still produces valid HTML that serves — with no counter,
// which is the safe direction to fail in.
export const MARKER = '<!--goatcounter-->'

export function goatcounterPlugin(env = process.env) {
  return {
    name: 'plimsoll-goatcounter',
    transformIndexHtml(html) {
      return html.replace(MARKER, () => goatcounterTag(env))
    }
  }
}
