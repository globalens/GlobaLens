# The rehearsal's server: Debian 13 as a provider hands it over, with systemd as its first process
# and SSH open. No Docker, no Git and no repository: the first boot has to bring those.
FROM debian:trixie-20261104-slim@sha256:a72b4433de1cf7d6bae0c4cee74d0547f58601a643b3375f070c51600d63b6b2
RUN apt-get update \
    && apt-get install -y --no-install-recommends \
        ca-certificates dbus iproute2 nftables openssh-server python3 systemd systemd-sysv \
    && rm -rf /var/lib/apt/lists/* /usr/sbin/policy-rc.d
# policy-rc.d is how a container image keeps packages from starting services. A server has none.
ENV container=docker
STOPSIGNAL SIGRTMIN+3
CMD ["/usr/sbin/init"]
