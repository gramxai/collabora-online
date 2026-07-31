# GramX custom Collabora CODE image
#
# Builds on top of official `collabora/code` and injects GramX branding +
# track-changes UI overlays. Source for these overlays lives in this folder
# on the `dev` branch of https://github.com/gramxai/collabora-online

## Build

From this directory (`gramx/`):

```bash
docker build -t gramx-collabora:dev .
```

From the repo root:

```bash
docker build -f gramx/Dockerfile -t gramx-collabora:dev gramx
```

Optional base tag override:

```bash
docker build --build-arg CODE_TAG=26.04.2.1.1 -t gramx-collabora:dev .
```

## Run (smoke)

```bash
docker run --rm -p 19980:9980 \
  -e DONT_GEN_SSL_CERT=YES \
  -e "extra_params=--o:ssl.enable=false --o:ssl.termination=false --o:per_document.redlining_as_comments=true --o:storage.wopi.host[0]=.* --o:net.post_allow.host[0]=.*" \
  --cap-add MKNOD \
  --name gramx-collabora-dev \
  gramx-collabora:dev
```

Then:

```bash
curl -sf http://localhost:19980/hosting/discovery | head
curl -sf http://localhost:19980/browser/dist/branding.js | head
```

## Notes

- Active Collabora engine development is on Gerrit; this GitHub fork is for GramX packaging/branding.
- Pair this image with the Go WOPI host from `collabra-with-ai-updateUI` for a full local stack.
- Before cloud deploy, set `brandProductURL` in `branding/branding.js` to your docs host and rebuild.
