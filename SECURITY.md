# Security policy

## Reporting a vulnerability

Please do not open a public issue for a security problem.

**Preferred:** GitHub's [private vulnerability reporting](../../security/advisories/new),
which notifies the maintainer without disclosing the detail publicly.

**If that link does not open a form for you**, the feature is a repository setting
and may not be switched on. In that case email the maintainer directly. The address
is the one on every commit in this repository — `git log -1 --format=%ae` prints it
from a clone — which is a deliberately low-tech route, but it is a real one and it
does not depend on a toggle. Put `security` in the subject.

There is no role alias (`security@…`) yet, and there is no second person to escalate
to. Both are gaps rather than oversights and are recorded as such in
[`docs/foundation-readiness.md`](docs/foundation-readiness.md). A reporter is
entitled to know that a report currently reaches exactly one human.

**What helps.** What you did, what happened, which URL or file, and what you think
an attacker gets. A reproduction beats a scanner line. If you are unsure whether
something is in scope, send it anyway — a wrong guess costs a short reply.

## What to expect, and when

| Stage | Commitment |
|---|---|
| Acknowledgement | Within **7 days** |
| An assessment — in scope or not, and roughly how bad | Within **14 days** of acknowledgement |
| A fix, or a dated plan for one | Within **90 days** for anything confirmed |
| Credit | Named in the advisory and the release notes, unless you ask not to be |

Those are deliberately slower than the figures a funded project would publish. One
person maintains this, sometimes with weeks between sittings, and a 24-hour promise
nobody can keep is worth less than a week-long one that holds. If a deadline here
passes in silence, that is a reason to chase, and a reason to disclose publicly once
90 days have run.

**Safe harbour.** Research done in good faith against this project's own code or its
public demo — finding it, reproducing it, reporting it privately — will not be met
with a complaint or a legal threat. Three things fall outside that: don't test
against the third-party feeds this project reads (LiteLLM, OpenRouter, Vast.ai —
they are other people's infrastructure and not ours to authorise), don't run volume
or denial-of-service traffic at the demo, and don't access, alter or retain anyone
else's data.

## Scope

This is a static calculator with a small server. It holds no user accounts and no
passwords, and it writes nothing to disk per request.

One endpoint accepts a value from the public: `POST /api/subscribe` takes an email
address and forwards it to a hosted mailing list. It is never written to this
service's filesystem — which is ephemeral anyway — never logged, and never echoed
back in a response or an error. If no list is configured the endpoint refuses the
request rather than accepting an address it cannot keep. The realistic surface is:

* The server fetches third-party JSON (LiteLLM, Vast.ai, OpenRouter) and serves a
  normalised form of it. Anything that turns a malicious upstream response into
  code execution or a cross-site scripting vector is in scope.
* Dependency vulnerabilities reachable from the served application.
* `POST /api/subscribe`: anything that turns a submitted address into injection
  against the upstream list provider, or that could cause an address to be logged,
  stored or disclosed.
* The GitHub Actions workflows, which hold `contents: write` and commit data
  snapshots to the default branch.

Out of scope: rate limiting, denial of service against the public demo deployment,
and the accuracy of any cost estimate. Wrong numbers are bugs — please report those
as ordinary issues, which is how the paper has been corrected before.
