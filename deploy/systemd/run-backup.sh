#!/bin/sh
# One backup. The container's entrypoint asks the role guard first, and the job tells the monitor
# how it went; the exit status is for systemd's journal.
set -eu
exec "$(dirname -- "$0")/../node-compose" run --rm --no-deps --pull never -T backup
