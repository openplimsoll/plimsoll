
import { readdirSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, resolve } from 'node:path'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const OBS = join(ROOT, 'data', 'observations')

export function readObservations(source, directory = OBS) {
  const dir = join(directory, source)
  const files = readdirSync(dir)
    .filter((file) => /^\d{4}-\d{2}\.jsonl$/.test(file))
    .sort()

  const runs = []
  let pending = []

  for (const file of files) {
    const lines = readFileSync(join(dir, file), 'utf8').split(/\r?\n/)

    for (const line of lines) {
      if (!line.trim()) continue

      const record = JSON.parse(line)

      if (record.k === 'obs') {
        pending.push(record)
      } else if (record.k === 'digest') {
        runs.push({
          date: record.t,
          digest: record,
          observations: pending
        })
        pending = []
      }
    }
  }

  if (pending.length) {
    throw new Error('Observation records are missing their following digest')
  }

  return runs
}

export function provenanceOf(digest) {
  if (digest.live === true) return 'live'
  if (digest.live === false) return 'fallback'
  return 'unknown'
}

export function numericFields(value, prefix = '') {
  const fields = {}

  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return fields
  }

  for (const [key, item] of Object.entries(value)) {
    const name = prefix ? `${prefix}.${key}` : key

    if (typeof item === 'number' && Number.isFinite(item)) {
      fields[name] = item
    } else if (item && typeof item === 'object' && !Array.isArray(item)) {
      Object.assign(fields, numericFields(item, name))
    }
  }

  return fields
}

