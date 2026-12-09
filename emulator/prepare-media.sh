#!/bin/sh
set -eu

usage() {
	echo "usage: $0 <video file> [seconds]" >&2
	exit 1
}

[ $# -ge 1 ] || usage
input=$(realpath "$1")
duration=${2:+-t $2}

cd "$(dirname "$0")"
mkdir -p media

# Filters to apply before the label, so that a clip differs from the others in more than its
# label
prefilter=

# Each stream gets a clip of its own with the camera and the format it sends burnt into a
# corner, as clients rescale the pictures.
# B-frames off: several RTSP clients mishandle reordered frames at low latency.
# usage: encode <name> <width> <height> <bitrate> <label>
encode() {
	name=$1 width=$2 height=$3 bitrate=$4 label="$5
H.264 $2x$3"
	fontSize=$((height / 16))
	ffmpeg -hide_banner -loglevel warning -y $duration -i "$input" -an \
		-vf "${prefilter}scale=$width:$height:force_original_aspect_ratio=decrease,pad=$width:$height:-1:-1,fps=30,drawtext=font=Sans:text='$label':fontsize=$fontSize:fontcolor=white:line_spacing=$((fontSize / 5)):box=1:boxcolor=black@0.6:boxborderw=$((fontSize / 3)):x=$((fontSize / 2)):y=$((fontSize / 2))" \
		-c:v libx264 -profile:v main -preset veryfast -bf 0 \
		-g 30 -b:v "$bitrate" -maxrate "$bitrate" -bufsize "$bitrate" -pix_fmt yuv420p \
		"media/$name.mp4"
}

encode main 1920 1080 4M 'ONVIF'
encode sub 640 360 800k 'ONVIF'
prefilter=negate,
encode negative-main 1920 1080 4M 'ONVIF Three'
encode negative-sub 640 360 800k 'ONVIF Three'
