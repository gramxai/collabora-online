# GramX Co-Edit integration (OCIS + GraphQL API)

Build custom Collabora images **from this repo** (`gramx/`), then run them with the GramX Co-Edit stack in **`gramx-graphql-api`** (`docker-compose.coedit.yml` + OCIS).

> **Standalone POC (no OCIS):** clone only this repo — see [DEVELOPER.md](./DEVELOPER.md).

---

## Architecture (what runs where)

```text
Browser ──HTTPS──► ALB
                     │
         ┌───────────┼───────────────┐
         ▼           ▼               ▼
   GramX app    GramX API      Collabora :9980  ← custom ECR image
   (existing)   (existing)            ▲
         │                            │ WOPI (private — never public)
         ▼                            │
       OCIS :9200 ◄──────── ocis-collaboration :9300
         │
         ▼
   EBS volume (document storage)
```

| Component | Image source | Role |
|---|---|---|
| **Custom Collabora** | this repo → ECR `gramx/collabora:<tag>` | Branded editor, track-changes UI, optional in-editor AI |
| **OCIS** | `owncloud/ocis:<pinned>` | Storage, auth, WebDAV |
| **ocis-collaboration** | same OCIS image | **WOPI host** — bridges Collabora ↔ OCIS files |
| **Go WOPI (`wopi-go`)** | this repo → ECR `gramx/wopi-go:<tag>` | **Not used in Co-Edit** — standalone POC only |

> **Important:** With OCIS, you do **not** deploy the standalone `wopi-go` service. OCIS `ocis-collaboration` is the WOPI host. Build and push `gramx/wopi-go` only if you also run the standalone demo stack (`gramx/docker-compose.deploy.yml` in this repo).

---

## Phase 1 — Build images locally (verify before AWS)

### Prerequisites

- Docker Desktop with `buildx`
- **This repo** cloned (`dev` branch, `gramx/` folder)
- **`gramx-graphql-api`** cloned alongside for Co-Edit compose

### Step 1.1 — Build custom Collabora image

```bash
cd gramx

docker build -t gramx-collabora:dev .
# First run pulls collabora/code:26.04.2.1.1 — may take several minutes
```

Verify branding is baked in:

```bash
docker run --rm gramx-collabora:dev \
  find /usr/share/coolwsd/browser -name branding.js 2>/dev/null | head -3
```

### Step 1.2 — (Optional) Build Go WOPI image

Only needed for the standalone POC, not Co-Edit:

```bash
cd gramx
docker build -f wopi-demo-go/Dockerfile -t gramx-collabora-wopi-go:dev .
```

### Step 1.3 — Run Co-Edit stack locally with custom Collabora

```bash
# Clone gramx-graphql-api next to this repo (or anywhere)
cd /path/to/gramx-graphql-api

# Builds Collabora from ../collabora-online/gramx when repos are siblings
docker compose -f docker-compose.coedit.yml up -d --build
```

| Service | URL |
|---|---|
| OCIS | https://localhost:9200 |
| Collabora (via Caddy) | https://localhost:9981 |
| WOPI (private) | `http://ocis-collaboration:9300` — not browser-facing |

**First-time local setup:**

1. Open https://localhost:9200 — accept self-signed cert, log in as `admin` / `devadminpassword`
2. Create a personal **Space** if none exists
3. Open https://localhost:9981 once — trust Caddy cert
4. Configure GramX API `.env`:

```bash
ENABLE_COEDIT=true
OCIS_URL=https://localhost:9200
OCIS_INSECURE=true
OCIS_ADMIN_USER_ID=admin
OCIS_ADMIN_PASSWORD=devadminpassword
COLLABORA_APP_NAME=CollaboraOnline
COLLABORA_URL=https://localhost:9981
COLLABORA_INSECURE=true
```

5. Run migrations: `npm run db:migration:up`
6. Start API and open `/co-edit` in the app

**Smoke test:**