export function buildTrends(runs, { id, field, days } = {}) {
  const latest = new Map()
const movements = []
const series = []
// What the log actually contains, gathered before the --id and --field filters run.
// A name that matches nothing empties the set before any comparison, and the caller
// cannot otherwise tell that from a genuinely quiet period.
//
// Per id as well as in aggregate, because the sources are not homogeneous: of the 56
// ids in token-prices only 28 record cacheRead, and in openrouter command-r-plus is
// the single id with no tpMed. A field present somewhere in the source is therefore
// no evidence that the id actually asked about records it.
const knownIds = new Set()
const knownFields = new Set()
const fieldsById = new Map()
   const latestDate = runs.length
    ? Date.parse(runs[runs.length - 1].date)
    : Date.now()

  const cutoff = days
    ? latestDate - days * 86400000
    : -Infinity

  for (const run of runs) {
       
    const provenance = provenanceOf(run.digest)

    for (const observation of run.observations) {
      const fields = numericFields(observation.v)

      knownIds.add(observation.id)

      let own = fieldsById.get(observation.id)
      if (!own) fieldsById.set(observation.id, own = new Set())

      for (const name of Object.keys(fields)) {
        knownFields.add(name)
        own.add(name)
      }

      if (id && observation.id !== id) continue

      const selected = field
        ? { [field]: fields[field] }
        : fields

      for (const [name, value] of Object.entries(selected)) {
        if (typeof value !== 'number') continue

        const key = `${provenance}:${observation.id}:${name}`
        const previous = latest.get(key)

        if (previous !== undefined && previous !== value) {
          const change = value - previous
          movements.push({
            date: run.date,
            id: observation.id,
            field: name,
            provenance,
            from: previous,
            to: value,
            change,
            percent: previous === 0 ? null : (change / previous) * 100
          })
        }

        latest.set(key, value)
      }
    }
    for (const [key, value] of latest.entries()) {
      const [entryProvenance, entity, name] = key.split(':')

      if (entryProvenance !== provenance) continue
      if (id && entity !== id) continue
      if (field && name !== field) continue

      series.push({
        date: run.date,
        id: entity,
        field: name,
        provenance: entryProvenance,
        value
      })
    }
  }
    
  const recent = movements.filter(
    (movement) => Date.parse(movement.date) >= cutoff
  )

    return {
    movements: recent,
    series,
    knownIds: [...knownIds].sort(),
    knownFields: [...knownFields].sort(),
    knownFieldsById: Object.fromEntries(
      [...fieldsById.entries()].map(([entity, names]) => [entity, [...names].sort()])
    ),
    latest: Object.fromEntries(
      [...latest.entries()].map(([key, value]) => [key, value])
    )
  }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
function option(name, fallback = null) {
  const index = process.argv.indexOf(name)
  return index < 0 ? fallback : process.argv[index + 1]
}

const argv = process.argv.slice(2)

if (argv.includes('--help')) {
  console.log(`Usage: npm run trend -- [options]

Read observation history and report movements.

  --source <name>    Required: gpu-prices, token-prices, or openrouter
  --id <entity>      Filter by model or GPU identifier
  --field <name>     Numeric field, e.g. median, in, out, or tpMed
  --days <number>    Show movements within the last N days
  --json             Print machine-readable JSON
  --help             Show this help and exit.`)
  process.exit(0)
}

const source = option('--source')
const id = option('--id')
const field = option('--field')
const daysArg = option('--days')
const days = daysArg === null ? undefined : Number(daysArg)
const asJson = argv.includes('--json')

if (!source || !['gpu-prices', 'token-prices', 'openrouter'].includes(source)) {
  console.error('Please provide a valid --source: gpu-prices, token-prices, or openrouter.')
  process.exit(1)
}

if (days !== undefined && (!Number.isInteger(days) || days < 1)) {
  console.error('--days must be a positive whole number.')
  process.exit(1)
}

let runs

try {
  runs = readObservations(source)
} catch (error) {
  console.error(`Could not read ${source}: ${error.message}`)
  process.exit(1)
}

const report = buildTrends(runs, { id, field, days })

// Absence of a key is not absence of movement. A mistyped --id or --field selects
// nothing, and "No recorded movements in this window." then answers "did the H100
// spot price move?" with an authoritative no about a series that was never read.
if (id && !report.knownIds.includes(id)) {
  console.error(`No observation with id "${id}" in ${source}. Known ids: ${report.knownIds.join(', ') || '(none)'}`)
  process.exit(1)
}

// Once an --id has narrowed the question to one entity, the inventory that matters is
// that entity's. Checking against the whole source would let `--id qwen3-next-80b
// --field cacheRead` through on the strength of some other model recording cacheRead,
// and answer with the same authoritative silence this guard exists to prevent.
const scope = id ? ` on "${id}"` : ''
const fieldsInScope = id ? report.knownFieldsById[id] : report.knownFields

if (field && !fieldsInScope.includes(field)) {
  console.error(`No numeric field named "${field}"${scope} in ${source}. Known fields${scope}: ${fieldsInScope.join(', ') || '(none)'}`)
  process.exit(1)
}

const suppressed = runs
  .filter((run) => run.digest.belowThreshold > 0)
  .map((run) => ({
    date: run.date,
    provenance: provenanceOf(run.digest),
    count: run.digest.belowThreshold
  }))

const result = {
  source,
  entity: id ?? null,
  field: field ?? null,
  windowDays: days ?? null,
  movements: report.movements,
  series: report.series,
  latest: report.latest,
  suppressed
}

if (asJson) {
  console.log(JSON.stringify(result, null, 2))
} else {
  console.log(`OBSERVATION TREND: ${source}`)
  if (id) console.log(`Entity: ${id}`)
  if (field) console.log(`Field: ${field}`)
  if (days) console.log(`Window: ${days} days`)

  if (!report.movements.length) {
    console.log('\nNo recorded movements in this window.')
  } else {
    console.log(`\n${report.movements.length} recorded movement(s):\n`)

    for (const movement of report.movements) {
    const change = movement.change > 0 ? '+' : ''
const cleanNumber = (value) => Number(value.toFixed(4))
const percent = movement.percent === null
  ? 'percentage unavailable'
  : `${movement.percent > 0 ? '+' : ''}${movement.percent.toFixed(1)}%`

console.log(
  `${movement.date}  ${movement.id}  ${movement.field}: ` +
  `${cleanNumber(movement.from)} -> ${cleanNumber(movement.to)}  ` +
  `(${change}${cleanNumber(movement.change)}; ${percent})  [${movement.provenance}]`
)
    }
  }

  if (suppressed.length) {
    console.log('\nChanges detected but not individually recorded:')
    for (const item of suppressed) {
      console.log(`  ${item.date}: ${item.count} suppressed change(s) [${item.provenance}]`)
    }
  }
}
}
