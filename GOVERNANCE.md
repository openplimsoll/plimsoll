# Governance

How decisions get made here, who makes them, and what would have to change for that
to stop being one person.

## The split this project runs on

This repository holds two things with different rules, and conflating them is the
main way it could go wrong.

**The tool** — the calculator, the cost model, the catalogue, the data pipeline.
Open to pull requests from anyone, including ones that prove it wrong. Decisions are
technical and are settled by evidence: a number is right or it is not.

**The paper** — [*From Free Weights to Reliable Tokens*](https://doi.org/10.5281/zenodo.24516238),
a published argument under a named author with a DOI. Corrections are welcome and
credited; its prose and its argument are the author's. A paper whose claims are
edited by committee is not a paper, and a DOI'd record cannot be quietly rewritten.

The tool's numbers *are* the paper's numbers, which is why the golden transcript
test exists: a change to the model announces which published figures it moves.

And the paper is the source of truth for what the tool *says*, not only what it
computes. When the paper retracts a claim the app must stop making it;
`test/paper-consistency.test.js` fails the build anywhere a withdrawn phrasing
survives. Prose drift is how a project ends up arguing with itself in public.

## Who decides

**Maintainer: [@brettleehari](https://github.com/brettleehari)** (Hariprasad
Sudharshan). Currently the only one, which is this project's largest structural
risk and is stated as such in the README rather than hidden.

Day to day: pull requests to the tool are reviewed on the merits and merged when CI
is green and the change is explained. The *policy* on dependency updates is that
patch and minor severity merge themselves and major versions are held for a person,
because this repository has already been bitten by one that passed every check.

That policy is not currently in force. The workflow meant to enforce it has returned
`startup_failure` on every run since it was written and has therefore never
auto-merged anything — every Dependabot PR that landed was merged by hand, including
one that bumped six actions by a major version at once. Tracked as
[#42](https://github.com/openplimsoll/plimsoll/issues/42). Stated here because a
governance document describing automation that does not run is worse than one
describing no automation: a reader relies on it.

Disagreements are settled in the open — in the issue or the pull request, not in
private. Where evidence is available, evidence wins. Where it is not, the change
waits until it is, which is the same standard the paper applies to itself.

## Becoming a co-maintainer

There is no application. The path is:

1. **Contribute substantively more than once.** A few merged pull requests that
   required judgement, not only typo fixes.
2. **Review someone else's work.** Maintenance is mostly reading other people's
   changes, and that is the skill being looked for.
3. **Be asked.** The maintainer offers; you accept or decline.

A co-maintainer gets commit access, a line in CODEOWNERS, and a say in direction.
What is expected in return is a reply within a reasonable time and saying so when
you no longer have the time — stepping back is normal and should be announced, not
performed by silence.

**This is wanted, not tolerated.** A project with one maintainer dies when that
person gets busy.

One honest problem with that path: **step 2 has never been performed by anyone.**
Across every pull request in this repository the only review events are the
maintainer's and a security bot's. Nobody outside has been given the access or the
request that would let them meet the criterion, so the path is documented and
unwalkable, which is a different failure from the path being absent. The fix is on
the maintainer, not on the candidate: ask someone to review, and give them the
rights to do it with, before asking them to have done it.

## Stepping down, going quiet, and what happens if nobody is here

The section above is the way in. This is the way out, and until December 2026 there
was not one — which was [#60](https://github.com/openplimsoll/plimsoll/issues/60),
and it is the first thing anyone assessing this project for a transfer asks about.

Written for a project that currently has **one** maintainer. It does not invent a
committee, a board or a quorum, because there is nobody to put in them and a
governance document describing a body that does not exist is worse than one
describing none.

### Going inactive, on purpose

Say so, in an issue titled so it can be found, with a date you expect to be back or
"indefinitely". Nothing is held against it. Stepping back is normal; the only
version that costs anyone anything is going quiet, because then nobody can tell the
difference between a busy month and an abandonment.

### Dormancy, by the calendar rather than by judgement

The project is **dormant** when no maintainer has responded to an issue or a pull
request for **90 days**. That is a number rather than a feeling so that somebody
other than the maintainer can apply it.

Anyone may open an issue titled `Dormancy check` once that has happened, naming the
dates. If 30 further days pass with no maintainer response, dormancy is established
and the following hold:

- **The automated jobs keep running** and should be left alone. The daily
  observation log, the weekly data refresh, the drift check and CodeQL all run
  unattended and have survived two multi-week gaps already. They are the reason a
  dormant repository is still producing something.
- **The archive is frozen.** No new Zenodo version can be cut — see the custody
  table below — so the DOI goes on serving whatever it last served. Anyone citing it
  during dormancy gets that version, which is a reason to cut a version *before* a
  gap, not during one.
- **A fork is the legitimate response**, not a fault. Apache 2.0 and CC BY 4.0 both
  permit it outright. [`TRADEMARKS.md`](TRADEMARKS.md) says what a fork may call
  itself, which is the only part the licences do not settle.

### What a successor would receive, and what they would not

Stated now, while it is cheap, rather than discovered during an actual handover.

| Asset | Who holds it today | What a successor gets | What breaks without a handover |
|---|---|---|---|
| GitHub org `openplimsoll` and this repository | @brettleehari, sole owner and sole collaborator | Transferable in full, including issues, history and Actions | The org has one member; losing that account loses admin on everything in it |
| Zenodo deposit and the DOI | The maintainer's personal Zenodo account | **Not transferable by anyone else.** Zenodo records cannot be re-pointed by a third party | No new version can be cut; the DOI serves the last deposit permanently |
| `plimsoll.onrender.com` deployment | The maintainer's Render account, `autoDeploy` from `main` | Transferable, or re-creatable from `render.yaml` in an afternoon | The public demo stops; nothing else does, because the paper and the figures reproduce offline from a clone |
| CI secrets (`ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN`, `OPENROUTER_API_KEY`, `VAST_API_KEY`) | The maintainer, as personal keys | Replaceable with the successor's own | The Claude review workflow and the authenticated OpenRouter pull stop; the OAuth token in particular expires on its own during exactly the dormancy it would be needed in. The benchmark workflow is dispatched by hand and spends money, so it should stay stopped |
| The paper's authorship | The named author | Nothing. Authorship does not transfer | Nothing — a successor maintains the tool and may publish their own corrections under their own name |

The split matters: **everything except the DOI and the author's name is
recoverable.** The code, the dataset, the figures and the test suite are in the
repository and reproduce from a clean clone with no credentials. A successor who
received nothing but a fork would lose the archive and the deployment, and would
keep the thing the project is actually for.

### Transfer to a neutral steward

The maintainer is willing to transfer the repository, the org and the name to a
neutral custodian, on these conditions:

1. **Nobody selling one side of the comparison.** Not a GPU provider, not a
   neocloud, not an inference gateway, not a lab whose model is in the catalogue.
   The project's only real asset is that it is disinterested, and a custodian with a
   position in the answer destroys it more thoroughly than a dormant repository
   would.
2. **The correction record survives.** Appendix C, `CHANGELOG.md` and
   `docs/measurement-log.md` stay, including the entries unflattering to the
   project. A custodian who would tidy those away is the wrong custodian.
3. **The grading discipline survives.** `measured` is not awarded for fetching
   something, and `verified` is not awarded to the operator who ran the measurement.
4. **The paper stays attributed**, and its prose stays the author's, as described at
   the top of this document.

No approach has been made to anyone, and this paragraph is not an application. It is
here because the question "would you hand it over, and on what terms" is asked early
and is cheap to answer in advance.

### What is not written here

- **No named successor.** Naming one requires the person to agree first, and nobody
  has been asked. This is the single most valuable thing missing from this document
  and it cannot be fixed by writing.
- **No second credential holder**, for the same reason.
- **No escalation route for a complaint about the maintainer.**
  [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md) promises one and the body it promises
  does not exist. That is tracked in
  [`docs/foundation-readiness.md`](docs/foundation-readiness.md) rather than papered
  over here.

## Authorship and credit

Credit is deliberate here, because the project produces academic output as well as
software.

| What you did | What you get |
|---|---|
| Code, docs, bug reports, data corrections | Named in the release notes and the repository's contributor list |
| A measured benchmark that becomes an anchor | Named in the dataset record and in the paper's acknowledgements, with your run cited |
| Substantive research — a new section, a result that changes a conclusion, analysis that would not exist without you | **Co-authorship** on the next version of the paper, by discussion before the work starts |

If you think your contribution crosses from the second row into the third, say so
early. That conversation is much easier before the work than after it.

## Conflict of interest

**The project's only real asset is that it is disinterested.** It publishes
comparisons between GPU vendors and inference providers in a field where most
published break-even numbers come from parties selling one side of the comparison —
a point the paper itself makes. Protecting that is the first obligation.

**Current disclosures:**

- **The maintainer is employed by a vendor operating in a space adjacent to this
  project's subject matter.** That employer does not fund this work, direct it,
  review it, or see it before publication, and no confidential information from that
  role is used here. All work is done independently and on personal time.

  It is stated plainly because a reader who discovers it elsewhere is entitled to
  wonder what else went unsaid — and because the paper's own argument is that
  published break-even numbers usually come from parties with an interest in the
  answer. The defence is not that the maintainer has no affiliation; it is that every
  figure traces to a dated public feed, the method is published, the code is open,
  and the record of corrections — several of which weakened the project's own
  conclusions — is in git for anyone to check.
- No funding, no sponsorship, and no commercial relationship with any provider named
  in the paper or priced by the tool.

**If that changes** — credits from a GPU provider, sponsorship, paid work related to
the subject — it will be disclosed here, in the paper's disclosure section and on
the results page, *before* the first number produced under it is published. Any such
arrangement must be credits or funding only, with no say over which models or
hardware are measured, no say over timing, and the condition that **every result is
published regardless of outcome**, including results unflattering to the funder.

**Contributors should disclose too.** If you work for a GPU provider, a neocloud, an
inference gateway or a lab whose model is in the catalogue, say so in your first
pull request. It does not disqualify you — people who run this infrastructure know
things the rest of us do not, and that knowledge is welcome. It just has to be
visible.

## Changing this document

By pull request, like anything else. Changes to the conflict-of-interest section
should be proposed in an issue first, because that is the part other people are
relying on.
