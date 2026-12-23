#!/bin/sh
# The entrypoint of the worker and edge images (apps/worker/Dockerfile).
#
# If PGPASSWORD_FILE names a file, its content becomes PGPASSWORD, which libpq (and so psycopg)
# reads. A database password then reaches the process from a Compose secret file and never
# through the container's configuration, where `docker inspect` would show it. The role guard
# does not pass PGPASSWORD on to the service it starts.
set -eu
if [ -n "${PGPASSWORD_FILE:-}" ]; then
	PGPASSWORD=$(cat -- "$PGPASSWORD_FILE")
	export PGPASSWORD
	unset PGPASSWORD_FILE
fi
if [ "${1:-}" = node-worker ]; then
	shift
	case "${1:-}" in
		poll|work|publish) ;;
		backup)
			exec python -m worker.guard backup -- \
				env PGPASSWORD_FILE=/run/secrets/readonly_password globalens-entrypoint \
				timeout --kill-after=5s 600s python -m worker.backup ;;
		*) echo "expected poll, work, publish or backup" >&2; exit 78 ;;
	esac
	exec python -m worker.guard "$1" -- env PGPASSWORD_FILE=/run/secrets/worker_password \
		globalens-entrypoint python -m worker "$@"
fi
exec "$@"
