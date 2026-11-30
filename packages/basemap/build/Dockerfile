# The basemap job's tools (P1 task 18, docs/adr/0021-basemap-build-tools.md):
#   - pmtiles (go-pmtiles 1.31.2) extracts the world to zoom 6 from a Protomaps daily build;
#   - tippecanoe 2.79.0 tiles the Natural Earth country and ADM1 polygons.
#
# Built and run as linux/amd64 everywhere, under Docker's emulation on Apple silicon. tippecanoe
# does floating-point work, and the same source compiled for another architecture can round
# differently, so one architecture is what makes a rebuild give the same bytes. A file's name is
# its hash, so the same bytes mean the same name wherever it was built.
#
#   docker build --platform linux/amd64 -t globalens-basemap-tools packages/basemap/build
#
# build.sh runs it with the caller's user ID, so the files it writes belong to the caller.

# go-pmtiles as Protomaps' own CI builds it: a static binary in a distroless image.
FROM ghcr.io/protomaps/go-pmtiles:v1.31.2@sha256:06574f01f55a78f78f887bc7ebf729a5c093c0d6e17d9876300cfcb0758b59d3 AS pmtiles

# buildpack-deps already has gcc, g++, make and the sqlite and zlib headers that tippecanoe
# needs, so nothing is installed here: the digest fixes every package version.
FROM buildpack-deps:trixie@sha256:086433f3c4cca3435eba355f585f55d593751a35c865745d88ce97e7258e3fc9

# The release tarball GitHub serves for the tag (commit 68ab8dcc229f95b8b25877697d5e8d66783af503),
# checked against the SHA-256 recorded when it was pinned.
ARG TIPPECANOE_VERSION=2.79.0
ARG TIPPECANOE_SHA256=b0fd9df49b6efc988288ea48774822c6de19eb48428017f27ee0b3b01d44f05d
RUN set -eux; \
    curl -fsSL -o /tmp/tippecanoe.tar.gz \
      "https://github.com/felt/tippecanoe/archive/refs/tags/${TIPPECANOE_VERSION}.tar.gz"; \
    echo "${TIPPECANOE_SHA256}  /tmp/tippecanoe.tar.gz" | sha256sum -c -; \
    mkdir /tmp/tippecanoe; \
    tar -xzf /tmp/tippecanoe.tar.gz -C /tmp/tippecanoe --strip-components=1; \
    make -C /tmp/tippecanoe -j"$(nproc)" tippecanoe tippecanoe-decode; \
    install -m 0755 /tmp/tippecanoe/tippecanoe /tmp/tippecanoe/tippecanoe-decode /usr/local/bin/; \
    rm -rf /tmp/tippecanoe /tmp/tippecanoe.tar.gz; \
    tippecanoe --version

COPY --from=pmtiles /go-pmtiles /usr/local/bin/pmtiles
RUN pmtiles version

WORKDIR /work
