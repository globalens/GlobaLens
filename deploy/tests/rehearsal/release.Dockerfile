# The rehearsal's releases: the node's real images (docker-bake.hcl), each with one more layer.
# The layer trusts the rehearsal's own certificate, because the stack's files stay as they are,
# and makes the releases differ: a new migration, or a worker that cannot start.
ARG POSTGRES
ARG MIGRATE
ARG WORKER
ARG EDGE

FROM ${POSTGRES} AS postgres
LABEL org.opencontainers.image.source=https://github.com/globalens/GlobaLens

FROM ${MIGRATE} AS migrate
LABEL org.opencontainers.image.source=https://github.com/globalens/GlobaLens
COPY migrations/ /usr/share/globalens/db/migrations/

FROM ${WORKER} AS worker
LABEL org.opencontainers.image.source=https://github.com/globalens/GlobaLens
COPY --chmod=644 cert.pem /rehearsal.pem
ENV SSL_CERT_FILE=/rehearsal.pem AWS_CA_BUNDLE=/rehearsal.pem
ARG RELEASE
ENV REHEARSAL_RELEASE=${RELEASE}

# The role guard still runs in this one, so nothing notices before the services start.
FROM worker AS broken-worker
USER root
RUN echo 'raise SystemExit("broken on purpose")' \
    > "$(python -c 'import worker; print(worker.__path__[0])')/__main__.py"
USER 10001:10001

FROM ${EDGE} AS edge
LABEL org.opencontainers.image.source=https://github.com/globalens/GlobaLens

# Everything around the server (world.py). It needs botocore, which the worker image has, and Git.
FROM ${WORKER} AS world
USER root
RUN apt-get update && apt-get install -y --no-install-recommends git \
    && rm -rf /var/lib/apt/lists/*
ENV PYTHONPATH=/repository
ENTRYPOINT ["python", "/repository/deploy/tests/rehearsal/world.py"]