```bash
curl -k -fsS -o /dev/null -w "ocis:%{http_code}\n" https://localhost:9200/
curl -k -fsS -o /dev/null -w "collabora:%{http_code}\n" https://localhost:9981/hosting/discovery
# Both should return 200
```

---

## Phase 2 — Push images to AWS ECR

### Prerequisites

- AWS CLI v2 configured (`aws sts get-caller-identity` works)
- IAM permission to create ECR repos and push images
- Decide region (example: `ap-south-1`)

### Step 2.1 — One-command build + push (recommended)

```bash
cd gramx

export AWS_REGION=ap-south-1
export AWS_ACCOUNT_ID=$(aws sts get-caller-identity --query Account --output text)
export RELEASE_TAG=$(date -u +%Y%m%d)-1   # e.g. 20260801-1

chmod +x scripts/build-and-push-images.sh
./scripts/build-and-push-images.sh
```

This creates (if missing) and pushes:

| ECR repository | Tag |
|---|---|
| `gramx/collabora` | `$RELEASE_TAG` and `latest` |
| `gramx/wopi-go` | `$RELEASE_TAG` and `latest` |

Note the printed image URIs, e.g.:

```text
123456789012.dkr.ecr.ap-south-1.amazonawsaws.com/gramx/collabora:20260801-1
```

> For Co-Edit production you only need **`gramx/collabora`**. Push `wopi-go` only if you also run the standalone POC.

### Step 2.2 — Manual push (if script fails)

```bash
AWS_REGION=ap-south-1
ECR=${AWS_ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com
RELEASE_TAG=20260801-1

aws ecr get-login-password --region $AWS_REGION | \
  docker login --username AWS --password-stdin $ECR

cd gramx

docker buildx build --platform linux/amd64 \
  -t $ECR/gramx/collabora:$RELEASE_TAG \
  -t $ECR/gramx/collabora:latest \
  -f Dockerfile --push .
```

---

## Phase 3 — AWS infrastructure

See also `coedit/DEVOPS-DEPLOYMENT-REQUEST.md` and `coedit/FEATURES-AND-PROD-INFRA.md`.

### Step 3.1 — EC2 instance

| Resource | Recommended (pilot) |
|---|---|
| Instance | **m6i.xlarge** (4 vCPU / 16 GB) |
| OS | Amazon Linux 2023 or Ubuntu 22.04 |
| Software | Docker + Docker Compose v2 |
| Disk | **≥ 100 GB gp3** EBS for OCIS data |
| Snapshots | Nightly EBS backup |

### Step 3.2 — DNS + TLS (ACM)

| Hostname | ALB target |
|---|---|
| `ocis.<your-domain>` | EC2 port **9200** |
| `collabora.<your-domain>` | EC2 port **9980** |

Also needed for CSP / API config:

| Hostname | Purpose |
|---|---|
| `app.<your-domain>` | Frontend iframe parent |
| `api.<your-domain>` | GraphQL API |

### Step 3.3 — Application Load Balancer

| Setting | Value |
|---|---|
| Idle timeout | **≥ 3600 seconds** (WebSockets) |
| Sticky sessions | Recommended if scaling Collabora |
| Health check — OCIS | `GET /` → 200 |
| Health check — Collabora | `GET /hosting/discovery` → 200 |
| Target protocol | HTTP (TLS terminates at ALB) |

**Do not** expose port **9300** (WOPI) on the internet.

### Step 3.4 — Security groups

| Rule | Port | Source |
|---|---|---|
| ALB → EC2 OCIS | 9200 | ALB security group only |
| ALB → EC2 Collabora | 9980 | ALB security group only |
| SSH (optional) | 22 | Your IP only |
| WOPI | 9300 | **Never public** — Docker network only |

---

## Phase 4 — Deploy Co-Edit on AWS EC2

### Step 4.1 — Prepare the server

