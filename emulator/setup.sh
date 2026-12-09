#!/bin/sh
# Installs onvif-server's dependencies and fetches a pinned MediaMTX
set -eu

mediamtxVersion=v1.21.3

cd "$(dirname "$0")"

(cd .. && npm install --no-audit --no-fund)

case $(uname -m) in
x86_64) arch=amd64 ;;
aarch64) arch=arm64 ;;
armv7l) arch=armv7 ;;
*) echo "$0: no MediaMTX build for $(uname -m)" >&2; exit 1 ;;
esac

if [ ! -x mediamtx/mediamtx ]; then
	mkdir -p mediamtx
	curl -fsSL "https://github.com/bluenviron/mediamtx/releases/download/$mediamtxVersion/mediamtx_${mediamtxVersion}_linux_$arch.tar.gz" \
		| tar -xz -C mediamtx
fi
