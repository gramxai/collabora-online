#! /bin/bash
# This Source Code Form is subject to the terms of the Mozilla Public
# License, v. 2.0. If a copy of the MPL was not distributed with this
# file, You can obtain one at http://mozilla.org/MPL/2.0/.

# -- Available env vars --
# * ENGINE_ASSETS  - URL of prebuilt engine assets tarball (skips building engine)
# * COLLABORA_ONLINE_REPO - which git repo to clone the online monorepo from
# * COLLABORA_ONLINE_BRANCH - which branch to build
# * ENGINE_BUILD_TARGET - which make target to run for the engine (when building from source)
# * ONLINE_EXTRA_BUILD_OPTIONS - extra build options for online

if [ -z "$COLLABORA_ONLINE_REPO" ]; then
  COLLABORA_ONLINE_REPO="https://gerrit.collaboraoffice.com/online"
fi;
if [ -z "$COLLABORA_ONLINE_BRANCH" ]; then
  COLLABORA_ONLINE_BRANCH="main"
fi;
echo "Building branch '$COLLABORA_ONLINE_BRANCH' from '$COLLABORA_ONLINE_REPO'"

if [ -z "$ENGINE_ASSETS" ]; then
  echo "Building engine from source"
else
  echo "Using prebuilt engine assets from $ENGINE_ASSETS"
fi;

if [ -z "$ENGINE_BUILD_TARGET" ]; then
  ENGINE_BUILD_TARGET=""
fi;
echo "Engine build target: '$ENGINE_BUILD_TARGET'"

SRCDIR=$(realpath `dirname $0`)
INSTDIR="$SRCDIR/instdir"
BUILDDIR="$SRCDIR/builddir"

mkdir -p "$BUILDDIR"
cd "$BUILDDIR"

rm -rf "$INSTDIR" || true
mkdir -p "$INSTDIR"

##### build static poco #####
# Skip when compiling engine from source — gbuild uses engine's own Poco.

link_poco_for_online() {
  poco_root="$1"
  mkdir -p "$BUILDDIR/poco-engine/workdir/UnpackedTarball/poco" \
           "$BUILDDIR/poco-engine/workdir/LinkTarget"
  ln -sfn "$poco_root/include" "$BUILDDIR/poco-engine/workdir/UnpackedTarball/poco/include"
  ln -sfn "$poco_root/lib" "$BUILDDIR/poco-engine/workdir/LinkTarget/StaticLibrary"
}

if [ -z "$ENGINE_ASSETS" ]; then
  echo "Skipping standalone Poco (engine build supplies it)"
elif [ -f /build/poco/lib/libPocoFoundation.a ]; then
  echo "Reusing Poco from /build/poco"
  link_poco_for_online /build/poco
elif test ! -f poco/lib/libPocoFoundation.a ; then
    wget https://pocoproject.org/releases/poco-1.12.5p2/poco-1.12.5p2-all.tar.gz
    tar -xzf poco-1.12.5p2-all.tar.gz
    cd poco-1.12.5p2-all/
    ./configure --static --no-tests --no-samples --no-sharedlibs --cflags="-fPIC" --omit=Data,Data/SQLite,Data/ODBC,Data/MySQL,MongoDB,PDF,CppParser,PageCompiler,Redis,Encodings,ActiveRecord --prefix=$BUILDDIR/poco
    make -j $(nproc)
    make install
    link_poco_for_online "$BUILDDIR/poco"
    cd ..
else
  link_poco_for_online "$BUILDDIR/poco"
fi


##### cloning & updating #####

# Prefer a local Online tree (Plan B: <repo>/online) so we compile OUR edits.
# Do not git pull/clean that tree — that would wipe uncommitted work.
#   LOCAL_ONLINE_SRC   explicit path
#   $SRCDIR/online-src Docker COPY of the local clone
#   $SRCDIR/../../online  this GramX repo's nested clone
use_local_online() {
  src="$1"
  echo "Using local Online source: $src"
  rm -rf online
  cp -a "$src" online
}

if [ -n "${LOCAL_ONLINE_SRC:-}" ] && [ -f "${LOCAL_ONLINE_SRC}/wsd/FileServer.cpp" ]; then
  use_local_online "$LOCAL_ONLINE_SRC"
elif [ -f "$SRCDIR/online-src/wsd/FileServer.cpp" ]; then
  use_local_online "$SRCDIR/online-src"
elif [ -f "$SRCDIR/../../online/wsd/FileServer.cpp" ]; then
  use_local_online "$SRCDIR/../../online"