```bash
# On EC2 (as ec2-user or ubuntu)
sudo yum install -y docker git   # Amazon Linux
# or: sudo apt install -y docker.io docker-compose-plugin git

sudo systemctl enable --now docker
sudo usermod -aG docker $USER
# Log out and back in for group to apply

git clone <your-gramx-graphql-api-repo> /opt/gramx-graphql-api
cd /opt/gramx-graphql-api
```

### Step 4.2 — Authenticate to ECR on the server

```bash
AWS_REGION=ap-south-1
AWS_ACCOUNT_ID=123456789012

aws ecr get-login-password --region $AWS_REGION | \
  docker login --username AWS --password-stdin \
  ${AWS_ACCOUNT_ID}.dkr.ecr.${AWS_REGION}.amazonaws.com
```

> EC2 instance role needs `ecr:GetAuthorizationToken` and `ecr:BatchGetImage` / `ecr:GetDownloadUrlForLayer`.

### Step 4.3 — Configure production env

```bash
cd /opt/gramx-graphql-api
cp coedit/env.coedit.prod.example .env.coedit.prod
chmod +x coedit/collabora-init.prod.sh
```

Edit `.env.coedit.prod`:

```bash
# --- Public URLs (real domains) ---
APP_PUBLIC_URL=https://app.yourdomain.com
API_PUBLIC_URL=https://api.yourdomain.com
OCIS_PUBLIC_URL=https://ocis.yourdomain.com
COLLABORA_PUBLIC_URL=https://collabora.yourdomain.com
COLLABORA_PUBLIC_HOST=collabora.yourdomain.com

COLLABORA_ALIASGROUP1=https://ocis.yourdomain.com,https://collabora.yourdomain.com,https://app.yourdomain.com

# --- Credentials ---
OCIS_ADMIN_USER_ID=admin
OCIS_ADMIN_PASSWORD=<strong-secret>
OCIS_INSECURE=false

# --- Custom GramX Collabora image from ECR ---
COLLABORA_IMAGE=123456789012.dkr.ecr.ap-south-1.amazonawsaws.com/gramx/collabora:20260801-1
OCIS_IMAGE=owncloud/ocis:5.0.7          # pin — confirm latest stable with eng

# --- Resources ---
OCIS_MEM_LIMIT=2g
OCIS_CPUS=1.0
OCIS_COLLAB_MEM_LIMIT=512m
OCIS_COLLAB_CPUS=0.5
COLLABORA_MEM_LIMIT=8g
COLLABORA_CPUS=4.0

OCIS_HOST_PORT=9200
COLLABORA_HOST_PORT=9980

COLLABORATION_APP_INSECURE=true
COLLABORATION_APP_PROOF_DISABLE=false
COLLABORATION_CS3API_DATAGATEWAY_INSECURE=true
```

Update CSP origins in `coedit/ocis-csp.prod.yaml` — replace `example.com` with your real domains.

Before first prod deploy, set `brandProductURL` in `gramx/branding/branding.js` to your app/docs URL and rebuild + push the Collabora image.

### Step 4.4 — Pull and start

```bash
cd /opt/gramx-graphql-api

docker compose -f docker-compose.coedit.prod.yml --env-file .env.coedit.prod pull
docker compose -f docker-compose.coedit.prod.yml --env-file .env.coedit.prod up -d

docker compose -f docker-compose.coedit.prod.yml --env-file .env.coedit.prod ps
docker stats --no-stream
```

### Step 4.5 — Smoke tests

```bash
curl -fsS -o /dev/null -w "ocis:%{http_code}\n" https://ocis.yourdomain.com/
curl -fsS -o /dev/null -w "collabora:%{http_code}\n" https://collabora.yourdomain.com/hosting/discovery
```

Both should return `200`.

**First-time OCIS:**

1. Open `https://ocis.yourdomain.com`
2. Log in with admin credentials
3. Create a **Space** (required for document uploads)

### Step 4.6 — Configure GramX API (separate deployment)

On your API host / secrets manager:

