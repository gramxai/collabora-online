# Collabora Online (CODE) 26.04 — Build and Deploy to AWS

Runbook for building the Collabora Online image from this repo and running it on
AWS. Written for the platform/DevOps team.

Everything marked **Verified** below was tested on this build (`linux/arm64`,
Docker 29.0.1). Everything marked **Confirm** is standard practice you should
validate against your own account, region and AWS docs before rollout.

---

## 1. What this builds

`docker/from-packages/` installs the released Collabora Online Development
Edition `.deb` packages onto a distroless runtime base. It is **not** a rebrand
or a re-tag of `collabora/code` — it is an independent build from the same
upstream packages, so we control the base image, the package set, and the
rebuild cadence.

| | |
|---|---|
| Source branch | `distro/collabora/co-26.04` (upstream mirror `CollaboraOnline/online.mirror`) |
| Product version | **26.04.2.4** — matches Docker Hub `collabora/code:26.04.2.4.1` |
| Package repo | `https://www.collaboraoffice.com/repos/CollaboraOnline/26.04-CODE/CODE-deb/` |
| Runtime base | `registry.opencode.de/oci-community/images/zendis/base` (distroless, **no shell, no package manager**) |
| Image size | ~1.22 GB |
| Listens on | 9980 |
| Runs as | UID/GID 1001 (non-root) |

Licensing: CODE is the free edition. If you hold a Collabora support contract,
rebuild with `--build-arg type=cool` (needs the partner secret URL) or
`type=key` (licence-key edition). Do not ship CODE where you have contracted
for supported Collabora Online.

---

## 2. Choose the target architecture first

The CODE apt repo publishes **amd64, arm64 and ppc64el**, so both Intel and
Graviton nodes are supported. The image architecture must match your node
architecture — there is no runtime emulation.

- **amd64** — standard EC2/ECS/EKS nodes.
- **arm64** — Graviton (`m7g`, `c7g`, `t4g`). Cheaper per vCPU and Collabora is
  CPU-bound, so this is usually the better economics. **Verified** working.

Build a multi-arch manifest if you run mixed node pools (§5.4).

---

## 3. Version pinning — read this before automating

**The Dockerfile installs whatever is currently newest in the CODE apt repo.**
There is no package version pin. Two builds a fortnight apart produce different
`coolwsd` versions from identical source. Collabora publishes new point releases
roughly weekly.

Consequences:

- Never rely on a `latest` tag in ECR.
- Always tag with the **actual** version baked into the image, resolved *after*
  the build (§5.2).
- A rebuild is not a reproducible artifact. To roll back, redeploy a previously
  pushed immutable tag — do not attempt to rebuild an old version.

To extract the version from the built image (**Verified** — works despite the
image having no shell):

```bash
docker run --rm --entrypoint /usr/bin/coolwsd code:local --version 2>&1 \
  | grep -oE 'Initializing coolwsd [0-9.]+' | awk '{print $3}'
```

---

## 4. Build

Build context is `docker/from-packages/`.

```bash
docker build -t code:local -f docker/from-packages/Dockerfile docker/from-packages/
```

Build arguments:

| Arg | Default | Purpose |
|---|---|---|
| `type` | `code` | `code` (CODE), `cool` (partner repo, needs secret), `key` (licence key) |
| `repo` | `repos` | `repos` (stable), `repos-staging`, `repos-snapshot` |
| `nobrand` | unset | Set to skip the branding package |
| `runtime_base` | ZenDiS base | Override to pin/mirror the distroless base |

The build has three self-checks that fail it loudly rather than shipping a
broken image — do not bypass them:

1. **Library closure** — every library the shipped binaries link must be
   present or provided by the base.
2. **`verify-caps` stage** — proves `cap_sys_chroot` and `cap_sys_admin`
   survive `COPY --from`. Requires BuildKit; the legacy builder drops the
   `security.capability` xattr and the build will fail here. Keep BuildKit on.
3. **Staged-capability check** — fails if the builder filesystem cannot carry
   the xattr at all.