elif test ! -d online ; then
  git clone --depth=1 --branch $COLLABORA_ONLINE_BRANCH "$COLLABORA_ONLINE_REPO" online || exit 1
  ( cd online && git fetch --all && git checkout -f $COLLABORA_ONLINE_BRANCH && git clean -f -d && git pull -r ) || exit 1
else
  echo "Using existing online/ in $BUILDDIR (no git update)"
fi

##### engine #####

fetch_engine_tree() {
  echo "Fetching engine/ from $COLLABORA_ONLINE_BRANCH"
  eng=$(mktemp -d)
  git clone --depth=1 --filter=blob:none --sparse --branch "$COLLABORA_ONLINE_BRANCH" \
    https://github.com/CollaboraOnline/online.mirror.git "$eng/src" || exit 1
  ( cd "$eng/src" && git sparse-checkout set engine ) || exit 1
  rm -rf online/engine
  cp -a "$eng/src/engine" online/engine
  rm -rf "$eng"
}

if [ -z "$ENGINE_ASSETS" ]; then
  # co-26.04 coolwsd is gbuild; needs a real in-tree engine compile.
  if [ ! -f online/engine/autogen.sh ]; then
    fetch_engine_tree
  fi
  ( cd online/engine && ./autogen.sh --with-distro=CPLinux-LOKit --disable-epm --without-package-format --disable-symbols ) || exit 1
  ( cd online/engine && make -j"${PARALLELISM:-4}" $ENGINE_BUILD_TARGET ) || exit 1
else
  # drop in prebuilt engine assets (tarball is instdir only; local clone omits engine/)
  mkdir -p online/engine
  if [ -f /build/engine-main-assets.tar.gz ]; then
    tar -xzf /build/engine-main-assets.tar.gz -C online/engine || exit 1
  else
    ( cd online/engine && wget "$ENGINE_ASSETS" -O engine-assets.tar.gz && tar -xzf engine-assets.tar.gz && rm -f engine-assets.tar.gz ) || exit 1
  fi
  if [ ! -f online/engine/include/COKit/COKit.hxx ] || [ ! -d online/engine/officecfg ]; then
    echo "Fetching engine include + officecfg from $COLLABORA_ONLINE_BRANCH"
    hdr=$(mktemp -d)
    git clone --depth=1 --filter=blob:none --sparse --branch "$COLLABORA_ONLINE_BRANCH" \
      https://github.com/CollaboraOnline/online.mirror.git "$hdr/src" || exit 1
    ( cd "$hdr/src" && git sparse-checkout set \
        engine/include \
        engine/officecfg \
        engine/vcl/unx/generic/app \
        engine/distro-configs ) || exit 1
    mkdir -p online/engine/include \
             online/engine/vcl/unx/generic/app \
             online/engine/distro-configs
    cp -a "$hdr/src/engine/include/." online/engine/include/
    cp -a "$hdr/src/engine/officecfg" online/engine/
    cp -a "$hdr/src/engine/vcl/unx/generic/app/keysymnames.cxx" online/engine/vcl/unx/generic/app/
    cp -a "$hdr/src/engine/distro-configs/Langs.conf" online/engine/distro-configs/
    rm -rf "$hdr"
  fi
fi
test -f online/engine/include/COKit/COKit.hxx || { echo "COKit.hxx missing"; exit 1; }
test -d online/engine/instdir || { echo "online/engine/instdir missing"; exit 1; }

mkdir -p "$INSTDIR"/opt/
cp -a online/engine/instdir "$INSTDIR"/opt/collaboraoffice

##### coolwsd & cool #####

# 26.04 gbuild reads Poco/OpenSSL from the engine workdir (not standalone Poco).
LO_BUILDDIR="$BUILDDIR/online/engine"
( cd online && ./autogen.sh ) || exit 1
( cd online && ./configure --prefix=/usr --sysconfdir=/etc --localstatedir=/var --enable-silent-rules --disable-tests --with-lo-builddir="$LO_BUILDDIR" --with-lokit-path="$LO_BUILDDIR/include" --with-lo-path=/opt/collaboraoffice $ONLINE_EXTRA_BUILD_OPTIONS) || exit 1
( cd online && make -j"${PARALLELISM:-4}") || exit 1

# copy stuff
( cd online && DESTDIR="$INSTDIR" make install ) || exit 1

# Build online branding if available
if test -d online-branding ; then
  if ! which sass &> /dev/null; then npm install -g sass; fi
  cd online-branding
  ./brand.sh $INSTDIR/opt/collaboraoffice $INSTDIR/usr/share/coolwsd/browser/dist CODE # CODE
  ./brand.sh $INSTDIR/opt/collaboraoffice $INSTDIR/usr/share/coolwsd/browser/dist NC-theme-community # Nextcloud Office
  cd ..
fi