```bash
ENABLE_COEDIT=true
OCIS_URL=https://ocis.yourdomain.com
OCIS_INSECURE=false
OCIS_ADMIN_USER_ID=admin
OCIS_ADMIN_PASSWORD=<same as OCIS admin>
COLLABORA_APP_NAME=CollaboraOnline
COLLABORA_URL=https://collabora.yourdomain.com
COLLABORA_INSECURE=false
```

Optional in-editor AI:

```bash
COLLABORA_AI_ENABLED=true
COLLABORA_AI_API_URL=https://api.openai.com
COLLABORA_AI_API_KEY=<secret>
COLLABORA_AI_MODEL=gpt-4o-mini
```

Run DB migrations and restart API:

```bash
npm run db:migration:up
```

Frontend (optional KB viewer):

```bash
VITE_ENABLE_COLLABORA_VIEWER=true
```

---

## Phase 5 — Release workflow (ongoing)

When branding or Collabora config changes:

```bash
# 1. Edit gramx/branding/* or Dockerfile in this repo
# 2. Bump tag and push
cd gramx
export RELEASE_TAG=$(date -u +%Y%m%d)-2
./scripts/build-and-push-images.sh

# 3. On EC2 — update .env.coedit.prod COLLABORA_IMAGE to new tag
cd /opt/gramx-graphql-api
docker compose -f docker-compose.coedit.prod.yml --env-file .env.coedit.prod pull collabora
docker compose -f docker-compose.coedit.prod.yml --env-file .env.coedit.prod up -d collabora

# 4. Verify
curl -fsS -o /dev/null -w "%{http_code}\n" https://collabora.yourdomain.com/hosting/discovery
```

**Roll back:** set `COLLABORA_IMAGE` to the previous tag and re-run `pull` + `up -d collabora`.

---

## Troubleshooting

| Symptom | Check |
|---|---|
| Editor blank / iframe blocked | `COLLABORA_ALIASGROUP1`, `coedit/ocis-csp.prod.yaml`, `collabora-init.prod.sh` frame-ancestors |
| Track changes empty | Collabora must have `per_document.redlining_as_comments=true` (in prod compose `extra_params`) |
| Cannot save document | WOPI reachability: Collabora → `http://ocis-collaboration:9300` on Docker network |
| `401` / auth errors from API | `OCIS_ADMIN_PASSWORD` must match between OCIS and API `.env` |
| ECR pull denied | EC2 instance role ECR permissions; re-run `aws ecr get-login-password` |
| WebSocket drops after 60s | ALB idle timeout — set to **3600s** |

**Logs:**

```bash
docker compose -f docker-compose.coedit.prod.yml --env-file .env.coedit.prod logs -f collabora
docker compose -f docker-compose.coedit.prod.yml --env-file .env.coedit.prod logs -f ocis
docker compose -f docker-compose.coedit.prod.yml --env-file .env.coedit.prod logs -f ocis-collaboration
```

---

## Quick reference — file map

| File (this repo) | Purpose |
|---|---|
| `Dockerfile` | Custom Collabora image build |
| `scripts/build-and-push-images.sh` | Build + push to ECR |
| `.env.example` | Standalone POC deploy env |
| [DEVELOPER.md](./DEVELOPER.md) | Clone and run standalone stack |
| [DEVOPS-HANDOFF.md](./DEVOPS-HANDOFF.md) | DevOps ECR + AWS checklist |

| File (`gramx-graphql-api`) | Purpose |
|---|---|
| `docker-compose.coedit.yml` | Local dev (Caddy + custom Collabora build) |
| `docker-compose.coedit.prod.yml` | AWS prod (ALB TLS, ECR image) |
| `coedit/env.coedit.prod.example` | Prod env template |
| `coedit/collabora-init.prod.sh` | Prod CSP / AI bootstrap |
| `coedit/ocis-csp.prod.yaml` | OCIS Content-Security-Policy |
| `coedit/DEVOPS-DEPLOYMENT-REQUEST.md` | Infra checklist for DevOps |
