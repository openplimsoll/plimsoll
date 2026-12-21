# Foundation readiness

What a neutral steward, a fiscal host or a funder would ask for, and what this
project can actually produce today.

**As of 2026-12-19.** Every row was checked against the repository or the live API
named in its evidence column on that date, not inferred from a previous audit. Rows
that could not be checked say so.

This is written to be used as a to-do list and to be handed to somebody deciding
whether to take the project on. It is therefore more useful if it is unflattering,
and several rows below are. If a row here says `met` and a reviewer finds otherwise,
that is a bug in this file and worth an issue.

---

## The short version

The code is in better shape than the paperwork, and the paperwork is in better shape
than the project. A stranger can clone this repository and regenerate every published
figure in under ten seconds with no credentials and no network — that part is
genuinely unusual and is the strongest thing here. The licence documents, the DCO,
the conflict-of-interest disclosure and the correction record are all real and all
better than most single-maintainer projects manage.

**Three things would stop a transfer conversation, and none of them is a document.**

1. **Every asset resolves to one account.** The GitHub org has one member, the repo
   has one collaborator, the Zenodo deposit sits on a personal account, and the
   deployment is on another. Verified: `gh api orgs/openplimsoll/members` returns
   `brettleehari` and nothing else.
2. **The archived DOI serves a paper the project has partly retracted.** The live
   record holds one PDF, dated 2026-10, predating three recorded corrections.
   `docs/releasing.md` already says this in its own words. For a project whose
   identity is that corrections are recorded rather than quietly edited, this is the
   sharpest self-contradiction on the list.
3. **No independent review has ever happened.** One human review event exists across
   the whole pull-request history, and it is the maintainer's. `main` has no required
   status checks, so the golden transcript and the retraction test — the two
   mechanisms the project's credibility rests on — are advisory.

A fourth, which is not a readiness gap but belongs next to them: **the daily
observation log has been silently losing data since the month rolled over.** All 117
rows are dated November. Verified by `ls data/observations/*/` — every source holds
`2026-11.jsonl` and nothing else, while the collection job reports success daily. It
is a one-line fix and it is deliberately **not** in this pull request, because it is
a code change to a workflow and belongs in its own.

**On the choice of body:** this document does not recommend applying to one. Every
body with a public bar — the LF sandboxes, NumFOCUS affiliation, the Apache
Incubator — gates on contributor count or on a committer group this project does not
have, and the Incubator's three-committer floor is not close. One message to one
existing contributor moves more rows below than any application would.

---

## 1. Custody, succession and the bus factor

