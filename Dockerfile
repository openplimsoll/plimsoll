# Deterministic setup for contributors, and a deployment target that is not tied to
# one hosting account.
#
# Two reasons this exists beyond convenience. A contributor should be able to get a
# working copy without matching a Node version by hand — this repository has already
# cost one afternoon to a stray x86_64 node shadowing nvm on an arm64 Mac. And the
# OSS Scanner programme on the roadmap (3.4) requires an image that builds offline,
# so the prerequisite is worth holding ready.
#
#   docker build -t plimsoll .
#   docker run --rm -p 3001:3001 plimsoll
#
# The app reads committed snapshots and falls back to them when a feed is
# unreachable, so the container works with no network at all — which is also how the
# test suite is written.

# ---- build ------------------------------------------------------------------
#
# The full image rather than -slim, because the suite needs `git`. The daily
# observation job's commit gate is tested by running the step's own shell against a
# throwaway repository — the bug it covers was that `git diff` cannot see an untracked
# file, which is a question only git can answer — and node:*-slim does not ship git.
# Inside the image the test failed with `spawnSync git ENOENT` while passing on every
# checkout, which is the image-is-missing-something failure this file already met with
# data/ and .github.
#
# Not `apt-get install git`: this file's header promises a build that works offline,
# and an apt step would take that away. Pulling a larger base does not. None of it
# reaches the runtime stage, which is its own FROM below and copies named paths, so
# the published image is unchanged.
FROM node:20 AS build
WORKDIR /app

# Dependencies first, so a source-only change does not reinstall them.
COPY package.json package-lock.json ./
RUN npm ci

COPY . .

# NOTHING IN THE BUILT PAGE CONTACTS A THIRD PARTY UNLESS THIS IS SET.
#
# The page's analytics tag is a build-time decision (scripts/goatcounter-tag.mjs), so
# it is settable here and nowhere else — a `docker run -e GOATCOUNTER_ENABLE=1` turns
# on the server's forwarding of /paper.md and /api/*, but cannot put a script tag into
# a dist that was already built without one. Opting the page in means rebuilding:
#
#   docker build --build-arg GOATCOUNTER_ENABLE=1 -t plimsoll .
#
# Passed on the build command rather than as an ENV so it reaches `npm run build` and
# nothing else — `npm test` below must not see it, or the suite would be testing a
# configuration no default produces.
ARG GOATCOUNTER_ENABLE=0
RUN GOATCOUNTER_ENABLE="$GOATCOUNTER_ENABLE" npm run build

# The suite is part of the build: an image that serves a broken route table is
# worse than a build that fails. It needs dist, which is why it runs after.
#
# It needs the whole repository, too, not just the server — docs, CONTRIBUTING.md,
# test/ and .github/workflows are all read by tests. So `COPY . .` above must stay
# a copy of the repository, and .dockerignore must keep excluding only what this
# stage regenerates. Nothing here reaches the runtime stage below.
RUN npm test

# ---- runtime ----------------------------------------------------------------
FROM node:20-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production
ENV PORT=3001

# TRUST NO FORWARDED ADDRESS BY DEFAULT.
#
# `docker run -p 3001:3001 plimsoll` — the command in this file's header and in
# docs/deployment.md — publishes the port with nothing in front of it, so there is no
# proxy whose x-forwarded-for means anything. Any non-zero value here would key every
# per-IP limit on a header the caller writes, which is issue #101 reproduced inside
# the image that was meant to fix it.
#
# Pinned rather than left to the server's own default so that the image states its
# assumption about the network it runs in. Behind a reverse proxy, override it with
# the number of hops in front of this container and nothing else:
#
#   docker run -p 3001:3001 -e TRUST_PROXY=1 plimsoll
#
# The CI docker job attacks a running container with a rotating x-forwarded-for and
# requires the ceiling to engage, so this value is checked against the real image
# rather than asserted here.
ENV TRUST_PROXY=0

# SEND NOTHING OUTBOUND THAT NOBODY ASKED FOR.
#
# server/analytics.js forwards the surfaces a script tag cannot see — /paper.md,
# /SKILL.md, /figures/*, /api/* — to GoatCounter, and only when this is '1'. It is
# already the server's default, and it is pinned here for the same reason TRUST_PROXY
# is pinned above: the image should state its own position rather than inherit one,
# so that a later change to the server's default cannot quietly turn egress on in a
# container somebody is running inside a sealed network.
#
# Turning it on is `docker run -e GOATCOUNTER_ENABLE=1 …`, which covers the
# server-side half only; the page's own tag is the ARG in the build stage above.
#
# This file's header promises the container works with no network at all. Until this
# line, NODE_ENV=production was by itself enough to make that false on the first
# request: analytics was opt-OUT, via a variable documented nowhere.
ENV GOATCOUNTER_ENABLE=0

# Production dependencies only — the build stage keeps vite and the test runner.
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# The server, the built frontend, and the committed data it serves.
#
# EVERY DIRECTORY THE SERVER RESOLVES AT RUNTIME BELONGS HERE. data/ and schema/ were
# both missing, and neither failed the build: the suite runs in the build stage, where
# the whole repository is present, so an image that cannot serve its own measurements
# still passed every test it ran. /api/benchmarks returned 500 with the container's
# absolute path in the body, and /schema/measurement.schema.json — the $id the
# measurement files cite — was simply absent. The two runs this project spent $7.86 to
# obtain were unreachable in the published image.
#
# test/request-hardening.test.js reads this list back out of this file and checks it
# against the paths server/*.js actually resolves, so the next directory added to the
# server fails the suite here rather than in a deployment.
COPY --from=build /app/dist ./dist
COPY server ./server
COPY client/src ./client/src
COPY docs ./docs
COPY data ./data
COPY schema ./schema
COPY SKILL.md ./SKILL.md

# Run unprivileged; the image writes nothing at runtime.
USER node

EXPOSE 3001

# Hitting a real route rather than the process table: a route-table error kills the
# server at startup, which is exactly the failure a liveness check should catch.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3001)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "server/index.js"]