---

## 5. Push to ECR

### 5.1 Create the repository

```bash
aws ecr create-repository \
  --repository-name collabora/code \
  --image-tag-mutability IMMUTABLE \
  --image-scanning-configuration scanOnPush=true \
  --region "$AWS_REGION"
```

`IMMUTABLE` matters here specifically because of §3 — it prevents a rebuild
silently replacing a tag with a different Collabora version.

### 5.2 Tag with the real version

```bash
AWS_REGION=eu-west-1
ACCOUNT_ID=123456789012
REGISTRY="${ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com"
REPO="${REGISTRY}/collabora/code"

VERSION=$(docker run --rm --entrypoint /usr/bin/coolwsd code:local --version 2>&1 \
  | grep -oE 'Initializing coolwsd [0-9.]+' | awk '{print $3}')
echo "Built Collabora Online ${VERSION}"

docker tag code:local "${REPO}:${VERSION}"
docker tag code:local "${REPO}:${VERSION}-$(git rev-parse --short HEAD)"
```

### 5.3 Authenticate and push

```bash
aws ecr get-login-password --region "$AWS_REGION" \
  | docker login --username AWS --password-stdin "$REGISTRY"
```

```bash
docker push "${REPO}:${VERSION}"
```

### 5.4 Multi-arch (only if you run mixed node pools)

Prefer **native builders per architecture** over QEMU emulation — the rootfs
assembler runs `ldd` across thousands of files and is painfully slow emulated.

```bash
docker buildx create --name collabora --driver docker-container --use
docker buildx build \
  --platform linux/amd64,linux/arm64 \
  -t "${REPO}:${VERSION}" \
  -f docker/from-packages/Dockerfile \
  --push docker/from-packages/
```

With separate native builders, push per-arch tags then join them:

```bash
docker manifest create "${REPO}:${VERSION}" \
  "${REPO}:${VERSION}-amd64" "${REPO}:${VERSION}-arm64"
docker manifest push "${REPO}:${VERSION}"
```

---

## 6. Linux capabilities — the constraint that picks your platform

Collabora sandboxes every document in a jail. Two binaries carry file
capabilities: `coolforkit-caps` (`cap_sys_chroot`) and `coolmount`
(`cap_sys_admin`). **File capabilities only grant what is already in the
container's bounding set** — if the platform does not grant `SYS_ADMIN`, the
capability on the binary is inert.

### What happens without `SYS_ADMIN` (**Verified**)

The container starts, is healthy, serves documents, and converts files
correctly. In the logs:

```
ERR  enterMountingNS, CLONE_NEWUSER unshare failed (EPERM: Operation not permitted)
ERR  Bind-Mounting fails and will be disabled for this run.
INF  Using Bind Mounting: false
INF  Using Mount Namespaces: false
INF  Mounting is disabled, will link/copy /opt/cool/systemplate -> ...
```

Collabora falls back from bind-mounting the jail to **copying the whole jail
tree per document**. Measured on this build, small documents, warm prespawned
children:

| Mode | Avg conversion |
|---|---|
| Bind-mount jail (`SYS_ADMIN` granted) | **0.08 s** |
| Copy jail (no `SYS_ADMIN`) | **0.16 s** |

Roughly 2× on this workload. Treat as indicative, not a capacity model — the
gap widens with cold jails and larger documents, and copy-mode also drives more
disk I/O per document open. Benchmark with your own documents before sizing.

### Platform support

| Platform | `SYS_ADMIN`? | Notes |
|---|---|---|
| **ECS on EC2** | Yes | `linuxParameters.capabilities.add: ["SYS_ADMIN"]`. Recommended. |
| **EKS** | Yes | `securityContext.capabilities.add: ["SYS_ADMIN"]`. Recommended. |
| **ECS on Fargate** | **No** | Fargate permits adding **only `SYS_PTRACE`**; `SYS_ADMIN` is blocked to prevent privilege escalation. Works in copy-jail mode with the penalty above. |