| Requirement | State | Evidence | What to do | Effort | Blocking |
|---|---|---|---|---|---|
| A written path out of maintainership | **met** (new) | Was [#60](https://github.com/openplimsoll/plimsoll/issues/60); `GOVERNANCE.md` now has a 90-day dormancy test, a custody table and transfer conditions | Review the numbers; 90 days is a judgement call made numeric, not a law | done | no |
| More than one human with access to anything | **missing** | `gh api orgs/openplimsoll/members` → one login. `gh api .../collaborators` → one, admin | Grant a second human org membership and repo triage. Reversible, costs nothing, and no paperwork substitutes for it | needs a person | **yes** |
| Somebody other than the maintainer can cut a release | **missing** | `docs/releasing.md` step 4: "only the maintainer can do this... cannot be automated from CI or delegated" | Move the deposit to a Zenodo community, or record who the second credential holder would be and the recovery path | needs a person | **yes** |
| A credential and infrastructure inventory | **met** (new) | Five secrets across the workflows; Render, Zenodo and the GitHub org besides | `GOVERNANCE.md`'s custody table now names each one and what breaks without a handover. Correct `docs/deployment.md:127`, which says the project "keeps no shared credentials anywhere, including CI" — that sentence is false against four workflow secrets, and it is the sentence an evaluator would rely on to conclude there is nothing to transfer | hours | no |
| The co-maintainer path can be walked | **partial** | `GOVERNANCE.md` step 2 is "review someone else's work"; no outside contributor has ever been able to | Request a review from a repeat contributor and grant the rights to perform it. The ordering in the document was backwards and now says so | hours | no |
| A credible second-maintainer candidate exists and has been asked | **partial** | One contributor has 14 commits on `main`, all signed off, and has moved a published figure through the golden transcript | Ask. `GOVERNANCE.md` step 3 is literally "be asked", and the offer has never been made to the one person who meets steps 1 and 2 | minutes | no |
| A Code of Conduct route that survives the maintainer being the subject | **missing** | `CODE_OF_CONDUCT.md:37-44` routes reports to the maintainer, then escalates to "other members of the project's leadership" — a body of zero people | Either name one external person who has agreed to receive reports, or delete the escalation sentence and say plainly that no independent route exists. The current text is worse than either | needs a person | **yes** |

---

## 2. Licensing and intellectual property

| Requirement | State | Evidence | What to do | Effort | Blocking |
|---|---|---|---|---|---|
| The code licence is clear and the relicence is defensible | **met** | Apache-2.0, `NOTICE` "Prior licensing" carries the MIT sublicensing argument, `LICENSE-MIT-HISTORICAL` preserves the text | Nothing | — | no |
| The DOI'd paper's licence is stated once and fit for prose | **met** (new) | `.zenodo.json` said `apache-2.0` / `software`; the live record says `cc-by-4.0` / preprint; five other files said CC BY. Changed by [#75](https://github.com/openplimsoll/plimsoll/pull/75), titled "Fix citation and Zenodo metadata consistency" | Fixed, and now asserted by `test/paper-figures-in-prose.test.js` with a case proving the assertion can fail. **Still open:** confirm whether the GitHub–Zenodo webhook is enabled, and write the answer down — the blast radius of that file depends entirely on it and nothing in the repository states it | minutes | no |
| The dataset carries a licence | **met** (new) | `LICENSE-CONTENT` scoped CC BY to `docs/` and `server/price-history.json` only, naming none of `data/` | `data/LICENSE` added; CC BY 4.0, with the reasoning against CDLA-Permissive-2.0 and the share-alike instruments written out | done | no |
| A benchmark submitter is told what they are granting | **met** (new) | `data/benchmarks/README.md` is a good four-step guide that never mentioned a licence; `schema/measurement.schema.json` collects name and employer with no rights field | "What you are granting" section added; optional `license` field added to the schema. **Deliberately not done:** making a `rights` acknowledgement *required*, which would invalidate both existing files and is a decision about other people's data | done | no |
| Contribution provenance for third-party work in the artefact | **partial** | 81 of 251 commits signed off. Exactly two are external, pre-DCO and still live: `4e6785c` (#43) and `2de257e` (#18) | `NOTICE` now records the position and names both commits. **Needs a person:** ask both authors to confirm the DCO and the Apache-2.0 relicence in writing — one email closes the patent-grant residue too, since §3 binds only contributors who contributed under Apache 2.0. If either is unreachable, note which files would have to be rewritten; `client/src/urlState.js` is one author's whole file, which is the awkward one | needs a person | **yes** |
| A licence declaration cannot change without a test failing | **met** (new) | The one test named for metadata consistency read `.zenodo.json` and asserted only on description substrings | Extended, with a mutation case in the house style of `test/workflow-gates`' "the scan can actually see a bad condition" | done | no |
| `CITATION.cff` describes an artefact that exists | **partial** | Live record: preprint, version `null`, issued 2026-10, one PDF. The file said `type: software`, `version: 0.1.0`, `date-released: 2026-12-02`, and advertised a price range matching neither file in the repository | `preferred-citation` of `type: article` added so tooling resolves the paper; the price range now reads off the pinned file and is asserted against it. **Still open:** the top-level `version`/`date-released` describe the git tag, which contradicts `docs/releasing.md:21-27`. One of the two should move | minutes | no |
| The inbound instrument covers prose and data, not only code | **partial** | The DCO certifies submission "under the open source license indicated in the file"; CC BY 4.0 is not OSI-approved, and the dual grant is one appended sentence at the end of `CONTRIBUTING.md` | Keep the DCO — a foundation wants provenance, which a DCO supplies. State the dual grant in the sign-off section where contributors read it, in the PR template, and in `data/benchmarks/README.md`. The last of those is done | hours | no |
| Third-party code in the distributed artefact is attributed | **met** (new) | `@resvg/resvg-js@2.6.2` is MPL-2.0, a production dependency, imported at `server/og.js:1` and shipped in the container. `NOTICE` named no dependencies | MPL-2.0 §3.2 source notice and the LiteLLM MIT copyright line added to `NOTICE` | done | no |
| The name is owned, policed and cleared | **partial** | Before this change the only trademark text in the repository was the maintainer's own note that it is "unchecked" | `TRADEMARKS.md` written, `NOTICE` line added — that is the policy half, and it is the free half. **Needs a professional:** a real clearance search in the relevant class. A rename is survivable now and will not be once the DOI, the paper and the dataset all cross-cite the name | needs a person | no |

---

## 3. The archive and reproducibility

| Requirement | State | Evidence | What to do | Effort | Blocking |
|---|---|---|---|---|---|
| A stranger can clone, install and run the suite green | **met** | Fresh clone, `npm ci`, `npm test` → 327 pass, 0 skipped, no prompts and no keys | Nothing. Say it in any application: zero to every published figure in under ten seconds of compute on a machine with nothing installed but Node | — | no |
| Every published figure regenerates deterministically and offline | **met** | `scripts/paper-figures.mjs` output is byte-identical to `test/golden/paper-figures.txt`, and stays so with the network blocked | Nothing. This is a verified fact rather than a claim, which is rare enough to be worth stating precisely | — | no |
| The archived record holds what a third party would rebuild from | **missing** | `https://zenodo.org/api/records/24516238` returns one file: the PDF, 1,846,776 bytes. No code, no calculator, no price series. Four files in the repository said it covered all three | Two parts. The false claim is corrected in this pull request. Depositing the software and the dataset needs the webhook enabled and a tag cut | hours | **yes** |
| The archived record reflects the paper's current claims | **missing** | Archive is 33 pages and dated 2026-10; the current text is 37 and carries three corrections the archive does not. `docs/releasing.md` already states the consequence | Cut the new Zenodo version. This is the one item where doing nothing actively propagates withdrawn claims under a permanent identifier | hours | **yes** |
| Citations point at the DOI that follows new versions | **met in the repository** | Verified against the Zenodo API: record 24516238 reports `conceptdoi: 10.5281/zenodo.24516237`, and DataCite reports `HasVersion` from ...237 to ...238. So **...238 is the version DOI and ...237 is the concept DOI** — the opposite of what `docs/releasing.md:107` assumed. Fourteen citation sites cited ...238; all now cite ...237, and `test/paper-consistency.test.js` fails on any new occurrence of ...238 outside the few places that name it as the v1 pin | Nothing in the repository. Two things outside it: the deposited PDF prints ...238 inside its own how-to-cite block and cannot be corrected retroactively, so the next version's description should say which DOI to use; and ResearchGate's copy carries the old citation | hours | no |
| The published PDF says what the generator says | **missing** | §8 reads "20 of 55 models (36%)" in the markdown and "21 of 55 models (38%)" in the committed PDF, which is what `README.md:7` offers as the primary way to read the paper | Add a CI check that extracts the PDF's text and asserts the figures the prose test already reads out of the transcript. The project's rule is that the transcript wins; right now that rule stops at the file boundary of the thing people download | hours | no |
| The daily observation log actually records daily | **missing** | 117 rows, every one November, last dated 2026-11-30. `ls data/observations/*/` shows only `2026-11.jsonl` in all three sources, while the collection job reports success every day | One line: `git add -A -- data/observations` before the diff check, or gate on `git status --porcelain` instead of `git diff --quiet`, which cannot see an untracked file. Nineteen days are unrecoverable — the upstream feeds keep no history, which is the stated reason the log exists. Add a test asserting the log holds a row for the current month | minutes | **yes** |
| `CHANGELOG.md` tracks releases | **missing** | `grep '^## ' CHANGELOG.md` returns exactly one heading: `## Unreleased`, while a v0.1.0 release was tagged on 2026-12-02 | Rename the block to `## 0.1.0 — 2026-12-02` and open a fresh `Unreleased`. `README.md` points readers here for the claims that were withdrawn, and for the last hundred-odd commits that has not been true | minutes | no |
| The price dataset is independently archived and citable | **missing** | No dataset deposit exists. `CITATION.cff` lists it as a `type: data` reference with no DOI. The live series slides — old points drop off the front — so a citation to the repository path resolves to different data over time | Deposit the pinned copy with its own DOI and add a data-availability statement naming which file is frozen and which slides. The sliding window makes this urgent rather than deferrable | hours | no |
| The full verification path runs on a clean machine | **partial** | The default suite is hermetic. Three paths are not: the browser suite needs a real Chrome, the PDF build needs `python3` with `markdown` and there is no `requirements.txt`, and the container job needs Docker | Add `scripts/requirements.txt` with pinned versions and a four-line prerequisites table in `CONTRIBUTING.md`. A reviewer who cannot build the PDF concludes the paper is not reproducible even though the tables are | minutes | no |
| "`npm test` regenerates every number the paper publishes" is accurate | **partial** | It pins the generated tables exactly and ties a listed set of prose figures to them. Most figures the paper states in words are not pinned — the §8 count wrong in the PDF today is one that *is* listed and still escaped | Soften the claim in `claude.md` and `CONTRIBUTING.md` to what is true, or close the gap by emitting every paper-stated figure from the generator. The honest framing costs nothing and matches the project's own grading discipline; the current phrasing is itself an ungraded claim | days | no |
| Reproduction instructions state the observable truth | **partial** | `README.md` and `CONTRIBUTING.md` both say the suite takes about half a second; measured, it is roughly 9 seconds, because it has grown to 327 tests from the ~119 the claim was written against | Update both, or drop the number. CI already has a test-count floor; the runtime belongs in the same guard | minutes | no |

---

## 4. Security and supply chain

Scorecard, run live on 2026-12-19 against commit `a95904b`: **6.1/10**. Zeros on
Token-Permissions, CII-Best-Practices, Fuzzing and Contributors; 1 on Code-Review.
The pattern across this section is not sloppiness — it is documentation describing a
control that is not switched on, which is the failure class `claude.md` names as the
most dangerous bug in this repository.

| Requirement | State | Evidence | What to do | Effort | Blocking |
|---|---|---|---|---|---|
| A disclosure process with a real contact and a commitment | **partial** | `gh api .../private-vulnerability-reporting` → `{"enabled":false}`, so the link `SECURITY.md` sends reporters to does not open for the public. Scorecard Security-Policy 4/10 | Enable private vulnerability reporting — one repository toggle. `SECURITY.md` now carries a working fallback, a staged response commitment and a safe-harbour paragraph, and says plainly that a report reaches exactly one human | minutes | no |
| Secret scanning and push protection on a public repository | **missing** | `gh api repos/openplimsoll/plimsoll --jq .security_and_analysis` → `secret_scanning: disabled`, `push_protection: disabled`. Both free on public repositories | Enable both, before the next outside benchmark submission rather than after one leaks a key. This matters more here than elsewhere: the documented contributor path asks strangers to hold live Vast.ai and OpenRouter keys locally and open a pull request from that working tree. It would be the submitter's key, not the project's, which makes it worse rather than better | minutes | no |
| Dependabot alerts actually reach the repository | **partial** | `dependabot_security_updates: disabled`. `.github/dependabot.yml` closes with a paragraph on how advisories will arrive as individual pull requests — a mechanism that cannot fire | Enable alerts and security updates, or correct the comment. Right now the file asserts a control the repository does not have | minutes | no |
| The dependency auto-merge gate works at all | **missing** | Every run in its history is `startup_failure`, zero jobs, no logs. Tracked as [#42](https://github.com/openplimsoll/plimsoll/issues/42). `GOVERNANCE.md` already confesses it | Run the diagnostic #42 names and nobody has run: a single `echo` step on `pull_request_target` on a throwaway branch. Until then, stop treating auto-merge as a control that exists | hours | no |
| Workflow tokens scoped to least privilege | **missing** | Scorecard Token-Permissions **0/10**. Top-level `contents: write` in `benchmark.yml` and `dependabot-auto-merge.yml`; `security-events: write` in `codeql.yml`; the same shape in `observe.yml` and `refresh-data.yml` | Move each write grant down to the job that needs it and leave `contents: read` at the top. Mechanical, five files, and it is the largest single Scorecard movement available for the least work. `ci.yml` and `claude-review.yml` already do it correctly — copy their shape | minutes | no |
| Actions pinned to commit SHAs | **missing** | 29 of 32 `uses:` lines are mutable tags, including `anthropics/claude-code-action@v1`, which runs on fork pull requests with `pull-requests: write`, `issues: write` and the repository's only configured secret | Pin to full SHAs with a version comment, starting with the two that hold write scopes and secrets. Turn on `sha_pinning_required`. Then extend `test/workflow-gates.test.js` with a ~20-line assertion that every `uses:` matches a 40-hex ref, so the next unpinned action fails the suite rather than a future audit | hours | no |
| Branch protection and required checks on `main` | **partial** | `gh api .../branches/main/protection` → 404, "Branch not protected". One ruleset, `non_fast_forward` and `deletion` only, admin bypass `always`. So the golden transcript and the retraction test are advisory, and `.github/CODEOWNERS` is documentation rather than a control | Require CI and CodeQL, require one approving review, add `github-actions[bot]` to the ruleset bypass so the data-refresh pushes still land, and narrow the admin bypass from `always` to `pull_request`. Do it **before** granting anyone else write access, not after. The suite passes 327/327 today, so turning the gate on costs nothing right now | minutes | no |
| More than one person can review and merge the cost model | **missing** | Scorecard Code-Review 1/10, Contributors 0/10. `.github/CODEOWNERS` says it in its own header. One account can change `client/src/hwcalc.js` — which is what the DOI'd paper computes its figures from — and have it in production, because `render.yaml` sets `autoDeploy: true` from `main` | Name a second person with merge rights on the tool half; the CODEOWNERS split between tool and paper is sound and should stay. The golden transcript catches *that* a figure moved, not *whether the move was right*, and the person explaining the diff is currently the person approving it | needs a person | **yes** |
| Production deploys are gated on the checks the repository relies on | **partial** | `render.yaml` auto-deploys from `main`; the refresh job pushes snapshots directly to `main` and dispatches CI by hand afterwards, while Render's webhook fires on the push | Either deploy from a hook called by CI once it is green, or accept the window and say so in `docs/deployment.md`. What is not defensible is the current state, where the prose explains carefully why CI must be dispatched manually after a data push and never mentions that production has already shipped that data | hours | no |
| Release and container provenance | **missing** | Scorecard Signed-Releases and Packaging both -1. No registry push, no SBOM, no attestation anywhere. The one release has no assets | Publish the container to a registry on a tag with build provenance and an SBOM. One workflow moves both checks off -1 together and makes the Dockerfile's claim checkable by a stranger | hours | no |
| No compiled binaries in source | **missing** | `git ls-files` lists `scripts/__pycache__/make-paper-pdf.cpython-311.pyc`, tracked, ~15 KB. `__pycache__` is not in `.gitignore` | `git rm --cached` it and add `__pycache__/` and `*.pyc`. Two minutes. A checked-in bytecode blob costs more in credibility than 15 KB in a repository whose stated rule is that every number traces to an input | minutes | no |
| A written threat model | **missing** | `SECURITY.md`'s Scope section is genuinely good analysis and is buried in a policy file. Scorecard CII-Best-Practices 0/10 | Promote Scope into `docs/threat-model.md` and link it, which also answers Security-Policy's "no linked content found". Then fill in the OpenSSF Best Practices questionnaire — the repository can already answer most of it, and it is a form rather than an engineering project | hours | no |

---

## 5. Community

The honest description is **a paper with a reference implementation and one recurring
collaborator**, not a community. Any application that describes it otherwise will be
checked and will fail on the check.

| Requirement | State | Evidence | What to do | Effort | Blocking |
|---|---|---|---|---|---|
| Independent demand — anyone arriving who is not the maintainer or a bot | **missing** | One stargazer, and it is the maintainer. Zero watchers, zero discussions. Of the issues ever filed, all but one are the maintainer's and the other is a bot's. The clone count is CI | Do not call this a community. The repository has been open to contributors for about four weeks, which is the number to quote — the thin figures read very differently against four weeks than against six months | — | **yes** |
| Contributors beyond the maintainer | **partial** | Eight outside humans, 20 commits, 8% of history. Exactly one outside contribution has moved a published number. Nobody outside has edited `hwcalc.js`, `throughput.js` or `verify-submission.mjs` | Report the two tiers separately rather than a contributor count. Add a `.mailmap` so the maintainer's two git identities do not read as two people | minutes | no |
| Contributors come back | **missing** | Seven of eight contributed once. Six of seven forks were last pushed within hours of being created. One contributor's account no longer exists, leaving their commits in the tree and their pull requests returning 404 | Treat the December cohort as the solicited one-shot batch it was. Before soliciting another, build the second rung: issues labelled for returning contributors, and review rights — not more good-first-issues | hours | no |
| Response time to outside contributions | **met** | Median merge latency on merged outside pull requests is about seven hours, and both rejections carry written reasons and apologies | Nothing. Cite it — it is the strongest single number in this audit and the thing a funder most often cannot find | — | no |
| Good-first-issues exist and get taken | **partial** | 20 created, 17 closed, 13 by outside contributors. The inventory is nearly drained and two of the three survivors are data entry | Restock at the *second* rung. Note for any application that the programme produced 13 merges and zero retained contributors, so its throughput is not a community metric | hours | no |
| The `verified` grade has been attempted | **missing** | Never, by anyone. Two measurement files, both the maintainer's, both single-GPU, both the same small model — so the independence check refuses them. The open issues about it carry no comments | The five cents is not the obstacle; a funded GPU account and an audience that does not own GPUs are. Two moves: publish a notebook that runs the harness end to end on a free tier so both the cost and the account go to zero, and take the ask to where GPU owners already are | days | no |
| A recipient a funder can pay | **missing** | No `FUNDING.yml`, no fiscal host, no legal entity, no public org email | Decide the recipient before approaching anyone. The conflict-of-interest section is already written to the standard a sponsor wants, which is the hard half | days | no |
| Coordination hygiene | **partial** | Two of ten outside pull requests were discarded for coordination reasons rather than quality — a collision on an unassigned issue, and one churned by a rename, a relicence and a new required check all landing mid-review | Assign on claim, and freeze repository-wide changes while outside pull requests are open, or rebase them yourself. A 20% coordination-loss rate is what turns a one-shot contributor into a never-again contributor | hours | no |

---

## What this pull request changed, and what it deliberately did not

**Changed:** the data licence and where it is stated; `CITATION.cff` and
`.zenodo.json` agreement with the live record, plus the test that stops it drifting
again; the succession and custody half of `GOVERNANCE.md`; `SECURITY.md`'s contact,
commitment and safe harbour; `TRADEMARKS.md`; `NOTICE`'s third-party software,
provenance and trademark sections; and this file.

**Not changed, on purpose:**

- **The observation-log bug.** A one-line workflow fix that is losing data every day
  and belongs in its own pull request with its own test.
- **The concept-DOI swap.** It edits the paper's prose and a test that pins the DOI,
  and the project's rule is that the paper's prose goes through its author.
- **Every repository and organisation setting.** Nine rows above are toggles only an
  admin can flip. None of them can be done by a commit.
- **Anything that names a person.** No successor, no second credential holder, no
  Code-of-Conduct contact. Each needs somebody to be asked first, and writing a name
  into a governance document before asking is how a governance document becomes
  fiction.

## The decisions that are not a commit's to make

Listed so they are not mistaken for oversights.

1. **Ask the existing contributor to co-maintain.** Moves a blocking row in four of
   the five sections above. One message.
2. **Name a Code-of-Conduct contact who is not the maintainer**, or delete the
   sentence promising one.
3. **Cut the new Zenodo version**, and decide whether the deposit moves to a
   community account first.
4. **Decide whether a required `rights` field on benchmark submissions is worth the
   friction** — it is a decision about other people's data, and the optional field
   added here is the version that imposes nothing.
5. **Decide whether the top-level `CITATION.cff` version follows the git tag or the
   deposit**, and make `docs/releasing.md` agree with whichever it is.
6. **Pay for a trademark clearance search**, or decide not to and accept the rename
   risk knowingly rather than by default.
