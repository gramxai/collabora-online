# GramX Collabora + Go WOPI stack

**Start here:** [docs/DEVELOPER.md](./docs/DEVELOPER.md) — clone this repo and run locally.

This folder is the source of truth for:

- **Custom Collabora CODE image** — branding, track-changes UI, AI assistant overlays (`branding/`, `Dockerfile`)
- **Go WOPI host with AI** — `wopi-demo-go/`
- **Local + cloud compose** — `docker-compose.yml`, `docker-compose.deploy.yml`

## Quick start

```bash
git clone https://github.com/gramxai/collabora-online.git
cd collabora-online && git checkout dev && cd gramx
docker compose up -d --build
# UI: http://localhost:4210  |  Collabora: http://localhost:19980
```

## Documentation

| Doc | Audience |
|---|---|
| [docs/DEVELOPER.md](./docs/DEVELOPER.md) | Developers — clone, build, run |
| [docs/DEVOPS-HANDOFF.md](./docs/DEVOPS-HANDOFF.md) | DevOps — ECR push, AWS deploy |
| [docs/COEDIT-INTEGRATION.md](./docs/COEDIT-INTEGRATION.md) | GramX Co-Edit with OCIS + GraphQL API |

## Build images

```bash
cd gramx
docker build -t gramx-collabora:dev .
docker build -f wopi-demo-go/Dockerfile -t gramx-collabora-wopi-go:dev .
```

## Push to ECR

```bash
./scripts/build-and-push-images.sh
```

See `.env.example` for cloud deploy variables.

## Notes

- Collabora must run with `per_document.redlining_as_comments=true` (already in compose) or track-changes extraction returns empty.
- Before cloud deploy, set `brandProductURL` in `branding/branding.js` to your docs host and rebuild Collabora.
- Active Collabora engine development remains on Gerrit; this fork packages GramX UI/AI overlays + WOPI host.