If you want Fargate's operational simplicity and your document volume is
modest, Fargate is viable — just size for copy-mode. For throughput, use ECS/EC2
or EKS. **Confirm** current Fargate behaviour against AWS docs before
committing; this is a platform restriction AWS controls.

Also ship the seccomp profile at `docker/cool-seccomp-profile.json` rather than
running unconfined.

---

## 7. Load balancer configuration

Collabora is a **stateful WebSocket application**. Three settings are not
optional:

### 7.1 Raise the ALB idle timeout

Default is **60 seconds**, which will tear down editing sessions mid-document.
Raise it to 3600.

```bash
aws elbv2 modify-load-balancer-attributes \
  --load-balancer-arn "$ALB_ARN" \
  --attributes Key=idle_timeout.timeout_seconds,Value=3600
```

### 7.2 Enable session affinity

**Every open document is owned by exactly one `coolwsd` process.** A client
routed to a different task mid-session will not find its document. With more
than one task you must enable target group stickiness:

```bash
aws elbv2 modify-target-group-attributes \
  --target-group-arn "$TG_ARN" \
  --attributes Key=stickiness.enabled,Value=true \
               Key=stickiness.type,Value=lb_cookie \
               Key=stickiness.lb_cookie.duration_seconds,Value=3600
```

Stickiness is a correctness requirement here, not an optimisation.

### 7.3 Terminate TLS at the ALB

Let the ALB hold the certificate and tell coolwsd it is behind a terminating
proxy:

```
--o:ssl.enable=false --o:ssl.termination=true
```

Do **not** ship `ssl.enable=false` with `ssl.termination=false` outside
localhost — that is the local-dev setting in `docker-compose.yml` and serves
plain HTTP with no TLS anywhere.

### 7.4 Health check

The image has a built-in `HEALTHCHECK` (`coolwsd --probe --use-env-vars`) that
works without a shell. For the ALB target group, use:

- Path: `/hosting/discovery` (**Verified** returns 200)
- Healthy threshold 2, interval 30s
- Grace period **at least 120s** — startup pre-caches thousands of UI assets

---

## 8. Configuration and secrets

Configuration is environment-driven (`--use-env-vars`).

| Variable | Purpose |
|---|---|
| `username` / `password` | Admin console credentials |
| `aliasgroup1`…`N` | WOPI hosts permitted to embed this server |
| `server_name` | Public hostname clients reach (set this behind a proxy) |
| `extra_params` | Any `--o:` config override |
| `DONT_GEN_SSL_CERT` | Skip self-signed cert generation (set when ALB terminates TLS) |

**Inject `password` from Secrets Manager or SSM Parameter Store** via the task
definition's `secrets` block. Never bake it into the image or the task
definition environment.

### `aliasgroup` gotcha (**Verified** — this crash-looped us)

`aliasgroup1` is parsed as a **URI**. A regex is allowed in the host part but
the **port must be a literal number**. This value:

```
http://cloud.example.com:.*
```

kills the process at startup with `Bad URI syntax: bad or invalid port number`
and the container crash-loops. Escape dots and give a real port:

```
https://cloud\.example\.com:443
```

`aliasgroup` is a security control — only listed hosts can load documents. Do
not widen it to match everything.

---

## 9. Operating a distroless image

There is **no shell and no package manager** in the runtime image. `docker exec
-it … sh` and `kubectl exec -it … -- bash` will not work. This is deliberate
hardening; plan around it:

- **Logs**: coolwsd logs to stdout. Ship via `awslogs`/CloudWatch or your
  collector. Raise verbosity with `--o:logging.level=information`.
- **Run a binary directly**: `--entrypoint /usr/bin/coolwsd` (or
  `kubectl debug` with an ephemeral container that has a shell).
- **Admin console**: `/browser/dist/admin/admin.html` — live sessions, per-document
  memory and CPU. Put it behind an ALB rule restricted to internal CIDRs; it is
  a privileged surface protected only by basic auth.

---

## 10. Capacity notes

