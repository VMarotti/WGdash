#!/bin/bash
# Rimuove TUTTI i peer da wg0.conf (con backup) e imposta la porta UDP.
# Uso: ./reset-peers.sh [porta]     (default 33123)
set -euo pipefail
PORT="${1:-33123}"
CONF=/etc/wireguard/wg0.conf
[ "$(id -u)" = 0 ] || { echo "Esegui come root."; exit 1; }
BK=/var/backups/wgdash; mkdir -p "$BK"; chmod 700 "$BK"
cp -p "$CONF" "$BK/wg0.conf.prima-reset.$(date +%Y%m%d-%H%M%S)"
# tieni l'intestazione fino al primo blocco [Peer] (anche sospeso)
awk '/^(#~ )?\[Peer\]/{exit} {print}' "$CONF" > /tmp/wg0.new
if grep -q '^ListenPort' /tmp/wg0.new; then sed -i "s/^ListenPort.*/ListenPort = $PORT/" /tmp/wg0.new
else sed -i "/^\[Interface\]/a ListenPort = $PORT" /tmp/wg0.new; fi
install -m 600 /tmp/wg0.new "$CONF"; rm -f /tmp/wg0.new
systemctl restart wg-quick@wg0
wgdash-names
echo "Fatto. Porta UDP: $(wg show wg0 listen-port) - peer rimasti: $(wg show wg0 peers | wc -l)"
