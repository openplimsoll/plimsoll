// Regenerates docs/kv-architecture-wanted.md, the contributor-facing list of models
// whose attention parameters are still estimated.
//
// Run it after merging a KV-architecture contribution so the list stays honest —
// an open-source task list that still asks for work already done is how a project
// loses the people who did it.
//
// Run: npm run report:kv
//
// An optional argument redirects the output, so a caller can see what the generator
// emits without overwriting the committed document — see the same note in
// scripts/make-methodology.mjs for why the staleness check needs that.

import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, relative, resolve } from 'node:path'
import { MODELS, KV_ARCH } from '../client/src/hwdata.js'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = process.argv[2] ? resolve(process.argv[2]) : join(ROOT, 'docs', 'kv-architecture-wanted.md')

// A model is "wanted" if it has no entry OR its entry is itself an estimate.
// Having a row is not the same as having published parameters: two of the rows (the
// DeepSeek pair) are hand-entered estimates, so counting rows overstates the
// project's own evidence by exactly two — an error that was repeated in the paper,
// METHODOLOGY.md and four other files. Deliberately no figures in this comment: it
// carried "reported 17 published where the truth is 15", and when the table grew to
// 18 rows the note written to prevent the mistake contained it.
const isPublished = (id) => KV_ARCH[id] && (KV_ARCH[id].basis ?? 'published') === 'published'
const missing = MODELS.filter((m) => !isPublished(m.id))
const have = MODELS.filter((m) => isPublished(m.id))

const rows = missing
  .map((m) => `| ${m.label} | \`${m.id}\` | ${m.params}B total, ${m.active}B active | ${m.org} | ${KV_ARCH[m.id] ? 'has estimated parameters — needs checking against the model card' : 'no parameters'} |`)
  .join('\n')

const doc = `# Wanted: KV-cache architecture for ${missing.length} models

**This is the best first contribution to this project, and it needs no knowledge of
the codebase.**

Every model's KV cache size per token is set by its attention architecture:

\`\`\`
KV bytes per token = 2 x layers x kv_heads x head_dim x bytes
\`\`\`

That number decides how much GPU memory a replica needs, and therefore how many GPUs
a deployment needs, and therefore the cost. We have published parameters for
**${have.length} of ${MODELS.length}** catalogue models. The other **${missing.length}** are
estimated from parameter count, which is exactly what the paper argues is wrong: a
671B model with multi-head latent attention holds a *smaller* cache per token than a
70B model with grouped-query attention.

## What to do

1. Pick a model from the table below that nobody has claimed.
2. Open its \`config.json\` on Hugging Face, or its model card.
3. Read off four fields:
   - \`num_hidden_layers\` → **layers**
   - \`num_key_value_heads\` → **kvHeads**
   - \`head_dim\` → **headDim** (or \`hidden_size / num_attention_heads\`)
   - the attention kind: grouped-query (\`gqa\`) or multi-head latent (\`mla\`)
4. Open an issue using the [KV-cache architecture template](../../issues/new?template=kv-architecture.yml),
   or send a pull request adding the entry to \`KV_ARCH\` in \`client/src/hwdata.js\`.

For multi-head latent attention, give the latent dimension instead of heads and head
dimension, and set \`kind: 'mla'\`.

## Please include the source

An entry with a link to the config it came from is \`published\`. One without it is
another estimate, which is what we already have.

## Models still needed

| Model | Catalogue id | Size | Organisation | What is missing |
|---|---|---|---|---|
${rows}

---

*Generated from the catalogue by \`npm run report:kv\`.*
`

writeFileSync(out, doc)
console.log(`Wrote ${relative(ROOT, out)} — ${missing.length} wanted, ${have.length} published, ${MODELS.length} total`)
