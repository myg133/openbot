#!/bin/sh
# Launch OpenBot with provider CLIs running inside a microsandbox microVM.
#
# Build first:
#   bun install --frozen-lockfile
#   bun run build
set -eu
cd "$(dirname "$0")/.."

if [ -z "${GTK_IM_MODULE:-}" ] && command -v pgrep >/dev/null 2>&1 && pgrep -x fcitx5 >/dev/null 2>&1; then
  export GTK_IM_MODULE=fcitx
  export QT_IM_MODULE=fcitx
  export XMODIFIERS="@im=fcitx"
fi

export OPENBOT_MSB_SANDBOX="${OPENBOT_MSB_SANDBOX:-openbot-msb}"
export OPENBOT_MSB_IMAGE="${OPENBOT_MSB_IMAGE:-docker.m.daocloud.io/library/node:22-slim}"
export OPENBOT_MSB_MSB_PATH="${OPENBOT_MSB_MSB_PATH:-$HOME/.microsandbox/bin/msb}"

# Host home is read-only; writable holes are mounted on top.
home="$HOME"
export OPENBOT_MSB_MOUNTS="${OPENBOT_MSB_MOUNTS:-$home:$home:ro,$home/.pi:$home/.pi,$home/.config/OpenBot:$home/.config/OpenBot,$home/OpenBot:$home/OpenBot,$home/Projects:$home/Projects,$home/.bun:$home/.bun}"

# Local model endpoints on a private network need this profile.
export OPENBOT_MSB_NET="${OPENBOT_MSB_NET:-public,private}"

# Fully local: no account service, no hosted servers, no cloud sync.
export OPENBOT_LOCAL_ONLY="${OPENBOT_LOCAL_ONLY:-1}"

# A source build is not "packaged" and would default to a local auth API.
export OPENBOT_AUTH_API_URL="${OPENBOT_AUTH_API_URL:-https://api.openbot.run}"

# Set this when model traffic must go through a proxy on the host.
# export OPENBOT_MSB_PROXY="http://127.0.0.1:10808"

# The app stops its VM during teardown; this covers a crashed or killed main
# process that never gets there. Only stop it when no other instance still runs.
stop_sandbox() {
  pgrep -f "electron --no-proxy-server out/main/index.js" >/dev/null 2>&1 && return 0
  "$OPENBOT_MSB_MSB_PATH" stop "$OPENBOT_MSB_SANDBOX" >/dev/null 2>&1 || true
}
trap stop_sandbox EXIT

# Chromium follows the desktop proxy, which can reject auth requests.
./node_modules/.bin/electron --no-proxy-server out/main/index.js
