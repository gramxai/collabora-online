# DevOps handoff — GramX custom Collabora images (build, ECR, AWS deploy)

**Audience:** DevOps / platform  
**From:** Engineering (GramX Co-Edit)  
**Primary repo (this one):** [gramxai/collabora-online](https://github.com/gramxai/collabora-online) — branch **`dev`**, folder **`gramx/`**

| Repo | Role |
|---|---|
| **collabora-online** (`gramx/`) | Build + push `gramx/collabora` and `gramx/wopi-go` images |
| **gramx-graphql-api** | Co-Edit compose (OCIS + Collabora) — see [COEDIT-INTEGRATION.md](./COEDIT-INTEGRATION.md) |

---

## 1. What you are deploying

### Two Docker images (built from this repo — `gramx/`)

| ECR repository | Dockerfile | Port | Purpose |
|---|---|---|---|
| `gramx/collabora` | `gramx/Dockerfile` | **9980** | Custom Collabora CODE — GramX branding, track-changes UI, optional in-editor AI |
| `gramx/wopi-go` | `gramx/wopi-demo-go/Dockerfile` | **3200** | Go WOPI host + demo UI + AI proxy |

Base Collabora image is pinned to `collabora/code:26.04.2.1.1` (required for track-changes extract API).

### Which images to deploy?

| Deployment | Images needed | Compose file |
|---|---|---|
| **GramX Co-Edit (production)** — OCIS + Collabora + GraphQL API | **`gramx/collabora` only** | `gramx-graphql-api/docker-compose.coedit.prod.yml` |
| **Standalone POC** — Collabora + Go WOPI (no OCIS) | **`gramx/collabora` + `gramx/wopi-go`** | `gramx/docker-compose.deploy.yml` (this repo) |

> **For GramX product Co-Edit:** WOPI is **not** the Go `wopi-go` container. OCIS runs `ocis-collaboration`, which is the WOPI bridge between Collabora and document storage. Still build and push both images if Engineering may use the standalone POC in staging.

### Architecture (GramX Co-Edit — recommended)

```text
Browser ──HTTPS──► ALB
                     │
         ┌───────────┼───────────────┐
         ▼           ▼               ▼
   GramX app    GramX API      Collabora :9980   ← ECR gramx/collabora
   (existing)   (existing)            ▲
         │                            │ WOPI (private — port 9300, never public)
         ▼                            │
       OCIS :9200 ◄──────── ocis-collaboration :9300
         │
         ▼
   EBS volume (persistent document storage)
```

---

## 2. Prerequisites

### Build machine (CI runner or engineer laptop)

- Docker with `buildx`
- AWS CLI v2 (`aws sts get-caller-identity` works)
- IAM: `ecr:CreateRepository`, `ecr:GetAuthorizationToken`, `ecr:BatchCheckLayerAvailability`, `ecr:PutImage`, `ecr:InitiateLayerUpload`, `ecr:UploadLayerPart`, `ecr:CompleteLayerUpload`

### AWS host (EC2 — recommended for first deploy)

- **Instance:** `m6i.xlarge` (4 vCPU / 16 GB RAM) minimum for Co-Edit pilot
- **Disk:** ≥ 100 GB gp3 EBS for OCIS data
- **OS:** Amazon Linux 2023 or Ubuntu 22.04
- **Software:** Docker + Docker Compose v2, Git
- **EC2 instance role:** ECR pull permissions

### DNS + TLS

| Hostname (replace `example.com`) | ALB target port |
|---|---|
| `ocis.example.com` | 9200 |
| `collabora.example.com` | 9980 |
| `app.example.com` | (existing frontend — for CSP only) |
| `api.example.com` | (existing API — for CSP only) |

ACM certificates for the above. TLS terminates at **ALB**, not inside containers.

### ALB settings (Collabora)

| Setting | Value |
|---|---|
| Idle timeout | **≥ 3600 seconds** |
| Sticky sessions | Recommended if scaling Collabora |
| Health check — OCIS | `GET /` → 200 |
| Health check — Collabora | `GET /hosting/discovery` → 200 |

**Never expose port 9300 (WOPI) to the internet.**

---

## 3. Step-by-step — build images locally

```bash
git clone https://github.com/gramxai/collabora-online.git
cd collabora-online
git checkout dev
cd gramx
```

### Step 3.1 — Build Collabora image

```bash
docker build -t gramx-collabora:dev .
```

Verify branding is present:

```bash
docker run --rm gramx-collabora:dev \
  find /usr/share/coolwsd/browser -name branding.js 2>/dev/null | head -3
```

### Step 3.2 — Build Go WOPI image

```bash
docker build -f wopi-demo-go/Dockerfile -t gramx-collabora-wopi-go:dev .
```

Smoke test (optional):

```bash
docker run --rm -p 3200:3200 gramx-collabora-wopi-go:dev &
sleep 2 && curl -fsS http://localhost:3200/health && docker stop $(docker ps -q --filter ancestor=gramx-collabora-wopi-go:dev)
```

### Step 3.3 — One-command build (both images)

```bash
cd gramx

docker build -t gramx-collabora:dev .
docker build -f wopi-demo-go/Dockerfile -t gramx-collabora-wopi-go:dev .
```

---

## 4. Step-by-step — push images to AWS ECR

### Step 4.1 — Set variables

```bash
export AWS_REGION=ap-south-1          # change if needed
export AWS_ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
export RELEASE_TAG=$(date -u +%Y%m%d)-1   # e.g. 20260801-1 — use immutable tags
export ECR=${AWS_ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com
```

### Step 4.2 — Create ECR repositories (first time only)

```bash
aws ecr create-repository \
  --repository-name gramx/collabora \
  --image-scanning-configuration scanOnPush=true \
  --region "$AWS_REGION"

aws ecr create-repository \
  --repository-name gramx/wopi-go \
  --image-scanning-configuration scanOnPush=true \
  --region "$AWS_REGION"
```

(`RepositoryAlreadyExistsException` is OK — continue.)

### Step 4.3 — Login and push (automated script)

```bash
cd gramx
chmod +x scripts/build-and-push-images.sh
./scripts/build-and-push-images.sh
```

This builds **linux/amd64** and pushes:

```text
${ECR}/gramx/collabora:${RELEASE_TAG}
${ECR}/gramx/wopi-go:${RELEASE_TAG}
```

### Step 4.4 — Manual push (if script unavailable)

```bash
aws ecr get-login-password --region "$AWS_REGION" | \
  docker login --username AWS --password-stdin "$ECR"

cd gramx

docker buildx build --platform linux/amd64 \
  -t "$ECR/gramx/collabora:$RELEASE_TAG" \
  -f Dockerfile --push .

docker buildx build --platform linux/amd64 \
  -t "$ECR/gramx/wopi-go:$RELEASE_TAG" \
  -f wopi-demo-go/Dockerfile --push .
```

**Do not deploy `:latest` in production.** Pin `RELEASE_TAG` in env files.

Record the pushed URIs for the deploy step:

```text
123456789012.dkr.ecr.ap-south-1.amazonaws.com/gramx/collabora:20260801-1
123456789012.dkr.ecr.ap-south-1.amazonaws.com/gramx/wopi-go:20260801-1
```

---

## 5. Step-by-step — deploy GramX Co-Edit on AWS EC2 (recommended)

This is the **production path** for GramX: OCIS + custom Collabora. Uses **only** the `gramx/collabora` ECR image.

### Step 5.1 — Prepare EC2 host

```bash
sudo yum install -y docker git    # Amazon Linux
sudo systemctl enable --now docker
sudo usermod -aG docker ec2-user
# log out and back in

git clone <gramx-graphql-api-repo-url> /opt/gramx-graphql-api
cd /opt/gramx-graphql-api
```

### Step 5.2 — Authenticate to ECR on the server

```bash
aws ecr get-login-password --region ap-south-1 | \
  docker login --username AWS --password-stdin \
  ${AWS_ACCOUNT_ID}.dkr.ecr.ap-south-1.amazonaws.com
```

### Step 5.3 — Create production env file

```bash
cp coedit/env.coedit.prod.example .env.coedit.prod
chmod +x coedit/collabora-init.prod.sh
```

Edit `.env.coedit.prod`:

```bash
# --- Public HTTPS URLs ---
APP_PUBLIC_URL=https://app.example.com
API_PUBLIC_URL=https://api.example.com
OCIS_PUBLIC_URL=https://ocis.example.com
COLLABORA_PUBLIC_URL=https://collabora.example.com
COLLABORA_PUBLIC_HOST=collabora.example.com

COLLABORA_ALIASGROUP1=https://ocis.example.com,https://collabora.example.com,https://app.example.com

# --- Admin (store in Secrets Manager in real prod) ---
OCIS_ADMIN_USER_ID=admin
OCIS_ADMIN_PASSWORD=<strong-secret>
OCIS_INSECURE=false

# --- Pinned images ---
COLLABORA_IMAGE=123456789012.dkr.ecr.ap-south-1.amazonaws.com/gramx/collabora:20260801-1
OCIS_IMAGE=owncloud/ocis:5.0.7

# --- Host ports (ALB target groups) ---
OCIS_HOST_PORT=9200
COLLABORA_HOST_PORT=9980

# --- Resources ---
OCIS_MEM_LIMIT=2g
OCIS_CPUS=1.0
OCIS_COLLAB_MEM_LIMIT=512m
OCIS_COLLAB_CPUS=0.5
COLLABORA_MEM_LIMIT=8g
COLLABORA_CPUS=4.0

COLLABORATION_APP_INSECURE=true
COLLABORATION_APP_PROOF_DISABLE=false
COLLABORATION_CS3API_DATAGATEWAY_INSECURE=true
COLLABORA_APP_NAME=CollaboraOnline
```

Edit `coedit/ocis-csp.prod.yaml` — replace `example.com` with real domains.

### Step 5.4 — Pull and start

```bash
cd /opt/gramx-graphql-api

docker compose -f docker-compose.coedit.prod.yml --env-file .env.coedit.prod pull
docker compose -f docker-compose.coedit.prod.yml --env-file .env.coedit.prod up -d

docker compose -f docker-compose.coedit.prod.yml --env-file .env.coedit.prod ps
docker stats --no-stream
```

### Step 5.5 — Smoke tests

```bash
curl -fsS -o /dev/null -w "ocis:%{http_code}\n" https://ocis.example.com/
curl -fsS -o /dev/null -w "collabora:%{http_code}\n" https://collabora.example.com/hosting/discovery
```

Both must return **200**.

### Step 5.6 — First-time OCIS bootstrap

1. Open `https://ocis.example.com`
2. Log in with admin credentials from `.env.coedit.prod`
3. Create a **Space** if none exists (required for uploads)

### Step 5.7 — Security groups

| Rule | Port | Source |
|---|---|---|
| ALB → EC2 OCIS | 9200 | ALB security group only |
| ALB → EC2 Collabora | 9980 | ALB security group only |
| WOPI | 9300 | **Docker network only — never public** |
| SSH (optional) | 22 | Bastion / your IP |

---

## 6. Step-by-step — deploy standalone POC (optional)

Use only if Engineering needs the **Collabora + Go WOPI** demo without OCIS.

On EC2:

```bash
git clone https://github.com/gramxai/collabora-online.git /opt/collabora-online
cd /opt/collabora-online/gramx

cp .env.example .env.deploy
# edit: AWS_ACCOUNT_ID, RELEASE_TAG, DOCS_PUBLIC_URL, OFFICE_PUBLIC_URL

aws ecr get-login-password --region ap-south-1 | docker login ...

docker compose -f docker-compose.deploy.yml --env-file .env.deploy pull
docker compose -f docker-compose.deploy.yml --env-file .env.deploy up -d
```

ALB routing:

| Hostname | Target port |
|---|---|
| `office.example.com` | 9980 (Collabora) |
| `docs.example.com` | 3200 (Go WOPI) |

Mount **EFS** on the WOPI container at `/docs` for persistent documents in ECS/multi-AZ setups.

---

## 7. ECS deployment (alternative to EC2 Compose)

If using **ECS** instead of Docker Compose on EC2:

| Requirement | Detail |
|---|---|
| Launch type | **ECS on EC2** — not Fargate |
| Reason | Collabora requires Linux capability **`MKNOD`** (Fargate does not support it) |
| Desired count | **1** per Collabora service (stateful sessions) |
| Task CPU / memory | 4096 CPU / 8192 MB for Collabora |
| Image | `${ECR}/gramx/collabora:${RELEASE_TAG}` |
| Port mapping | 9980 |
| ALB | Target group + health check `/hosting/discovery` |
| WOPI in Co-Edit | Runs inside OCIS task as `ocis-collaboration` — separate Collabora task only |

Flow: **ECR push → ECS task definition (image URI) → ECS service → ALB**.

For Co-Edit with OCIS on ECS, run **three containers** in one task (or separate tasks on same VPC):

1. `ocis` (port 9200)
2. `ocis-collaboration` (port 9300, private)
3. `collabora` (port 9980, ECR custom image)

See ECS/EFS section above and [COEDIT-INTEGRATION.md](./COEDIT-INTEGRATION.md) for GramX Co-Edit wiring.

---

## 8. Secrets — what DevOps owns vs Engineering

### DevOps / platform (Co-Edit host)

| Secret | Where |
|---|---|
| `OCIS_ADMIN_PASSWORD` | Secrets Manager → `.env.coedit.prod` |
| `COLLABORA_ADMIN_PASSWORD` | Optional |
| `COLLABORA_AI_API_KEY` | Optional — in-editor AI |
| ECR pull credentials | EC2 instance role |

### Engineering (GramX API — separate deployment)

Share `OCIS_ADMIN_PASSWORD` securely with API team. They set:

```bash
ENABLE_COEDIT=true
OCIS_URL=https://ocis.example.com
OCIS_INSECURE=false
OCIS_ADMIN_USER_ID=admin
OCIS_ADMIN_PASSWORD=<same as OCIS>
COLLABORA_APP_NAME=CollaboraOnline
COLLABORA_URL=https://collabora.example.com
COLLABORA_INSECURE=false
```

API also runs: `npm run db:migration:up`

---

## 9. Release and rollback

### New release

```bash
# 1. Engineering merges branding changes to gramx/ (dev branch)
# 2. Build + push new tag
export RELEASE_TAG=20260801-2
cd gramx && ./scripts/build-and-push-images.sh

# 3. On EC2 — update COLLABORA_IMAGE in .env.coedit.prod
docker compose -f docker-compose.coedit.prod.yml --env-file .env.coedit.prod pull collabora
docker compose -f docker-compose.coedit.prod.yml --env-file .env.coedit.prod up -d collabora

# 4. Verify
curl -fsS -o /dev/null -w "%{http_code}\n" https://collabora.example.com/hosting/discovery
```

### Rollback

Set `COLLABORA_IMAGE` to the previous tag and re-run `pull` + `up -d collabora`.

---

## 10. Monitoring

| Check | Alert threshold |
|---|---|
| Collabora container memory | > 80% of `COLLABORA_MEM_LIMIT` |
| OCIS EBS volume | > 80% used |
| ALB 5xx on Collabora target | Any sustained spike |
| Health check failures | `/hosting/discovery` |

Logs:

```bash
docker compose -f docker-compose.coedit.prod.yml --env-file .env.coedit.prod logs -f collabora
docker compose -f docker-compose.coedit.prod.yml --env-file .env.coedit.prod logs -f ocis
docker compose -f docker-compose.coedit.prod.yml --env-file .env.coedit.prod logs -f ocis-collaboration
```

---

## 11. Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Blank editor iframe | CSP / frame-ancestors | Check `collabora-init.prod.sh`, `COLLABORA_ALIASGROUP1`, `ocis-csp.prod.yaml` |
| Track changes empty | Missing coolwsd flag | Confirm `per_document.redlining_as_comments=true` in prod compose |
| Document won't save | WOPI unreachable | Collabora must reach `http://ocis-collaboration:9300` on Docker network |
| ECR pull denied | IAM | EC2 role needs ECR read; re-run `aws ecr get-login-password` |
| WebSocket drops | ALB timeout | Set idle timeout ≥ 3600s |
| Collabora won't start on Fargate | MKNOD | Use ECS on EC2 |

---

## 12. DevOps checklist (printable)

- [ ] Clone `collabora-online` (branch `dev`) and `gramx-graphql-api`
- [ ] Build both images locally and verify health
- [ ] Create ECR repos `gramx/collabora` and `gramx/wopi-go`
- [ ] Push immutable tag with `scripts/build-and-push-images.sh`
- [ ] Provision EC2 (m6i.xlarge, 100 GB EBS), Docker installed
- [ ] Create ACM certs + DNS for `ocis.*` and `collabora.*`
- [ ] Configure ALB (idle timeout ≥ 3600s, health checks)
- [ ] Lock security groups — ports 9200/9980 from ALB only; **never** 9300 public
- [ ] Copy `.env.coedit.prod`, set `COLLABORA_IMAGE` to ECR URI
- [ ] Update `coedit/ocis-csp.prod.yaml` with real domains
- [ ] Run `docker compose ... up -d` on EC2
- [ ] Smoke test both URLs return 200
- [ ] Bootstrap OCIS Space (first login)
- [ ] Deliver `OCIS_ADMIN_PASSWORD` to Engineering for API config
- [ ] Confirm Engineering enabled `ENABLE_COEDIT=true` on API

---

## 13. Related docs

| File (this repo) | Purpose |
|---|---|
| [DEVELOPER.md](./DEVELOPER.md) | Clone, build, run locally |
| [COEDIT-INTEGRATION.md](./COEDIT-INTEGRATION.md) | OCIS + GramX API integration |
| `../docker-compose.deploy.yml` | Standalone POC deploy (Collabora + wopi-go) |
| `../scripts/build-and-push-images.sh` | ECR build + push script |
| `../.env.example` | Standalone cloud env template |

| File (`gramx-graphql-api` repo) | Purpose |
|---|---|
| `coedit/DEVOPS-DEPLOYMENT-REQUEST.md` | Infra request + ALB/SG detail |
| `coedit/FEATURES-AND-PROD-INFRA.md` | Sizing and cost estimates |
| `docker-compose.coedit.prod.yml` | Production compose (OCIS + Collabora) |

---

## 14. Information needed from Engineering before go-live

Please confirm with Engineering:

1. Final hostnames: `app`, `api`, `ocis`, `collabora`
2. Pinned `OCIS_IMAGE` tag
3. `RELEASE_TAG` for `gramx/collabora`
4. Whether in-editor Collabora AI should be enabled
5. Whether standalone `wopi-go` POC is needed in any environment
