// RENT THE CHEAPEST SUITABLE BOX, RUN THE BENCHMARK, GIVE IT BACK.
//
// The measured-throughput sweep is the one thing in this project that cannot be
// contributed by reading a model card: it needs a multi-GPU machine for an hour.
// This removes the excuse. Given one API key it finds the cheapest machine meeting
// the requirements, runs scripts/benchmark-tp.mjs on it, retrieves the result and
// destroys the instance.
//
// It is written so that a sponsor, a CI schedule or a stranger with $20 can all run
// the same experiment and produce a comparable, attributable result.
//
//   node scripts/bench-cloud.mjs --dry-run        # price it, rent nothing. No key needed.
//   VAST_API_KEY=... node scripts/bench-cloud.mjs --yes
//
// COST SAFETY, because this spends real money without a human watching:
//   --max-price    hard ceiling in $/hr for the whole machine. Never exceeded.
//   --max-minutes  wall-clock budget; the instance is destroyed when it expires.
//   --yes          required to rent anything at all.
// The instance is destroyed in a finally block, again on SIGINT, and the id is
// printed before anything else so a human can always kill it by hand.

import { execFileSync, execSync } from 'node:child_process'
import { writeFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
// Search and account still live on v0; instance lifecycle moved to v1, and v0 now
// returns 410 for it. Keeping both rather than guessing which way the rest will go.
const VAST = 'https://console.vast.ai/api/v0'
const VAST_V1 = 'https://console.vast.ai/api/v1'

const argv = process.argv.slice(2)
const DEFAULT_MAX_PRICE = 12
const DEFAULT_MAX_MINUTES = 90

if (argv.includes('--help') || argv.includes('-h')) {
  console.log(`Usage: node scripts/bench-cloud.mjs [options]

Find a Vast.ai host and run the tensor-parallelism benchmark.

Cost controls:
  --max-price <dollars>       Maximum hourly price for the whole machine (default $${DEFAULT_MAX_PRICE}).
  --max-minutes <minutes>     Time budget before instance cleanup (default ${DEFAULT_MAX_MINUTES} minutes).
  --yes                       Required to rent a machine with VAST_API_KEY.
  --dry-run                   Search offers and estimate cost without renting.
  --survey                    Show the cheapest available machine per GPU family without renting.

Machine and benchmark options:
  --gpu <name>                Require an exact GPU model name.
  --gpus <count>              Required GPU count.
  --min-vram <GB>             Minimum memory per GPU.
  --disk <GB>                 Disk space to request.
  --avoid <ids>               Comma-separated machine IDs to skip.
  --model <name>              Model checkpoint to benchmark.
  --precision <name>          Model serving precision.
  --tp <sizes>                Comma-separated tensor-parallel sizes.
  --conc <levels>             Comma-separated concurrency levels.
  --prompts <count>           Minimum requests per benchmark cell.
  --run-minutes <minutes>     Estimated benchmark runtime, excluding setup.
  --health-minutes <minutes>  Time to wait for vLLM to become healthy.
  --model-gb <GB>             Model weight size used in the download estimate.
  --image-gb <GB>             Container image size used in the download estimate.
  --image <name>              Container image to launch.
  --repo <url>                Repository to clone on the rented machine.
  --ref <git-ref>             Repository ref to check out.
  --submitter <name>          Name recorded with the result (defaults to BENCH_SUBMITTER).
  -h, --help                      Show this help and exit.`)
  process.exit(0)
}

const flag = (n, d = null) => {
  const i = argv.indexOf(`--${n}`)
  return i >= 0 && argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[i + 1] : d
}
const has = (n) => argv.includes(`--${n}`)

const CFG = {
  // Not a fixed GPU: the cheapest box that can hold the model at tp=1 wins, because
  // the experiment needs eight identical cards, not a particular badge. A survey of
  // the live market showed 8x A100 40GB at $4.27/hr while 8x H100 SXM had no offers
  // at all, so hardcoding H100 made the whole thing unrunnable.
  gpuName: flag('gpu', null),                   // optional exact filter, e.g. 'A100 SXM4'
  minVramGb: Number(flag('min-vram', 40)),      // per GPU; must fit the model at tp=1
  gpus: Number(flag('gpus', 8)),
  maxPrice: Number(flag('max-price', DEFAULT_MAX_PRICE)),
  maxMinutes: Number(flag('max-minutes', DEFAULT_MAX_MINUTES)),
  model: flag('model', 'Qwen/Qwen3-30B-A3B'),
  precision: flag('precision', 'fp8'),
  tp: flag('tp', '1,2,4,8'),
  conc: flag('conc', '1,8,32,64,128,256'),
  ref: flag('ref', 'main'),
  repo: flag('repo', 'https://github.com/openplimsoll/plimsoll'),
  image: flag('image', 'vllm/vllm-openai:latest'),
  diskGb: Number(flag('disk', 120)),
  // Weights to pull before anything runs. The default model is ~61GB of bf16
  // safetensors, quantised on load.
  modelGb: Number(flag('model-gb', 61)),
  // The container image, which is pulled unless the host already has it. Counted
  // in the job-cost estimate because a host that is cheap per hour and slow on the
  // wire bills for the pull either way.
  imageGb: Number(flag('image-gb', 10)),
  runMinutes: Number(flag('run-minutes', 20)),
  // Requests per cell. The remote sweep defaults to 200 and raises it to
  // concurrency*2 when that is larger, so this only ever binds the LOW-concurrency
  // cells — which are the slow ones, because they are serial. 200 prompts at
  // concurrency=1 is 200 sequential generations: the first smoke test sat on that
  // single cell until the budget died. Until now this was not reachable from here
  // at all, so the driver could not make a cheap run cheap.
  prompts: Number(flag('prompts', 200)),
  // Kept strictly inside the sweep budget by default. If the on-box health wait
  // outlasts runMinutes, this driver destroys the box mid-wait and the error that
  // carries vLLM's output is never produced — which is exactly how a run came back
  // reporting only "ran out of time".
  healthMinutes: Number(flag('health-minutes', 0)),   // 0 = derive below
  avoid: (flag('avoid', '') || '').split(',').filter(Boolean),
  // Who measured it. benchmark-tp.mjs reads BENCH_SUBMITTER, but it runs on the box
  // over ssh and the bootstrap forwarded no environment — so every cloud run came
  // back "unattributed", and two cloud runs could never verify each other because
  // the independence check saw one submitter. The whole verification workflow was
  // unreachable by the documented path.
  submitter: flag('submitter', process.env.BENCH_SUBMITTER || ''),
  dryRun: has('dry-run'),
  survey: has('survey'),
  yes: has('yes')
}

// Leave the sweep a third of its budget, or five minutes, to actually report a
// failure after the health wait gives up. A health wait that consumes the whole
// budget cannot tell anyone what went wrong.
if (!CFG.healthMinutes) {
  CFG.healthMinutes = Math.max(3, Math.floor(CFG.runMinutes - Math.max(5, CFG.runMinutes / 3)))
}

const KEY = process.env.VAST_API_KEY
const api = async (path, opts = {}) => {
  // Only the instance LISTING moved to v1. DELETE is still v0 — routing it to v1
  // returns "Not found" and teardown silently fails while the machine keeps billing,
  // which is exactly how the first live run cost money for nothing.
  const isListing = path === '/instances/' && (opts.method ?? 'GET') === 'GET'
  const base = isListing ? VAST_V1 : VAST
  const res = await fetch(`${base}${path}`, {
    ...opts,
    headers: {
      'Content-Type': 'application/json',
      'User-Agent': 'plimsoll-bench',
      ...(KEY ? { Authorization: `Bearer ${KEY}` } : {}),
      ...(opts.headers || {})
    }
  })
  const text = await res.text()
  if (!res.ok) throw new Error(`vast ${path} -> ${res.status}: ${text.slice(0, 300)}`)
  // A 410 here means an endpoint moved; fail loudly rather than silently polling a
  // dead URL while an instance bills in the background.
  try { return JSON.parse(text) } catch { return text }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const money = (n) => '$' + n.toFixed(2)

// ---- 1. find the cheapest machine that can actually do the job ---------------
// Searching needs no credentials, which is why --dry-run works for anyone.
async function findOffers() {
  // Query on GPU count alone and filter in here: Vast's gpu_name values are
  // inconsistent across families ('H100 SXM', 'H100 NVL', 'A100 SXM4'), and an
  // exact match silently returns nothing rather than telling you why.
  const q = { limit: 500, rentable: { eq: true }, num_gpus: { eq: CFG.gpus } }
  const data = await api(`/bundles/?q=${encodeURIComponent(JSON.stringify(q))}`)

  return (data?.offers || [])
    .map((o) => ({
      id: o.id,
      dph: o.dph_total,
      perGpu: o.dph_total / (o.num_gpus || 1),
      gpus: o.num_gpus,
      gpuName: o.gpu_name,
      vramGb: Math.round((o.gpu_ram || 0) / 1024),
      diskGb: Math.round(o.disk_space || 0),
      machineId: o.machine_id ?? null,
      reliability: o.reliability2 ?? 0,
      inet: Math.round(o.inet_down || 0),
      datacenter: o.datacenter?.geolocation || o.geolocation || 'unknown'
    }))
    // Rank on what the JOB costs, not the hourly rate. A box must pull the weights
    // before it can serve them, so a cheap machine on a slow link bills for half an
    // hour of downloading. Measured on this project's own first paid run: $4.27/hr at
    // 304Mbps worked out dearer than $5.87/hr at 4596Mbps, and the download outlasted
    // the startup timeout. The headline rate is not the cost — which is the argument
    // the rest of this repository exists to make.
    .map((o) => {
      // The weights are not the only thing pulled. The vLLM image is roughly 10GB
      // and is only free when the host happens to have it cached, which cannot be
      // known before renting — observed both ways across these runs, 2 minutes of
      // provisioning when cached and 4+ when not. Charging for it is the honest
      // default: the alternative systematically under-prices slow-link hosts, which
      // is the exact error this ranking exists to avoid.
      const pullGb = CFG.modelGb + CFG.imageGb
      const downloadMin = o.inet > 0 ? (pullGb * 1024) / (o.inet / 8) / 60 : 999
      const totalMin = downloadMin + CFG.runMinutes
      return { ...o, downloadMin, totalMin, jobCost: (o.dph * totalMin) / 60 }
    })
    .filter((o) =>
      o.dph > 0 &&
      o.dph <= CFG.maxPrice &&
      // The model must fit on ONE card, or the tp=1 row is missing and the
      // scaling question cannot be answered at all.
      o.vramGb >= CFG.minVramGb &&
      o.diskGb >= CFG.diskGb &&
      // A box that dies mid-sweep wastes the whole rental; a slow link makes the
      // image pull longer than the benchmark.
      o.reliability >= 0.97 &&
      o.inet >= 200 &&
      // Reliability alone does not catch a host that accepts the rental and then
      // refuses ssh, or runs a GPU vLLM will not start on. Both happened on the
      // same cheap machine twice in a row, because ranking is deterministic and
      // the cheapest offer keeps winning. --avoid lets a failed run be routed
      // around; the chosen machine id is printed so you know what to pass.
      !CFG.avoid.includes(String(o.machineId)) &&
      (!CFG.gpuName || o.gpuName === CFG.gpuName))
    .sort((a, b) => a.jobCost - b.jobCost)
}

// What is on the market right now, cheapest box per GPU family. Needs no
// credentials, and is the honest way to choose --min-vram against a budget.
async function survey() {
  const q = { limit: 500, rentable: { eq: true }, num_gpus: { eq: CFG.gpus } }
  const data = await api(`/bundles/?q=${encodeURIComponent(JSON.stringify(q))}`)
  const best = {}
  for (const o of data?.offers || []) {
    if (!(o.dph_total > 0)) continue
    const cur = best[o.gpu_name]
    if (!cur || o.dph_total < cur.dph_total) best[o.gpu_name] = o
  }
  console.log(`Cheapest ${CFG.gpus}-GPU machine per family, live:\n`)
  console.log('      $/hr   VRAM  GPU')
  for (const o of Object.values(best).sort((a, b) => a.dph_total - b.dph_total)) {
    const vram = Math.round(o.gpu_ram / 1024)
    const fits = vram >= CFG.minVramGb ? ' <- fits at --min-vram ' + CFG.minVramGb : ''
    console.log(`  ${money(o.dph_total).padStart(8)}  ${(vram + 'GB').padStart(5)}  ${o.gpu_name}${fits}`)
  }
  console.log(`\nAn hour is enough for a full sweep. Pick a row, set --min-vram to its VRAM,`)
  console.log(`and the model must fit on one of those cards at your chosen precision.`)
}

// ---- 2. the script the rented box runs ---------------------------------------
function bootstrap() {
  // Node is not in the vLLM image. Everything else already is.
  return `set -euo pipefail
export DEBIAN_FRONTEND=noninteractive
echo "=== installing node ==="
curl -fsSL https://deb.nodesource.com/setup_20.x | bash - >/dev/null 2>&1
apt-get install -y -qq nodejs git >/dev/null 2>&1
echo "node $(node --version), vllm $(vllm --version 2>/dev/null || echo unknown)"
echo "=== cloning ==="
rm -rf /work && git clone --depth 1 --branch ${CFG.ref} ${CFG.repo} /work
cd /work && npm ci --omit=dev --silent 2>/dev/null || npm install --silent
# The repo now CONTAINS past measurements, and the clone brings them onto the box.
# Without this the driver's result recovery globs data/benchmarks/*.json, finds a
# committed historical result, and returns it as this run's output — which it did,
# reporting run 1's numbers verbatim as a fresh measurement down to the p99. Only
# this run's own output may exist here.
rm -f /work/data/benchmarks/*.json
echo "=== sweeping ==="
export BENCH_SUBMITTER=${JSON.stringify(CFG.submitter || 'unattributed')}
node scripts/benchmark-tp.mjs \\
  --model ${CFG.model} --precision ${CFG.precision} \\
  --tp ${CFG.tp} --conc ${CFG.conc} --prompts ${CFG.prompts} \\
  --health-minutes ${CFG.healthMinutes}
echo "=== result ==="
echo "done" > /work/DONE
`
}

// ---- 3. lifecycle ------------------------------------------------------------
let instanceId = null
let destroyed = false

async function destroy(reason) {
  if (!instanceId || destroyed) return
  destroyed = true
  process.stdout.write(`\nDestroying instance ${instanceId} (${reason}) ... `)
  for (let i = 0; i < 5; i++) {
    try {
      await api(`/instances/${instanceId}/`, { method: 'DELETE', body: JSON.stringify({}) })
      console.log('done.')
      return
    } catch (e) {
      if (i === 4) {
        console.log('FAILED.')
        console.error(`\n!! COULD NOT DESTROY INSTANCE ${instanceId} — IT IS STILL BILLING.`)
        console.error(`!! Destroy it by hand: https://cloud.vast.ai/instances/  or`)
        console.error(`!! curl -X DELETE -H "Authorization: Bearer $VAST_API_KEY" ${VAST}/instances/${instanceId}/`)
        return
      }
      await sleep(3000)
    }
  }
}

// A host whose container runtime cannot start the container reports it in
// status_msg while actual_status stays "created" — not "error". Polling for
// "running" therefore waits forever on a box that will never run, and bills the
// whole money cap to find out. Observed on a machine whose runtime could not
// attach the GPU at all:
//
//   failed to inject CDI devices: unresolvable CDI devices ... gpu=1: unknown
//   Error: failed to start containers: C.63413391
//
// These are terminal. Treat them as such and name the machine so it can be skipped.
const FATAL_STATUS = [
  'failed to start containers',
  'error response from daemon',
  'oci runtime create failed',
  'unresolvable cdi devices',
  'no such file or directory',
  'insufficient'
]

async function waitForRunning(deadline, pick) {
  let lastStatus = ''
  while (Date.now() < deadline) {
    const { instances } = await api('/instances/')
    const inst = (instances || []).find((i) => i.id === instanceId)
    if (inst) {
      const status = `${inst.actual_status || inst.cur_state} ${inst.status_msg || ''}`.trim()
      if (status !== lastStatus) { console.log(`  ${status}`); lastStatus = status }
      if (inst.actual_status === 'running' && inst.ssh_host) return inst
      if (['exited', 'error'].includes(inst.actual_status)) throw new Error(`instance ${inst.actual_status}: ${inst.status_msg}`)

      const msg = String(inst.status_msg || '').toLowerCase()
      const hit = FATAL_STATUS.find((p) => msg.includes(p))
      if (hit) {
        throw new Error(
          `this host cannot start the container, so it will never run — giving it back now ` +
          `rather than billing the budget to wait.\n  status: ${String(inst.status_msg).split('\n')[0].slice(0, 200)}\n` +
          `  Re-run with --avoid ${pick?.machineId ?? '<machine>'} to skip this machine.`)
      }
    }
    await sleep(10000)
  }
  throw new Error('instance never reached running state within the budget')
}

async function main() {
  if (CFG.survey) return survey()

  console.log('CLOUD BENCHMARK')
  console.log(`  looking for: ${CFG.gpus} identical GPUs, >= ${CFG.minVramGb}GB each` +
    `${CFG.gpuName ? ` (${CFG.gpuName})` : ''}, <= ${money(CFG.maxPrice)}/hr total`)
  console.log(`  will run:    ${CFG.model} at ${CFG.precision}, tp=${CFG.tp}, concurrency=${CFG.conc}\n`)

  const offers = await findOffers()
  if (!offers.length) {
    console.error(`Nothing on the market matches: ${CFG.gpus} GPUs, >= ${CFG.minVramGb}GB each, <= ${money(CFG.maxPrice)}/hr.`)
    console.error('Run with --survey to see what is actually available and at what price.')
    process.exit(1)
  }

  console.log(`Cheapest ${Math.min(5, offers.length)} of ${offers.length} matching offers:`)
  for (const o of offers.slice(0, 5)) {
    console.log(`  ${money(o.jobCost).padStart(6)} job = ${money(o.dph)}/hr x ${o.totalMin.toFixed(0)}min ` +
      `(${o.downloadMin.toFixed(0)} pulling weights at ${o.inet}Mbps + ${CFG.runMinutes} running)  ` +
      `${o.gpus}x ${o.gpuName} ${o.vramGb}GB  ${o.datacenter}`)
  }

  const pick = offers[0]
  const estimate = pick.dph * (CFG.maxMinutes / 60)
  console.log(`\nChosen: offer ${pick.id} — ${pick.gpus}x ${pick.gpuName} ${pick.vramGb}GB at ${money(pick.dph)}/hr` +
    `, estimated job cost ${money(pick.jobCost)} (${pick.downloadMin.toFixed(0)}min of it pulling weights)`)
  console.log(`Budget: ${CFG.maxMinutes} minutes -> at most ${money(estimate)}`)
  console.log(`A full sweep usually finishes well inside that.`)
  // Named so a failure can be routed around. Ranking is deterministic, so without
  // this the cheapest bad host wins every retry.
  console.log(`Machine ${pick.machineId} — if this run fails on the host, re-run with --avoid ${pick.machineId}`)

  if (CFG.dryRun) {
    console.log('\n--dry-run: nothing rented.')
    return
  }
  if (!KEY) { console.error('\nVAST_API_KEY is not set.'); process.exit(1) }
  if (!CFG.yes) {
    console.error('\nRefusing to rent without --yes. Re-run with --yes to spend money.')
    process.exit(1)
  }

  // Ephemeral key, so a shared CI secret never has to hold a long-lived one.
  const tmp = mkdtempSync(join(tmpdir(), 'bench-'))
  const keyPath = join(tmp, 'id_ed25519')
  execFileSync('ssh-keygen', ['-t', 'ed25519', '-N', '', '-f', keyPath, '-q'])
  const pubKey = readFileSync(`${keyPath}.pub`, 'utf8').trim()

  // Vast authorises keys registered on the ACCOUNT, not keys handed to the instance
  // at creation. Passing it in the payload alone yields "Permission denied
  // (publickey)" after the box is already running and billing.
  let sshKeyId = null
  try {
    const reg = await api('/ssh/', { method: 'POST', body: JSON.stringify({ ssh_key: pubKey }) })
    sshKeyId = reg?.key?.id ?? null
    console.log(`  registered an ephemeral ssh key on the account (id ${sshKeyId})`)
  } catch (e) {
    throw new Error(`could not register an ssh key, so the box would be unreachable: ${e.message}`)
  }

  // Two clocks, not one. The hard deadline is a money cap: the box is destroyed when
  // it expires, no matter what. The sweep gets its OWN budget that starts when the
  // sweep starts. Sharing a single clock is what made the first smoke test useless —
  // pulling the image, installing node, and downloading weights ate 20 of the 25
  // minutes, so the measurement got four and finished nothing.
  const billingStart = Date.now()
  const hardDeadline = billingStart + CFG.maxMinutes * 60 * 1000
  const onSignal = () => { destroy('interrupted').finally(() => process.exit(130)) }
  process.on('SIGINT', onSignal)
  process.on('SIGTERM', onSignal)

  try {
    const created = await api(`/asks/${pick.id}/`, {
      method: 'PUT',
      body: JSON.stringify({
        client_id: 'me',
        image: CFG.image,
        disk: CFG.diskGb,
        runtype: 'ssh',
        ssh_keys: [pubKey],
        onstart: 'touch /root/.ready'
      })
    })
    instanceId = created.new_contract || created.id
    if (!instanceId) throw new Error(`could not read instance id from ${JSON.stringify(created).slice(0, 200)}`)

    console.log(`\n>>> INSTANCE ${instanceId} IS NOW BILLING AT ${money(pick.dph)}/hr <<<`)
    console.log(`>>> If this process dies, destroy it: https://cloud.vast.ai/instances/ <<<\n`)

    const inst = await waitForRunning(hardDeadline, pick)
    console.log(`  ssh ready at ${inst.ssh_host}:${inst.ssh_port}`)

    const ssh = ['-i', keyPath, '-p', String(inst.ssh_port),
      '-o', 'StrictHostKeyChecking=no', '-o', 'UserKnownHostsFile=/dev/null',
      '-o', 'ConnectTimeout=20', '-o', 'ServerAliveInterval=30',
      `root@${inst.ssh_host}`]

    // sshd inside the container can lag the 'running' flag, and Vast's SSH proxy
    // can refuse connections for a while after the instance reports ready.
    //
    // This loop used to swallow the outcome: twenty failed attempts looked exactly
    // like success, and the run continued to the first real SSH call, which failed
    // with "Connection refused" on `cat > /work-bootstrap.sh`. That names the
    // symptom and hides the cause, so the error read as a bootstrap problem when
    // the box had simply never become reachable.
    let reachable = false
    let lastSshError = ''
    for (let i = 0; i < 30; i++) {
      try {
        execFileSync('ssh', [...ssh, 'true'], { stdio: 'pipe', timeout: 30000 })
        reachable = true
        if (i) console.log(`  ssh answered after ${i + 1} attempts`)
        break
      } catch (e) {
        lastSshError = String(e.stderr || e.message).split('\n').filter(Boolean).pop() || ''
        if (i === 4) console.log(`  waiting for sshd (${lastSshError.slice(0, 60)})`)
        await sleep(10000)
      }
    }
    if (!reachable) {
      throw new Error(
        `the box never became reachable over ssh at ${inst.ssh_host}:${inst.ssh_port} ` +
        `after 30 attempts over 5 minutes.\n  last error: ${lastSshError}\n` +
        `  This is a host or proxy problem, not a sweep problem — re-run and the ` +
        `offer ranking will usually land on a different machine.`)
    }

    // Provisioning is already paid for. The question is whether enough of the money
    // cap survives to finish a sweep; launching one that cannot is pure waste.
    const provisionMin = (Date.now() - billingStart) / 60000
    const leftMin = (hardDeadline - Date.now()) / 60000
    console.log(`  provisioning took ${provisionMin.toFixed(0)}min of the ${CFG.maxMinutes}min cap`)
    if (leftMin < 5) {
      throw new Error(
        `only ${leftMin.toFixed(0)}min left under the ${CFG.maxMinutes}min cap — not enough to measure anything.\n` +
        `Provisioning alone took ${provisionMin.toFixed(0)}min. Re-run with --max-minutes ${Math.ceil(provisionMin + CFG.runMinutes + 10)}.`)
    }
    if (leftMin < CFG.runMinutes) {
      console.log(`  WARNING: the sweep asked for ${CFG.runMinutes}min but only ${leftMin.toFixed(0)}min of the cap remain.`)
      console.log(`  It will run until the cap and report whatever cells finished. Raise --max-minutes to get the full grid.`)
    }

    // The sweep's clock starts here, clamped by the money cap.
    const deadline = Math.min(hardDeadline, Date.now() + CFG.runMinutes * 60 * 1000)

    console.log('\n  running the sweep — this is the part you are paying for\n')

    // Detached, then polled. A single blocking SSH session owning the whole sweep is
    // what turned one stalled connection into a full hour of rented GPU and no data:
    // it blocked until the budget expired, then returned nothing at all. Now the work
    // survives the connection, progress is visible, and partial results can be
    // recovered even if the run never finishes.
    const sshRun = (cmd, timeoutMs = 60000) =>
      execFileSync('ssh', [...ssh, cmd], { encoding: 'utf8', timeout: timeoutMs, maxBuffer: 32 * 1024 * 1024 })

    execFileSync('ssh', [...ssh, 'cat > /work-bootstrap.sh'], { input: bootstrap(), encoding: 'utf8', timeout: 60000 })
    sshRun('rm -f /work/DONE; nohup bash /work-bootstrap.sh > /work-sweep.log 2>&1 & echo launched')
    console.log('  launched on the box; polling for progress\n')

    let done = false
    let lastSeen = ''
    while (Date.now() < deadline) {
      await sleep(30000)
      try {
        if (sshRun('cat /work/DONE 2>/dev/null || true').trim()) { done = true; break }
        const tail = sshRun('tail -n 2 /work-sweep.log 2>/dev/null || true').trim()
        const line = tail.split('\n').filter(Boolean).pop() || ''
        if (line && line !== lastSeen) { console.log(`  ${line.slice(0, 120)}`); lastSeen = line }
      } catch (e) {
        // A dropped poll is not a dead run; the work continues on the box.
        console.log(`  (poll failed, retrying: ${String(e.message).split('\n')[0].slice(0, 60)})`)
      }
    }

    // Take whatever exists, finished or not — but prefer the FINISHED file.
    //
    // partial.json is rewritten after every cell and never deleted on success, so a
    // completed sweep leaves both files behind. Reading the partial first meant a
    // fully successful run was recorded as `partial: true`, without its gpuHours,
    // while the authoritative file sat next to it ignored.
    // Newest first, not alphabetical. The bootstrap clears committed results, so
    // this is belt-and-braces: if anything stale ever reappears on the box, the
    // file this run just wrote still wins.
    const candidates = [
      'ls -1t /work/data/benchmarks/*.json 2>/dev/null | grep -v partial.json | head -1',
      'echo /work/data/benchmarks/partial.json'
    ]
    let raw = ''
    for (const cmd of candidates) {
      try {
        const path = sshRun(cmd).trim().split('\n')[0]
        if (!path) continue
        raw = sshRun(`cat ${path} 2>/dev/null | head -c 400000 || true`).trim()
        if (raw.startsWith('{')) break
      } catch { /* try the next */ }
    }
    if (!raw.startsWith('{')) {
      const log = (() => { try { return sshRun('tail -n 40 /work-sweep.log || true') } catch { return '(log unreadable)' } })()
      // The sweep's own stdout says "starting vLLM" and nothing more; vLLM's output
      // is what explains a server that never came up. Fetch it from disk, because
      // the sweep process may still be mid-wait and about to be destroyed with it.
      const vllm = (() => {
        try {
          const out = sshRun('tail -n 40 /work/data/benchmarks/vllm-tp*.log 2>/dev/null || true').trim()
          return out || '(no vLLM log — the server process wrote nothing)'
        } catch { return '(vLLM log unreadable)' }
      })()
      const why = done
        ? 'the sweep reported finished but wrote nothing — that is a bug in benchmark-tp.mjs, not a budget problem'
        : `the sweep ran out of time (${CFG.runMinutes}min of sweep budget, ${CFG.maxMinutes}min money cap) before completing a single cell`
      throw new Error(`no results on the box: ${why}.\n\nSweep log:\n${log}\n\nvLLM output:\n${vllm}`)
    }
    const result = JSON.parse(raw)
    if (!done) console.log('\n  budget expired — recovered partial results')

    // Record what it cost and where it ran: a benchmark nobody can price is a
    // benchmark nobody can repeat.
    result.rental = {
      provider: 'vast.ai',
      offerId: pick.id,
      instanceId,
      dollarsPerHour: pick.dph,
      datacenter: pick.datacenter,
      billedMinutes: Number(((Date.now() - billingStart) / 60000).toFixed(1)),
      estimatedCost: Number((pick.dph * ((Date.now() - billingStart) / 3.6e6)).toFixed(2))
    }

    mkdirSync(join(ROOT, 'data', 'benchmarks'), { recursive: true })
    // The driver builds its own filename rather than reusing the on-box one, so the
    // collision fix applied to benchmark-tp.mjs did not reach the path that cloud
    // runs actually take. date+gpu+model collides on the case `verified` needs: two
    // independent runs of the same configuration on the same day.
    const stamp = new Date().toISOString().slice(11, 16).replace(':', '')
    const name = `${result.measuredAt}-${stamp}-${(result.environment.gpuName || 'gpu').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${CFG.model.split('/').pop().toLowerCase()}.json`
    const path = join(ROOT, 'data', 'benchmarks', name)
    writeFileSync(path, JSON.stringify(result, null, 2) + '\n')

    console.log(`\nWrote data/benchmarks/${name}`)
    console.log(`Rental cost: about ${money(result.rental.estimatedCost)}`)
    console.log(`\nNext: node scripts/ingest-benchmarks.mjs data/benchmarks/${name}`)
  } finally {
    await destroy('finished')
    if (sshKeyId) {
      try {
        await api(`/ssh/${sshKeyId}/`, { method: 'DELETE', body: JSON.stringify({}) })
        console.log(`  removed the ephemeral ssh key (id ${sshKeyId})`)
      } catch { console.error(`  note: could not remove ssh key ${sshKeyId}; delete it at https://cloud.vast.ai/manage-keys/`) }
    }
    rmSync(tmp, { recursive: true, force: true })
  }
}

main().catch(async (e) => {
  console.error(`\nFailed: ${e.message}`)
  await destroy('failed')
  process.exit(1)
})
