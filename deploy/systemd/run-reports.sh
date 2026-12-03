#!/bin/sh
# The host owns the Docker socket. No report container receives it or launches another.
set -eu
out=$(mktemp "${RUNTIME_DIRECTORY:?systemd private runtime directory}/report.XXXXXXXX")
trap 'rm -f -- "$out"' EXIT
run() {
    docker compose --env-file /etc/globalens/node.env \
      -f deploy/compose/node-paid/compose.yaml -f deploy/compose/node-paid/reports.yaml \
      run --rm --no-deps --pull never -T "$@"
}
status=0
for kind in stats cost; do
    if run report-generate generate "$kind" >"$out"; then
        run report-deliver deliver "$kind" <"$out" || status=1
    else
        status=1
    fi
done
run report-observe observe || status=1
exit "$status"
