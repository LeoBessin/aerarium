#!/bin/sh
set -e

# The server runs as the unprivileged "node" user. Volumes created by earlier
# images (which ran as root) hold root-owned files, so hand the data folder
# over first, then drop root for good.
if [ "$(id -u)" = "0" ]; then
  chown -R node:node /app/data
  exec su-exec node "$@"
fi

exec "$@"
