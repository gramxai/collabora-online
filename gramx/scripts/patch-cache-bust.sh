#!/usr/bin/env bash
# Appended at image build time — forces a fresh branding.js/css load even when
# a browser still has Collabora's 128-day cached copy without ?gx=.
set -euo pipefail
MARKER='/*gramx-poc-cache-bust*/'
BUST_FIXED='poc70'
for base in /usr/share/coolwsd/browser/dist /opt/cool/share/browser/dist; do
  gjs="${base}/global.js"
  [[ -f "$gjs" ]] || continue
  if grep -q 'gramx-poc-cache-bust' "$gjs"; then
    # Truncate previous patch at the marker (awk keeps lines before marker).
    tmp="${gjs}.tmp"
    awk -v m="$MARKER" 'index($0,m){exit} {print}' "$gjs" >"$tmp"
    mv "$tmp" "$gjs"
  fi
  cat >>"$gjs" <<EOF

${MARKER}
(function () {
  var FIXED = '${BUST_FIXED}';
  function prefix() {
    try {
      var el = document.getElementById('init-uri-prefix');
      var p = el && el.value ? el.value : '/browser/dist/';
      if (p.slice(-1) !== '/') p += '/';
      return p;
    } catch (e) {
      return '/browser/dist/';
    }
  }
  function ensureStylesheet(href) {
    var links = document.querySelectorAll('link[rel="stylesheet"]');
    for (var i = 0; i < links.length; i++) {
      var h = links[i].getAttribute('href') || '';
      if (/branding(\\.css|-desktop\\.css)/.test(h) && h.indexOf('gx=') === -1) {
        links[i].disabled = true;
        try { links[i].parentNode.removeChild(links[i]); } catch (eR) {}
      }
    }
    var link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    document.head.appendChild(link);
  }
  function ensureScript(src) {
    var scripts = document.querySelectorAll('script[src]');
    var already = false;
    for (var i = 0; i < scripts.length; i++) {
      var s = scripts[i].getAttribute('src') || '';
      if (s.indexOf('branding.js') !== -1) {
        if (s.indexOf('gx=') !== -1) already = true;
        else {
          try { scripts[i].parentNode.removeChild(scripts[i]); } catch (eR2) {}
        }
      }
    }
    if (already || window.__GRAMX_POC_BRANDING) return;
    var sc = document.createElement('script');
    sc.src = src;
    sc.async = false;
    (document.body || document.documentElement).appendChild(sc);
  }
  function loadGramxBranding() {
    try {
      var p = prefix();
      var bust = 'gx=' + FIXED + '-' + String(Date.now());
      ensureStylesheet(p + 'branding.css?' + bust);
      ensureStylesheet(p + 'branding-desktop.css?' + bust);
      ensureScript(p + 'branding.js?' + bust);
    } catch (e) {
      console.warn('[gramx-poc] cache-bust load failed', e);
    }
  }
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', loadGramxBranding);
  } else {
    loadGramxBranding();
  }
})();
EOF
  echo "patched: $gjs"
done
