# Status report — Collabora Online 26.04 build evaluation

**Date:** 2026-08-04
**Author:** Om Prakash Chilagani
**Status:** Evaluation complete — **not merged**, pending review
**Repo:** `gramxai/collabora-online`
**Branch:** `code-26.04-packages` (2 commits, based on `main`)

---

## Summary

We evaluated whether we can build the latest stable Collabora Online ourselves,
from source packages, instead of consuming the published `collabora/code` image.

**Result: yes.** We built Collabora Online **26.04.2.4** and verified it working
end to end locally — including opening, editing and saving a `.docx`.

The evaluation also produced a likely **fix for the distroless blocker** that
currently pins our production release to the older 26.04.2.1.1. That fix is
identified but **not yet built or proven**, and is the main thing to decide next.

---

## What was used

| | |
|---|---|
| Upstream source | `CollaboraOnline/online.mirror`, branch `distro/collabora/co-26.04` |
| Upstream commit | `eee69a6` |
| Build path | `docker/from-packages` (installs released CODE `.deb` packages) |
| Our branch | `code-26.04-packages` |
| Product version built | **26.04.2.4** (matches Docker Hub `collabora/code:26.04.2.4.1`) |
| Image | 1.22 GB, distroless, runs as UID 1001 |

**Note on upstream:** Collabora has moved active development to their Gerrit
instance. The GitHub repo we forked now contains only Docker/Kubernetes tooling
on `main` — the source lives in a read-only mirror. This is why the build files
had to be brought in from the mirror rather than found in our fork.

---

## What was tested

Environment: local macOS, **Apple Silicon (arm64)**, Docker 29.0.1.

| Test | Result |
|---|---|
| Image builds from packages | Pass |
| Native arm64 (no emulation) | Pass — CODE publishes amd64, arm64, ppc64el |
| Jail capabilities survive image build | Pass — `cap_sys_chroot`, `cap_sys_admin` intact |
| Container reaches healthy | Pass — 0 restarts |
| `/hosting/discovery`, `/hosting/capabilities` | Pass — HTTP 200 |
| Admin console authentication | Pass — rejects no/wrong password, accepts correct |
| Document conversion (txt → PDF) | Pass — valid PDF |
| **Open a `.docx` in the browser** | **Pass** |
| **Edit and save back via WOPI** | **Pass** — edit verified present in the file on disk |
| Runs without `SYS_ADMIN` capability | Pass, with a performance cost (see below) |

**Not tested: GramX branding on this image.** This is the significant gap — see
Open Risks.

---

## Key findings

### 1. A likely fix for the distroless blocker

Our production release is pinned to CODE 26.04.2.1.1 because 26.04.2.4.1+ images
are distroless (no `/bin/sh`), and our branding step is a `RUN` layer applied on
top of the published image — which cannot execute without a shell.

The `from-packages` build works differently: it **builds the image from
scratch**, and its builder stage is full Debian **with a shell**. Branding could
be injected there, before the final distroless image is assembled. That would
give us branded 26.04.2.4 and let us drop the pin.

**This is a hypothesis, not a result — it has not been built or proven.**

Trade-off: it means building the image ourselves rather than consuming
Collabora's published one. More control over the base image and package set;
also more ownership of rebuilds and security updates.

### 2. Builds are not reproducible without extra work

The build installs whatever is newest in Collabora's package repo — there is no
version pin. Two builds weeks apart produce different Collabora versions from
identical source, and upstream ships point releases roughly weekly.

Mitigation, documented in the runbook: resolve the actual version *after* the
build and use it as an immutable image tag; roll back by redeploying a previous
tag, never by rebuilding.

### 3. AWS Fargate cannot grant the capability Collabora wants

Fargate permits adding only `SYS_PTRACE`; `SYS_ADMIN` is blocked. Without it,
Collabora falls back from bind-mounting each document jail to **copying the jail
tree per document**.

Measured on this build (small documents, warm workers):

| Mode | Avg conversion |
|---|---|
| With `SYS_ADMIN` (bind-mount jail) | 0.08 s |
| Without `SYS_ADMIN` (copy jail) | 0.16 s |

Roughly 2×. Indicative only — the gap widens with larger documents and cold
starts. **ECS on EC2 or EKS can grant the capability; Fargate cannot.** This
should inform the platform choice.

### 4. Load balancer settings that are correctness, not tuning

Collabora is a stateful WebSocket application. Each open document is owned by
exactly one server process, so **session affinity is required** once more than
one instance runs — a client rerouted mid-session loses its document. The ALB's
default 60-second idle timeout will also drop editing sessions and must be
raised.

---

## Open risks

1. **Branding is unproven on the distroless image.** This is the blocker that
   caused the 26.04.2.1.1 pin, and this evaluation did not test it. Everything
   above is moot for production until branding is verified end to end.
2. **The branch does not fit our current repo layout.** It was built against
   `main`; our active work is on `dev` under `gramx/`. It would need rework
   before merging — see below.
3. **Rebuild ownership.** If we build our own images, someone owns the rebuild
   cadence and security updates. Older Collabora point releases do not receive
   long-term backports.

---

## What does not fit yet

The branch was developed against `main` before the `dev` branch work was
visible. Three items would need rework before any merge:

| Item | Issue |
|---|---|
| Base branch | Built on `main`; active line is `dev` |
| Node WOPI test host | We already standardised on the Go WOPI host; this duplicates it and should be dropped |
| `docs/DEPLOY-AWS-ECR.md` | Overlaps our existing `gramx/docs/DEVOPS-HANDOFF.md`; should be folded in, not kept separate |

---

## Recommended next step

Build one image that injects the existing `gramx/branding/` assets in the
`from-packages` builder stage, and verify the branding survives into the
distroless 26.04.2.4 image.

That single test decides everything else. If branding survives, we can move off
the 26.04.2.1.1 pin and onto current Collabora, and the repo restructuring is
worth doing. If it does not, the branch stays a reference spike and we keep the
pin.

**Decision needed:** approval to spend time on that branding test.

---

## References

- Branch: `gramxai/collabora-online` → `code-26.04-packages`
- Build files: `docker/from-packages/`
- AWS runbook produced: `docs/DEPLOY-AWS-ECR.md` (to be merged into
  `gramx/docs/DEVOPS-HANDOFF.md`)
- Current production pin: `release/20260804` → CODE 26.04.2.1.1
