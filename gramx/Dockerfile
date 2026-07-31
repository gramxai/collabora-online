# Pinned: 26.04.2.1.1 (2026-07-01) includes .uno:ExtractDocumentStructure?filter=trackchanges.
# A stale local "latest" was the reason the extract API didn't work — pinning forces the right pull.
FROM collabora/code:26.04.2.1.1

USER root

COPY branding/ /poc-branding/
COPY scripts/patch-cache-bust.sh /poc-patch-cache-bust.sh
COPY scripts/patch-cool-html.sh /poc-patch-cool-html.sh

RUN set -eux; \
  chmod +x /poc-patch-cache-bust.sh /poc-patch-cool-html.sh; \
  for base in /usr/share/coolwsd/browser /opt/cool/share/browser; do \
    if [ -d "$base" ]; then \
      find "$base" -maxdepth 1 -type d | while read -r dest; do \
        [ -f "$dest/cool.html" ] || [ -f "$dest/bundle.js" ] || [ "$(basename "$dest")" = "dist" ] || continue; \
        cp -f /poc-branding/branding.css "$dest/branding.css"; \
        cp -f /poc-branding/branding-desktop.css "$dest/branding-desktop.css" 2>/dev/null || true; \
        cp -f /poc-branding/branding.js "$dest/branding.js"; \
        mkdir -p "$dest/branding"; \
        cp -f /poc-branding/branding.css "$dest/branding/branding.css"; \
        cp -f /poc-branding/branding.js "$dest/branding/branding.js"; \
        if [ -d /poc-branding/icons ] && [ -d "$dest/images" ]; then \
          cp -f /poc-branding/icons/*.svg "$dest/images/" 2>/dev/null || true; \
          echo "custom icons: $dest/images"; \
        fi; \
        chown cool:cool "$dest/branding.css" "$dest/branding.js" 2>/dev/null || true; \
        echo "branded: $dest"; \
      done; \
    fi; \
  done; \
  /poc-patch-cache-bust.sh; \
  /poc-patch-cool-html.sh

# coolwsd sets DISABLE_REDLINE=1 unless per_document.redlining_as_comments=true
# (see docker-compose extra_params). Unsetting here alone is not enough — coolwsd
# re-sets the env from config during startup.
RUN printf '%s\n' \
  '#!/bin/bash' \
  'unset DISABLE_REDLINE' \
  'exec /start-collabora-online.sh "$@"' \
  > /poc-start.sh && chmod +x /poc-start.sh

USER cool
ENTRYPOINT ["/poc-start.sh"]
