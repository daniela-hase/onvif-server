#!/bin/sh
# usage: run.sh [--drop-after SECONDS [--down-for SECONDS]] [emulator options] [config]
#
# Starts MediaMTX and the virtual ONVIF devices of cameras.yaml (or the given
# configuration). Options other than the ones below go to emulator.js, e.g.
# --debug, --mac-scope, --distinct-macs or --duplicate-uuid.
#
# --drop-after SECONDS makes the cameras drop off the network that long after each
# start, and come back --down-for SECONDS later (20 by default), in a loop. The
# servers are killed, so nothing is announced (no WS-Discovery Bye) and RTSP
# connections just break, as with a pulled cable.
set -eu

cd "$(dirname "$0")"

dropAfter=
downFor=20
config=
options=
while [ $# -gt 0 ]; do
	case "$1" in
	--drop-after) dropAfter=$2; shift 2 ;;
	--down-for) downFor=$2; shift 2 ;;
	-*) options="$options $1"; shift ;;
	*) config=$(realpath "$1"); shift ;;
	esac
done

pids=

# Each server gets a session of its own, which is killed as a whole: SIGKILL gives
# MediaMTX no chance to stop its runOnInit commands, and ffmpeg would otherwise keep
# publishing. Not just its process group, as MediaMTX starts each command in a process
# group of its own.
startServer() {
	setsid "$@" &
	pids="$pids $!"
}

startServers() {
	startServer mediamtx/mediamtx mediamtx.yml
	startServer npm run --silent emulator -- $options $config
}

stopServers() {
	for pid in $pids; do
		pkill -KILL -s "$pid" 2>/dev/null || true
		wait "$pid" 2>/dev/null || true
	done
	pids=
}

trap 'stopServers; exit 0' INT TERM
trap 'stopServers' EXIT

if [ -z "$dropAfter" ]; then
	startServers
	wait
	exit 0
fi

while true; do
	startServers
	sleep "$dropAfter"
	echo "$0: dropping off the network for $downFor s" >&2
	stopServers
	sleep "$downFor"
	echo "$0: back on the network" >&2
done
