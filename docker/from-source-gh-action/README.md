This directory contains Docker files for building Collabora Online from source.

- `Dockerfile` — CI path: clones Gerrit `main` + `ENGINE_ASSETS`. **Not** what GramX Plan B uses for co-26.04.
- `Dockerfile.local` — Plan B: `COPY` the nested clone at repo-root `online/`, compile **engine from source**, then coolwsd. Native arch. Several hours, ~40 GB free.

Full history, how to run compose, how to edit, rebuild, and WOPI:

**[../../online/GRAMX-PLAN-B.md](../../online/GRAMX-PLAN-B.md)**

```bash
# from GramX repo root
docker build -f docker/from-source-gh-action/Dockerfile.local -t code:from-source .
```

`build.sh` copies that tree and will **not** `git pull` over your edits.