- Collabora is **CPU- and memory-bound per open document**, not request-bound.
  Size on concurrent editors, not RPS.
- `--o:num_prespawn_children=N` trades idle memory for faster first open.
- Scale **out** (more tasks) rather than up; with stickiness, existing sessions
  stay pinned, so scale-in will disconnect editors. Drain deliberately — set a
  generous deregistration delay.
- Copy-jail mode (§6) raises per-document disk I/O; give tasks adequate
  ephemeral storage.

---

## 11. Upgrade and rollback

1. Rebuild → resolve the real version (§3) → push a new immutable tag.
2. Update the task definition / Deployment image to the new tag.
3. Roll out gradually; watch the admin console and error rates.
4. **Rollback = redeploy the previous immutable tag.** Do not rebuild an old
   version — §3 means you will not get the same bits.

Because upstream ships point releases roughly weekly, agree a rebuild cadence
(e.g. monthly, plus out-of-band on a security advisory) rather than pinning
indefinitely — CODE gets no long-term security backports for old point releases.

---

## 12. CI sketch (GitHub Actions)

```yaml
name: build-and-push-collabora
on:
  workflow_dispatch:
  schedule:
    - cron: "0 3 1 * *"   # monthly rebuild; upstream ships ~weekly

jobs:
  build:
    runs-on: ubuntu-latest
    permissions:
      id-token: write     # OIDC -> AWS, no long-lived keys
      contents: read
    steps:
      - uses: actions/checkout@v4

      - uses: docker/setup-buildx-action@v3   # BuildKit required (see §4)

      - uses: aws-actions/configure-aws-credentials@v4
        with:
          role-to-assume: arn:aws:iam::123456789012:role/gha-ecr-push
          aws-region: eu-west-1

      - uses: aws-actions/amazon-ecr-login@v2
        id: ecr

      - name: Build
        run: |
          docker build -t code:ci \
            -f docker/from-packages/Dockerfile docker/from-packages/

      - name: Resolve version and push
        env:
          REGISTRY: ${{ steps.ecr.outputs.registry }}
        run: |
          VERSION=$(docker run --rm --entrypoint /usr/bin/coolwsd code:ci --version 2>&1 \
            | grep -oE 'Initializing coolwsd [0-9.]+' | awk '{print $3}')
          test -n "$VERSION" || { echo "could not resolve version"; exit 1; }
          echo "Collabora Online $VERSION"
          docker tag code:ci "$REGISTRY/collabora/code:$VERSION"
          docker push "$REGISTRY/collabora/code:$VERSION"
```

---

## 13. Pre-production checklist

- [ ] Image architecture matches node architecture
- [ ] Tagged with the resolved Collabora version, ECR tags immutable
- [ ] `SYS_ADMIN` granted, or copy-jail performance accepted and load-tested
- [ ] Seccomp profile applied (not unconfined)
- [ ] ALB idle timeout raised to 3600
- [ ] Target group stickiness **enabled**
- [ ] TLS terminated at ALB; `ssl.enable=false` **and** `ssl.termination=true`
- [ ] Admin password from Secrets Manager, not in the task definition
- [ ] Admin console restricted to internal CIDRs
- [ ] `aliasgroup` lists only real WOPI hosts, ports are literal numbers
- [ ] Health check on `/hosting/discovery`, grace period ≥ 120s
- [ ] Logs shipping to CloudWatch
- [ ] Rebuild cadence agreed and owned

---

## References

- [ECS Fargate security considerations](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/fargate-security-considerations.html) — capability restrictions
- [ECS task definition differences for Fargate](https://docs.aws.amazon.com/AmazonECS/latest/developerguide/fargate-tasks-services.html)
- [ECS LinuxParameters API reference](https://docs.aws.amazon.com/AmazonECS/latest/APIReference/API_LinuxParameters.html)
- [Collabora Online configuration](https://sdk.collaboraonline.com/docs/installation/Configuration.html)
- Upstream source: `CollaboraOnline/online.mirror`, branch `distro/collabora/co-26.04`
