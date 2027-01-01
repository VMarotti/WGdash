#!/bin/bash
# build.sh [OUTDIR] - costruisce SRPM e RPM in un container AlmaLinux 10 / builds the SRPM and RPM in an AlmaLinux 10 container
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=$(readlink -f "${1:-$PWD/dist}"); mkdir -p "$OUT"
V=$(cat wgdash/VERSION)
grep -q "^Version: *$V\$" packaging/wgdash.spec || { echo "VERSION ($V) diversa dallo spec / does not match the spec"; exit 1; }
docker build -q -t wgdash-build packaging
T=$(mktemp -d); trap 'rm -rf "$T"' EXIT
{ git ls-files -z wgdash; printf 'LICENSE\0'; } | xargs -0 tar --owner=0 --group=0 --mtime='2027-01-01 00:00Z' --sort=name \
  --transform='s,^LICENSE$,wgdash/LICENSE,' -czf "$T/wgdash-$V.tar.gz"
cp packaging/wgdash.spec "$T/"
docker run --rm -v "$T:/src:ro" -v "$OUT:/out" wgdash-build bash -c '
  set -e; mkdir -p ~/rpmbuild/SOURCES; cp /src/*.tar.gz ~/rpmbuild/SOURCES/
  rpmbuild -ba --define "_buildhost localhost" --define "packager %{nil}" /src/wgdash.spec >/tmp/build.log 2>&1 || { tail -40 /tmp/build.log; exit 1; }
  cp ~/rpmbuild/RPMS/noarch/*.rpm ~/rpmbuild/SRPMS/*.rpm /out/'
ls -la "$OUT"
