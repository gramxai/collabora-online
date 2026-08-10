#!/bin/sh
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.
#
# Install the GramX branding (app bar + tracked-changes drawer) into the
# assembled root filesystem.
#
# WHY THIS RUNS AFTER assemble-rootfs.sh
# --------------------------------------
# assemble-rootfs.sh derives the shipped file list from `dpkg -L` of the
# packages the Collabora install added (plus /opt/cool). Files that no package
# owns are not in that list and therefore never reach /rootfs — which is what
# becomes the distroless runtime image. Dropping branding.css / branding.js
# into /usr/share/coolwsd/browser/dist/ *before* assembly builds cleanly and
# silently produces an image with no branding in it. So we write into
# $ROOTFS directly, after the file list has been resolved.
#
# cool.html and global.js are package-owned, so they are already in /rootfs and
# we patch the copy that is actually going to ship.
#
# HOW THE ASSETS ARE REFERENCED
# -----------------------------
# coolwsd's FileServer substitutes <!--%BRANDING_CSS%--> / <!--%BRANDING_JS%-->
# at request time with plain, query-less links, which browsers then hold under
# Collabora's 128-day Cache-Control. We replace the placeholders at build time
# with our own tags carrying a per-build query string: nothing is left for
# FileServer to substitute, and a rebuilt image invalidates the cached copy
# while an unchanged one stays cacheable.
#
# The dev branch additionally appended a loader to global.js that injected the
# same stylesheet a second time. Because the baked tag already carried the
# query string, that loader's "strip the unbusted link" check never matched it
# and branding.css ended up loaded TWICE on every page — double download,
# double parse, and double rule-matching on every style recalculation. There is
# no runtime loader here; patching cool.html is sufficient on its own.

set -eu

ROOTFS=${ROOTFS:-/rootfs}
SRC=${1:-/branding}

# One value per image build: stable for the life of the image, new whenever the
# assets are rebuilt.
BUST=${GX_ASSET_BUST:-gx$(date -u +%Y%m%d%H%M%S)}

CSS_TAG="<link rel=\"stylesheet\" href=\"%SERVICE_ROOT%/browser/%VERSION%/branding.css?${BUST}\">"
JS_TAG="<script src=\"%SERVICE_ROOT%/browser/%VERSION%/branding.js?${BUST}\"></script>"

[ -d "$SRC" ] || { echo "FATAL: branding source $SRC not found" >&2; exit 1; }
[ -d "$ROOTFS" ] || { echo "FATAL: $ROOTFS not found — run this after assemble-rootfs.sh" >&2; exit 1; }

echo "=== Injecting GramX branding (bust=${BUST}) ==="

found_html=0
found_dist=0

