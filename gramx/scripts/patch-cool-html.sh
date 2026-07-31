#!/bin/bash
# Force browsers past Collabora's 128-day Cache-Control on branding assets.
# Collabora replaces <!--%BRANDING_CSS%--> / <!--%BRANDING_JS%--> at runtime
# WITHOUT a query string — pre-bake cache-busted tags so FileServer won't
# inject uncached branding links.
set -eu
BUST='gx=poc70'
CSS_TAG="<link rel=\"stylesheet\" href=\"%SERVICE_ROOT%/browser/%VERSION%/branding.css?${BUST}\">"
JS_TAG="<script src=\"%SERVICE_ROOT%/browser/%VERSION%/branding.js?${BUST}\"></script>"
find /usr/share/coolwsd/browser /opt/cool/share/browser -name cool.html 2>/dev/null | while read -r html; do
  tmp="${html}.tmp"
  # Escape replacement for sed: use | as delimiter; placeholders have no |
  sed \
    -e "s|<!--%BRANDING_CSS%-->|${CSS_TAG}|g" \
    -e "s|<!--%BRANDING_JS%-->|${JS_TAG}|g" \
    -e "s|global\\.js\"|global.js?${BUST}\"|g" \
    -e "s|global\\.js?${BUST}?${BUST}\"|global.js?${BUST}\"|g" \
    "$html" >"$tmp"
  mv "$tmp" "$html"
  echo "patched $html"
  grep -E 'global\.js|branding\.(css|js)|BRANDING_' "$html" || true
done
exit 0
