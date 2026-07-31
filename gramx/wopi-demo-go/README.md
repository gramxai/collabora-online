# GramX Go WOPI demo

Go parity implementation of `../wopi-demo/server.js`. The Node demo remains available and unchanged.

## What it implements

- Host UI and static assets from the existing Node demo
- `GET /health`
- `GET /api/docs`, `/api/users`, and `/api/config`
- `POST /api/ai/complete` with the same local fallback and OpenAI-compatible remote API
- WOPI `CheckFileInfo`, `GetFile`, and `PutFile`
- Bounded request bodies, path validation, per-file write serialization, and atomic file replacement

It intentionally advertises `SupportsLocks: false`, matching the Node POC. It is not a complete production WOPI host.

## Run

From `collabra-with-ai-updateUI`:

```bash
# Node stays on :4210; Go runs on :4220.
docker compose --profile go up -d collabora wopi-demo-go
open http://localhost:4220

# Branding inside Collabora still points brandProductURL at
# http://localhost:3200/ for in-editor icons. Host UI AI still works via
# postMessage. For a clean Go-only local demo, either rebuild Collabora after
# setting brandProductURL to http://localhost:4220/ or copy the sparkle SVG
# into branding/icons before the Collabora image build.

# Add a document to Go's isolated persistent volume.
docker compose --profile go cp ./my-document.docx wopi-demo-go:/docs/my-document.docx

# Tests
docker run --rm \
  -v "$PWD/wopi-demo-go:/src" \
  -w /src golang:1.24-alpine \
  go test ./...
```

The Go and Node demos deliberately use separate writable storage. Editing a baked sample in Go creates a persistent copy in the `wopi-go-docs` volume; the image's original sample remains unchanged.

## Configuration

| Variable | Default | Purpose |
|---|---|---|
| `PORT` | `3200` | HTTP listen port |
| `COLLABORA_PUBLIC_URL` | `http://localhost:19980` | URL used by the browser |
| `COLLABORA_INTERNAL_URL` | `http://collabora:9980` | Discovery URL used by this service |
| `WOPI_HOST_URL` | `http://wopi-demo-go:3200` | WOPI URL Collabora calls |
| `WOPI_PUBLIC_URL` | `http://localhost:3200` | Informational browser-facing base URL |
| `WOPI_DOCS_DIR` | `../test-docs` | Writable drop-in document directory |
| `WOPI_SAMPLES_DIR` | `../wopi-demo/samples` | Fallback sample directory |
| `WOPI_PUBLIC_DIR` | `../wopi-demo/public` | Existing host UI assets |
| `WOPI_SAMPLE` | `lease-agreement.docx` | Default document |
| `WOPI_USER_COUNT` | `10` | POC identities, clamped to 1–20 |
| `WOPI_MAX_FILE_SIZE` | `104857600` | Maximum PutFile body in bytes |
| `CORS_ORIGIN` | `*` | Allowed browser origin; set an exact HTTPS origin in cloud |
| `AI_API_URL` | empty | OpenAI-compatible API base or `/chat/completions` URL |
| `AI_API_KEY` | empty | Optional provider bearer token |
| `AI_MODEL` | `gpt-4o-mini` | Provider model |

## Production boundary

The current `poc-user-*` tokens are predictable and do not expire. Before exposing real documents:

1. Mint random, short-lived tokens bound to file, user, permission, and expiry.
2. Validate the token on every WOPI request and return `401`/`404` on failure.
3. Replace filesystem lookup with the product's authorized storage layer.
4. Add WOPI lock operations or use the existing OCIS collaboration service.
5. Restrict CORS and Collabora's WOPI allowlist to exact production hosts.

See `../AWS-DEPLOYMENT.md`.
