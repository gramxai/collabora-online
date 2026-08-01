# GramX Collabora + AI WOPI stack

Synced from `collabra-with-ai-updateUI` onto the `dev` branch of
[gramxai/collabora-online](https://github.com/gramxai/collabora-online).

This folder is the source of truth for:

- **Custom Collabora CODE image** — branding, track-changes UI, AI assistant overlays (`branding/`, `Dockerfile`)
- **Go WOPI host with AI** — `wopi-demo-go/`
- **Local + cloud compose** — `docker-compose.yml`, `docker-compose.deploy.yml`

## Build Collabora image

```bash
cd gramx
docker build -t gramx-collabora:dev .
```

Or from repo root:

```bash
docker build -f gramx/Dockerfile -t gramx-collabora:dev gramx
```

## Run full local stack (AI + track changes)

```bash
cd gramx
docker compose up -d --build
# UI: http://localhost:4210
```

Optional AI provider (OpenAI-compatible):

```bash
export AI_API_URL=https://api.openai.com/v1
export AI_API_KEY=sk-...
export AI_MODEL=gpt-4o-mini
```

Without those env vars, the WOPI host still exposes AI endpoints with a local POC fallback.

## Cloud images

```bash
./scripts/build-and-push-images.sh
docker compose -f docker-compose.deploy.yml --env-file .env.deploy up -d
```

See `.env.example` for required public URLs and AI keys.

## Notes

- Collabora must run with `per_document.redlining_as_comments=true` (already in compose) or track-changes extraction returns empty.
- Before cloud deploy, set `brandProductURL` in `branding/branding.js` to your docs host and rebuild Collabora.
- Active Collabora engine development remains on Gerrit; this fork packages GramX UI/AI overlays + WOPI demo host.
