# Developer guide — clone and run

**This repo is the source of truth** for GramX custom Collabora + Go WOPI. Clone this repository only — no other repo is required for the standalone stack.

## Quick start (standalone POC)

```bash
git clone https://github.com/gramxai/collabora-online.git
cd collabora-online
git checkout dev
cd gramx

docker compose up -d --build
```

| Service | URL |
|---|---|
| WOPI host UI | http://localhost:4210 |
| Collabora | http://localhost:19980 |

Drop `.docx` files into `gramx/test-docs/` — they appear in the picker immediately.

### Optional AI (OpenAI-compatible)

```bash
export AI_API_URL=https://api.openai.com/v1
export AI_API_KEY=sk-...
export AI_MODEL=gpt-4o-mini
docker compose up -d --build
```

## Build both images locally

```bash
cd gramx

# 1. Custom Collabora (branding + track changes)
docker build -t gramx-collabora:dev .

# 2. Go WOPI host
docker build -f wopi-demo-go/Dockerfile -t gramx-collabora-wopi-go:dev .
```

Verify Collabora branding:

```bash
docker run --rm gramx-collabora:dev \
  find /usr/share/coolwsd/browser -name branding.js 2>/dev/null | head -3
```

## Push to AWS ECR

```bash
cd gramx
export AWS_REGION=ap-south-1
export RELEASE_TAG=$(date -u +%Y%m%d)-1
chmod +x scripts/build-and-push-images.sh
./scripts/build-and-push-images.sh
```

Pushes `gramx/collabora:<tag>` and `gramx/wopi-go:<tag>`.

## Deploy standalone stack on AWS (EC2)

Uses prebuilt ECR images — no build on the server:

```bash
cd gramx
cp .env.example .env.deploy
# edit AWS_ACCOUNT_ID, RELEASE_TAG, DOCS_PUBLIC_URL, OFFICE_PUBLIC_URL

docker compose -f docker-compose.deploy.yml --env-file .env.deploy pull
docker compose -f docker-compose.deploy.yml --env-file .env.deploy up -d
```

See [DEVOPS-HANDOFF.md](./DEVOPS-HANDOFF.md) for ALB, security groups, and ECS detail.

## GramX product Co-Edit (OCIS + GraphQL API)

For the full GramX app integration (OCIS storage + API), you still build images **from this repo**, but run the OCIS compose in **`gramx-graphql-api`**:

→ [COEDIT-INTEGRATION.md](./COEDIT-INTEGRATION.md)

Only the **Collabora** ECR image is used in production Co-Edit. WOPI is handled by OCIS `ocis-collaboration`, not `wopi-go`.

## Repo layout

| Path | Purpose |
|---|---|
| `gramx/Dockerfile` | Custom Collabora CODE image |
| `gramx/wopi-demo-go/` | Go WOPI host source |
| `gramx/branding/` | CSS/JS/icons baked into Collabora |
| `gramx/docker-compose.yml` | Local standalone stack |
| `gramx/docker-compose.deploy.yml` | AWS standalone deploy (ECR images) |
| `gramx/scripts/build-and-push-images.sh` | Build + push to ECR |
| `gramx/.env.example` | Env template for cloud deploy |

## Notes

- Collabora base image is pinned to `collabora/code:26.04.2.1.1` (track-changes API).
- Set `brandProductURL` in `branding/branding.js` before non-local deploy.
- `per_document.redlining_as_comments=true` is required or track-changes extraction returns empty (already in compose).

## More docs

| Doc | Audience |
|---|---|
| [DEVOPS-HANDOFF.md](./DEVOPS-HANDOFF.md) | DevOps — ECR, EC2, ECS, checklist |
| [COEDIT-INTEGRATION.md](./COEDIT-INTEGRATION.md) | Engineering — OCIS + GramX API integration |
