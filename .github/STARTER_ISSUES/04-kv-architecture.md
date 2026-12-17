**Title:** Good first issue: supply KV-cache architecture for a model (39 needed)
**Labels:** good first issue, data

**The cheapest useful contribution to this project, and it needs no knowledge of the
codebase.** About fifteen minutes.

A model's KV cache size per token is set by its attention architecture:

```
KV bytes per token = 2 × layers × kv_heads × head_dim × bytes
```

That decides how much memory a replica needs, therefore how many GPUs, therefore the
cost. We have published parameters for **16 of 55** models; the other 39 are
estimated from parameter count — which is exactly what the paper argues is wrong, as
a 671B model with multi-head latent attention holds a *smaller* cache per token than
a 70B model with grouped-query attention.

**What to do:** pick an unclaimed model from
[docs/kv-architecture-wanted.md](../../docs/kv-architecture-wanted.md), open its
`config.json` on Hugging Face, and read off `num_hidden_layers`,
`num_key_value_heads` and `head_dim`. Add it to `KV_ARCH` in
`client/src/hwdata.js`, with a link to the config you read it from.

Comment which model you are taking so two people do not do the same one.