# Every browser bundle directory that ships a cool.html or a bundle.js.
for dist in \
    "$ROOTFS"/usr/share/coolwsd/browser/* \
    "$ROOTFS"/opt/cool/share/browser/*
do
    [ -d "$dist" ] || continue
    [ -f "$dist/cool.html" ] || [ -f "$dist/bundle.js" ] || continue

    cp -f "$SRC/branding.css" "$dist/branding.css"
    cp -f "$SRC/branding.js" "$dist/branding.js"
    chmod 644 "$dist/branding.css" "$dist/branding.js"
    found_dist=$((found_dist + 1))
    echo "  assets -> ${dist#$ROOTFS}"

    [ -f "$dist/cool.html" ] || continue

    [ -f "$SRC/chrome-appbar.html" ] || { echo "FATAL: $SRC/chrome-appbar.html missing" >&2; exit 1; }
    [ -f "$SRC/chrome-drawer.html" ] || { echo "FATAL: $SRC/chrome-drawer.html missing" >&2; exit 1; }

    # '|' as the sed delimiter: the placeholders and the tags contain '/' but
    # never '|'. `r file` inserts GramX chrome after the matched line.
    #
    # CODE compiles ENABLE_WELCOME_MESSAGE. FileServer.cpp then fills these
    # placeholders on EVERY request:
    #   %AUTO_SHOW_FEEDBACK%  -> true  unless home_mode.enable
    #   %AUTO_SHOW_WELCOME%   -> true  unless home_mode.enable
    #   %ENABLE_WELCOME_MSG%  -> true
    #   %FEEDBACK_URL% / %WELCOME_URL% -> rating.collaboraonline.com
    #   %PRODUCT_BRANDING_NAME% / %PRODUCT_BRANDING_URL% -> blank on CODE
    # home_mode.enable=true is the only official off-switch, and it also caps
    # 20 connections / 10 open docs. We are an embed: delete the tokens so
    # FileServer has nothing to substitute, and do NOT enable home_mode.
    tmp="$dist/cool.html.gxtmp"
    sed \
        -e "s|<!--%BRANDING_CSS%-->|${CSS_TAG}|g" \
        -e "s|<!--%BRANDING_JS%-->|${JS_TAG}|g" \
        -e 's|%AUTO_SHOW_FEEDBACK%|false|g' \
        -e 's|%AUTO_SHOW_WELCOME%|false|g' \
        -e 's|%ENABLE_WELCOME_MSG%|false|g' \
        -e 's|%FEEDBACK_URL%||g' \
        -e 's|%WELCOME_URL%||g' \
        -e 's|%PRODUCT_BRANDING_NAME%|GramX Docs|g' \
        -e 's|%PRODUCT_BRANDING_URL%||g' \
        -e 's|<html|<html class="gx-has-appbar" |' \
        -e 's|<title>Online Editor</title>|<title>GramX Docs</title>|' \
        -e 's|<h1 id="product-name">Collabora Online</h1>|<h1 id="product-name">GramX Docs</h1>|' \
        -e 's|id="init-product-branding-name" value="[^"]*"|id="init-product-branding-name" value="GramX Docs"|' \
        -e 's|id="init-branding-name" value="[^"]*"|id="init-branding-name" value="gramx"|' \
        -e 's|data-auto-show-feedback[[:space:]]*=[[:space:]]*"true"|data-auto-show-feedback = "false"|g' \
        -e 's|data-auto-show-welcome[[:space:]]*=[[:space:]]*"true"|data-auto-show-welcome = "false"|g' \
        -e 's|data-enable-welcome-message[[:space:]]*=[[:space:]]*"true"|data-enable-welcome-message = "false"|g' \
        -e 's|id="init-welcome-url" value="[^"]*"|id="init-welcome-url" value=""|g' \
        -e 's|id="init-feedback-url" value="[^"]*"|id="init-feedback-url" value=""|g' \
        -e "/<dialog id=\"content-keeper\">/r $SRC/chrome-appbar.html" \
        -e "/id=\"aichat-panel\"><\\/div>/r $SRC/chrome-drawer.html" \
        "$dist/cool.html" > "$tmp"
    mv "$tmp" "$dist/cool.html"
    chmod 644 "$dist/cool.html"

    # Prove the substitution actually happened. A silently unbranded image is
    # the exact failure this whole script exists to avoid, so fail the build.
    if grep -q 'BRANDING_CSS\|BRANDING_JS' "$dist/cool.html"; then
        echo "FATAL: branding placeholders survived in ${dist#$ROOTFS}/cool.html" >&2
        exit 1
    fi
    if ! grep -q "branding.js?${BUST}" "$dist/cool.html"; then
        echo "FATAL: branding script tag missing from ${dist#$ROOTFS}/cool.html" >&2
        exit 1
    fi
    if grep -q '%AUTO_SHOW_FEEDBACK%\|%AUTO_SHOW_WELCOME%\|%ENABLE_WELCOME_MSG%\|%FEEDBACK_URL%\|%WELCOME_URL%' "$dist/cool.html"; then
        echo "FATAL: FileServer welcome/feedback placeholders survived in ${dist#$ROOTFS}/cool.html" >&2
        exit 1
    fi
    if grep -Eq 'data-auto-show-(feedback|welcome)[[:space:]]*=[[:space:]]*"true"|data-enable-welcome-message[[:space:]]*=[[:space:]]*"true"' "$dist/cool.html"; then
        echo "FATAL: CODE welcome/feedback flags still true in ${dist#$ROOTFS}/cool.html" >&2
        exit 1
    fi
    if grep -Eq 'id="init-(welcome|feedback)-url" value="https?://' "$dist/cool.html"; then
        echo "FATAL: rating.collaboraonline.com URL survived in ${dist#$ROOTFS}/cool.html" >&2
        exit 1
    fi
    if ! grep -q 'id="gx-appbar"' "$dist/cool.html"; then
        echo "FATAL: gx-appbar missing from ${dist#$ROOTFS}/cool.html" >&2
        exit 1
    fi
    if ! grep -q 'id="gramx-changes-root"' "$dist/cool.html"; then
        echo "FATAL: tracked-changes drawer missing from ${dist#$ROOTFS}/cool.html" >&2
        exit 1
    fi
    if ! grep -q '<title>GramX Docs</title>' "$dist/cool.html"; then
        echo "FATAL: page title not rebranded in ${dist#$ROOTFS}/cool.html" >&2
        exit 1
    fi
    found_html=$((found_html + 1))
    echo "  cool.html patched -> ${dist#$ROOTFS}"
done

if [ "$found_dist" -eq 0 ] || [ "$found_html" -eq 0 ]; then
    echo "FATAL: no browser bundle found under $ROOTFS (dists=$found_dist, html=$found_html)" >&2
    exit 1
fi

echo "OK: branding injected into $found_dist bundle(s), $found_html cool.html patched."
