# Cutting a release

Four things carry a version, and they drift apart silently. This is the order that
keeps them honest.

| Artefact | What it versions |
|---|---|
| `package.json` | the software |
| git tag + GitHub release | the repository snapshot |
| **Zenodo deposit + DOI** | the *citable record* — paper, calculator and dataset together |
| `CITATION.cff` | what a citing author is told |

The one that matters most is the Zenodo deposit, because it is the only one someone
else's bibliography points at. A stale DOI does not look stale — it looks like the
current paper.

---

## The rule that prevents the drift

**`CITATION.cff`'s `version` and `date-released` describe the Zenodo deposit, not the
git tag.** Do not advance them until the deposit exists. Bumping them first makes the
repository claim a published record that nobody can retrieve, which is worse than
being behind.

This is why `v0.1.0` was tagged with `CITATION.cff` left at `1.0.0`: the software
moved and the citable record had not.

---

## Order of operations

### 1. Decide whether the paper moved

Not every software release needs a new deposit. A new deposit is needed when the
**paper's claims** changed — not when the code did.

It is needed if any of these happened:

- a figure or table moved (`npm test` fails the golden transcript and names them)
- a claim was withdrawn, weakened or added
- the feeds were re-pinned (`npm run refresh:paper`)
- a measurement was added that the paper cites

If only code changed, tag the software and stop. The DOI still describes the paper
accurately.

### 2. Regenerate everything the paper prints

```bash
npm run paper:figures     # tables
npm run paper:charts      # figures 2-5, 7, 8
npm run paper:pdf         # the PDF people actually download
npm test                  # golden transcript must pass
```

Then **read the PDF**, and confirm the corrections are in it. Extracting the text and
grepping for the figures you expect catches a stale render, which has happened:

```bash
python3 -c "
from pypdf import PdfReader
t=''.join((p.extract_text() or '') for p in PdfReader('docs/from-free-weights-to-reliable-tokens.pdf').pages)
for probe in ['94%','52','11.0']: print(('FOUND ' if probe in t else 'MISSING ')+probe)"
```

### 3. Tag the software

```bash
npm version <patch|minor|major> --no-git-tag-version   # or edit package.json
git commit -s -am "Release X.Y.Z"
git tag -a vX.Y.Z -m "..."
git push && git push origin vX.Y.Z
gh release create vX.Y.Z --notes-file <notes>
```

Release notes should name what was **withdrawn or weakened**, not only what was
added. See the `v0.1.0` notes: §13's 0% throughput finding and §8's uptime-variance
argument both changed against the project's own earlier claims, and saying so is the
point.

### 4. Cut the Zenodo version — *only the maintainer can do this*

The deposit lives under the maintainer's Zenodo account, so this step cannot be
automated from CI or delegated.

1. Open the concept DOI: <https://doi.org/10.5281/zenodo.24516237>
2. **New version** — this preserves the concept DOI and mints a new version DOI.
   Never edit the existing version in place; a published record must stay
   retrievable as cited.
3. Upload the regenerated `docs/from-free-weights-to-reliable-tokens.pdf`.
4. Describe what changed, in the changelog's own terms. Anyone arriving from the old
   DOI needs to know whether the claim they cited still stands.
5. Confirm the licence fields: **CC BY 4.0** for the paper and dataset, Apache-2.0 for code.
   Zenodo offers one licence field; the deposit is predominantly the paper, so CC BY
   4.0 is the right answer, with the code licence stated in the description.

### 5. Update `CITATION.cff` last

Now that the deposit exists:

```yaml
version: X.Y.Z
date-released: 'YYYY-MM-DD'   # the Zenodo publication date
```

Leave the **concept** DOI (`10.5281/zenodo.24516237`) first in `identifiers`. It is
the one that resolves to whichever version is newest, which is what a citing author
wants. The version DOI minted by step 4 goes below it, labelled as the pin to that
one deposit.

Zenodo's two DOIs differ by one digit here, and this file told the maintainer for
months that `...24516238` was the concept DOI "because it always resolves to the
newest version". It is the version DOI — v1's — and the Zenodo API says so directly:
`https://zenodo.org/api/records/24516238` reports `"conceptdoi":
"10.5281/zenodo.24516237"`. Read it off the record, never off the numbering; a
concept DOI is not reliably the lower number, and the whole repository had frozen on
v1 before anyone checked. `test/paper-consistency.test.js` now fails if the version
DOI reappears anywhere that reads as a citation, so this instruction cannot quietly
go wrong again.

---

## Known outstanding

As of 2026-12-06 the deposit is **version 1.0.0, released 2026-08-25**, and the paper
has moved materially since:

- §13 reported throughput disclosure at **0%** and read it as a market-transparency
  finding. That reading was withdrawn; re-measured with an authenticated pull it is
  **94%**, and the same weights are served between 12 and 619 tokens/sec across 22
  providers — a 52× spread.
- §8's uptime-variance evidence was **weakened** against itself when the observed
  30-minute floor rose from 27% to 87% in a quarter.
- §10 gained a measured concurrency span (11.0× and 10.6× on two cards).

**Anyone citing the DOI today receives the paper with the withdrawn claims in it.**
That is the strongest argument for cutting a new version before the paper is posted
anywhere that attracts citations.
