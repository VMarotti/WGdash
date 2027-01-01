# Ambiente per costruire l'RPM / environment used to build the RPM (see build.sh)
FROM almalinux:10
RUN dnf install -y -q rpm-build systemd-rpm-macros python3 findutils tar gzip && dnf clean all
