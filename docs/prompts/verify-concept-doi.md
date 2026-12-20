# Prompt — verify the Zenodo DOI is the concept DOI

Paste into a session that has the paper context. It is written to be answerable from
the Zenodo record page plus the repository, with no guessing.

**Answered, December 2026.** `https://zenodo.org/api/records/24516238` reports
`"doi": "10.5281/zenodo.24516238"` and `"conceptdoi": "10.5281/zenodo.24516237"`, so
`...238` is v1's **version** DOI and `...237` is the concept DOI. Every citation in
the repository now points at `...237`. Question 3 stands unresolved and cannot be
fixed retroactively: the deposited PDF prints `...238` inside it, so copies already
downloaded carry the version DOI whatever this repository says. The prompt is kept
because the method — read it off the record, never off the numbering — is the part
worth repeating at the next deposit.

---

I need to settle one thing about the Zenodo deposit for my paper, because getting it
wrong pins my citation to a snapshot forever.

Zenodo mints two DOIs for every record:

- a **concept DOI**, which always resolves to the newest version
- a **version DOI**, frozen to one deposit

My `CITATION.cff` cites `10.5281/zenodo.24516238` and describes it as the archived
record covering the paper, the calculator and the dataset together.

**Work out which one that is.** On the record page, Zenodo shows "Cite all versions"
alongside the version-specific DOI, and the versions panel lists every deposit with
its own DOI. The concept DOI is the one offered for citing all versions.

Tell me:

1. Is `24516238` the concept DOI or v1's version DOI?
2. If it is the version DOI — what is the concept DOI, and what exactly do I change
   in `CITATION.cff`?
3. Does the DOI printed inside the PDF itself match? If the PDF hardcodes a version
   DOI, that cannot be fixed retroactively for copies already downloaded, and I need
   to know whether to mention it in the next version's description.

**Why this matters now.** The paper has moved materially since that deposit was
published in August:

- §13 reported throughput disclosure at **0%** and read it as a market-transparency
  finding. That reading is withdrawn — the snapshot was an unauthenticated pull, so
  the zeroes measured our own access, not the market. Re-measured with a key: **94%**.
- §8's uptime-variance evidence **weakened against itself**. The observed 30-minute
  floor rose from 27% to 87% in a quarter, so short-window uptime no longer carries
  that argument.
- §10 gained a measured concurrency span, 11.0× and 10.6× on two cards.

So anyone citing that DOI today receives the paper **with the withdrawn claims still
in it**. I want the citation to point at something living before the paper goes
anywhere that attracts citations.

**Constraints on your answer.**

- Do not tell me to edit the published deposit. A published version must stay
  retrievable exactly as cited. New version, always.
- If you cannot determine which DOI it is from what I have given you, say so and tell
  me precisely where on the page to look. Do not infer it from the number.
- I already have the release ritual written down in `docs/releasing.md` — I need the
  identification, not a general guide to Zenodo.
