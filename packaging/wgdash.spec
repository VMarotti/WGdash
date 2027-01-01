Name:           wgdash
Version:        10.1.0
Release:        1%{?dist}
Summary:        Dashboard web per WireGuard (peer, statistiche, mappa, LDAP/FreeIPA)
License:        AGPL-3.0-only AND Unlicense AND MIT AND ISC AND OFL-1.1 AND CC-BY-4.0
URL:            https://github.com/VMarotti/wgdash
Source0:        wgdash-%{version}.tar.gz
BuildArch:      noarch

BuildRequires:  systemd-rpm-macros
BuildRequires:  python3

Requires:       python3 >= 3.9
Requires:       wireguard-tools
Requires:       iproute
Requires:       iputils
Requires:       logrotate
Requires:       curl
Requires:       gawk
Requires:       ca-certificates
Requires:       tar
Requires:       gzip
Requires(pre):  shadow-utils
Requires(pre):  util-linux
Requires(pre):  tar
Requires(pre):  gzip
Requires(post): coreutils
%{?systemd_requires}
# mappa e geolocalizzazione degli endpoint (EPEL): senza, la dashboard funziona ma la mappa resta vuota
Recommends:     python3-maxminddb

%description
wgdash e' una dashboard web per un server WireGuard: gestione dei dispositivi
(peer) con chiavi generate nel browser, QR, statistiche di traffico e qualita',
mappa degli endpoint, registro delle modifiche, utenti locali o LDAP/FreeIPA,
copie su NAS, registro verso syslog e token di sola lettura per altri programmi.
La parte web gira come utente non privilegiato; solo l'helper (root) modifica
wg0.conf, su richieste validate.

Il pacchetto non tocca mai /etc/wireguard, wg-quick@wg0 ne' il firewall.
Su un server nuovo lancia wgdash-setup. Una vecchia installazione fatta con
l'installer .sh (/opt/wgdash) viene presa in carico senza perdere dati.

%prep
%setup -q -n wgdash

%build
# niente da compilare: Python puro

%install
install -d -m 755 %{buildroot}%{_datadir}/wgdash
cp -a app.py wgdash-helper wgdash-names wgdash-passwd wgdash-client-update wgdash-geoip-update wgdash-setup wgdash-check \
      checkmk-wgdash static tools README.md README.en.md SICUREZZA.md VERSION places.json lingua_en.json %{buildroot}%{_datadir}/wgdash/
find %{buildroot}%{_datadir}/wgdash -name '__pycache__' -prune -exec rm -rf {} +
rm -f %{buildroot}%{_datadir}/wgdash/tools/wgdash-audit.logrotate
chmod 755 %{buildroot}%{_datadir}/wgdash/wgdash-helper %{buildroot}%{_datadir}/wgdash/checkmk-wgdash \
          %{buildroot}%{_datadir}/wgdash/tools/reset-peers.sh
chmod 755 %{buildroot}%{_datadir}/wgdash/app.py %{buildroot}%{_datadir}/wgdash/tools/*.py
install -d -m 755 %{buildroot}%{_sbindir}
# i comandi stanno accanto al programma (gli strumenti di test li cercano li') e in /usr/sbin come collegamenti
for f in wgdash-names wgdash-passwd wgdash-client-update wgdash-geoip-update wgdash-setup wgdash-check; do
  chmod 755 %{buildroot}%{_datadir}/wgdash/$f
  ln -s ../share/wgdash/$f %{buildroot}%{_sbindir}/$f
done
install -d -m 755 %{buildroot}%{_unitdir}
install -m 644 systemd/wgdash.service systemd/wgdash-helper.service %{buildroot}%{_unitdir}/
install -d -m 755 %{buildroot}%{_sysconfdir}/logrotate.d
install -m 644 tools/wgdash-audit.logrotate %{buildroot}%{_sysconfdir}/logrotate.d/wgdash-audit
install -d -m 750 %{buildroot}%{_sysconfdir}/wgdash
install -d -m 750 %{buildroot}%{_sharedstatedir}/wgdash
install -d -m 750 %{buildroot}%{_sharedstatedir}/wgdash/clients
install -d -m 700 %{buildroot}%{_localstatedir}/backups/wgdash

%pre
getent group wgdash >/dev/null || groupadd --system wgdash
getent passwd wgdash >/dev/null || useradd --system --gid wgdash --no-create-home --home-dir /nonexistent \
  --shell /usr/sbin/nologin --comment "wgdash dashboard" wgdash
# Passaggio dall'installer .sh: prima di toccare qualsiasi file faccio una copia completa e annoto lo stato dei servizi.
# Se la copia non riesce l'installazione si ferma qui e il sistema resta com'era.
ST=%{_localstatedir}/lib/rpm-state/wgdash
rm -rf "$ST"
if [ "$1" -eq 1 ] && [ -f /opt/wgdash/app.py ]; then
  mkdir -p "$ST" && chmod 700 "$ST"
  for u in wgdash-helper wgdash; do
    echo "$u $(systemctl is-active $u 2>/dev/null | head -1) $(systemctl is-enabled $u 2>/dev/null | head -1)" >> "$ST/legacy"
  done
  BK="/root/wgdash-backup-pre-rpm-$(date +%%Y%%m%%d-%%H%%M%%S).tar.gz"
  L=""
  for p in /opt/wgdash /opt/wgdash.old /etc/wgdash /etc/systemd/system/wgdash.service /etc/systemd/system/wgdash-helper.service \
           /etc/systemd/system/wgdash.service.d /etc/systemd/system/wgdash-helper.service.d /usr/local/sbin/wgdash-helper \
           /usr/local/sbin/wgdash-names /usr/local/sbin/wgdash-passwd /etc/logrotate.d/wgdash-audit /root/wgdash-check.sh \
           /var/lib/wgdash-helper /etc/sysctl.d/99-wgdash-forward.conf; do
    [ -e "$p" ] && L="$L $p"
  done
  if ! ( umask 077; tar czf "$BK" $L 2>/dev/null ) || ! tar tzf "$BK" >/dev/null 2>&1; then
    rm -f "$BK"; rm -rf "$ST"
    echo "wgdash: copia di sicurezza della vecchia installazione NON riuscita (spazio in /root?): installazione annullata, nulla e' stato modificato" >&2
    exit 1
  fi
  echo "$BK" > "$ST/backup"
  echo "wgdash: trovata l'installazione fatta con l'installer .sh ($(cat /opt/wgdash/VERSION 2>/dev/null)): copia completa in $BK"
fi
exit 0

%post
# registro delle modifiche: creato se manca, MAI di proprieta' del pacchetto (cosi' la rimozione non lo cancella)
[ -e /var/log/wgdash-audit.log ] || install -m 600 -o root -g root /dev/null /var/log/wgdash-audit.log
# permessi dei file di configurazione esistenti (come faceva l'installer): la password LDAP resta solo di root
for f in ldap.json ldap-ca.pem ldap_seen.json readtoken.json; do
  [ -f "/etc/wgdash/$f" ] && [ ! -L "/etc/wgdash/$f" ] && { chown root:wgdash "/etc/wgdash/$f"; chmod 640 "/etc/wgdash/$f"; }
done
for f in ldap.secret checkmk.json; do
  [ -f "/etc/wgdash/$f" ] && [ ! -L "/etc/wgdash/$f" ] && { chown root:root "/etc/wgdash/$f"; chmod 600 "/etc/wgdash/$f"; }
done
%systemd_post wgdash-helper.service wgdash.service
exit 0

%preun
# solo alla rimozione completa: ferma e disabilita la dashboard (wg-quick@wg0 e l'interfaccia non vengono toccati)
%systemd_preun wgdash.service wgdash-helper.service
exit 0

%postun
# il riavvio dopo un aggiornamento lo fa %%posttrans, in ordine (prima l'helper, poi la dashboard) e con verifica
[ -d /run/systemd/system ] && systemctl daemon-reload >/dev/null 2>&1 || :
exit 0

%posttrans
ST=%{_localstatedir}/lib/rpm-state/wgdash
say() { echo "wgdash: $*"; }
RESTART=""
for u in wgdash-helper wgdash; do systemctl is-active --quiet $u 2>/dev/null && RESTART="$RESTART $u"; done
if [ -f "$ST/legacy" ]; then
  # ---- passaggio dall'installer .sh: metto da parte (non cancello) i vecchi file che coprirebbero quelli del pacchetto
  D=/root/wgdash-pre-rpm; [ -e "$D" ] && D="/root/wgdash-pre-rpm-$(date +%%Y%%m%%d-%%H%%M%%S)"
  mkdir -p "$D/units" "$D/usr-local-sbin" && chmod 700 "$D"
  for f in wgdash.service wgdash-helper.service; do
    for w in /etc/systemd/system/*.wants/$f; do [ -L "$w" ] && rm -f "$w"; done
    [ -e /etc/systemd/system/$f ] && mv -f /etc/systemd/system/$f "$D/units/"
  done
  for f in wgdash-helper wgdash-names wgdash-passwd; do [ -e /usr/local/sbin/$f ] && mv -f /usr/local/sbin/$f "$D/usr-local-sbin/"; done
  [ -d /opt/wgdash ] && mv -f /opt/wgdash "$D/opt-wgdash"
  [ -d /opt/wgdash.old ] && mv -f /opt/wgdash.old "$D/opt-wgdash.old"
  [ -f /root/wgdash-check.sh ] && mv -f /root/wgdash-check.sh "$D/"
  systemctl daemon-reload >/dev/null 2>&1 || :
  RESTART=""
  while read -r u act ena; do
    case "$ena" in enabled) systemctl enable $u.service >/dev/null 2>&1 || say "ATTENZIONE: systemctl enable $u non riuscito";; esac
    [ "$act" = active ] && RESTART="$RESTART $u"
  done < "$ST/legacy"
  say "vecchi file dell'installer .sh spostati in $D (copia completa in $(cat "$ST/backup" 2>/dev/null))"
fi
rm -rf "$ST"
[ -d /run/systemd/system ] && systemctl daemon-reload >/dev/null 2>&1 || :
if [ -n "$RESTART" ]; then
  [ -f /etc/wireguard/wg0.conf ] && %{_sbindir}/wgdash-names >/dev/null 2>&1 || :
  for u in $RESTART; do systemctl restart $u.service >/dev/null 2>&1 || say "ATTENZIONE: riavvio di $u non riuscito"; done
  # verifica: la dashboard deve tornare a rispondere (wg0 non e' mai stata toccata in nessun caso)
  H=$(systemctl show wgdash -p Environment --value 2>/dev/null | tr ' ' '\n' | sed -n 's/^WGDASH_HOST=//p' | tail -1)
  P=$(systemctl show wgdash -p Environment --value 2>/dev/null | tr ' ' '\n' | sed -n 's/^WGDASH_PORT=//p' | tail -1)
  OK=0
  for i in $(seq 1 20); do
    if systemctl is-active --quiet wgdash-helper && systemctl is-active --quiet wgdash && [ -S /run/wgdash/helper.sock ] \
       && [ "$(curl -s -o /dev/null -m 2 -w '%%{http_code}' "http://${H:-127.0.0.1}:${P:-8099}/login.html" 2>/dev/null)" = 200 ]; then OK=1; break; fi
    sleep 1
  done
  if [ "$OK" = 1 ]; then say "$(cat %{_datadir}/wgdash/VERSION) attivo su http://${H:-127.0.0.1}:${P:-8099}/"
  else
    say "ATTENZIONE: la dashboard non risponde. La VPN (wg0) NON e' stata toccata e continua a funzionare."
    say "  diagnosi:  journalctl -u wgdash -u wgdash-helper -n 30 --no-pager"
  fi
elif [ ! -f /etc/wgdash/users.json ]; then
  say "installato. Per configurarlo e avviarlo:  wgdash-setup"
fi
exit 0

%files
%license LICENSE static/vendor/LICENSES.txt static/fonts/OFL.txt
%doc README.md README.en.md SICUREZZA.md
%dir %{_datadir}/wgdash
%{_datadir}/wgdash/app.py
%{_datadir}/wgdash/wgdash-helper
%{_datadir}/wgdash/checkmk-wgdash
%{_datadir}/wgdash/wgdash-names
%{_datadir}/wgdash/wgdash-passwd
%{_datadir}/wgdash/wgdash-client-update
%{_datadir}/wgdash/wgdash-geoip-update
%{_datadir}/wgdash/wgdash-setup
%{_datadir}/wgdash/wgdash-check
%{_datadir}/wgdash/static
%{_datadir}/wgdash/tools
%{_datadir}/wgdash/README.md
%{_datadir}/wgdash/README.en.md
%{_datadir}/wgdash/lingua_en.json
%{_datadir}/wgdash/SICUREZZA.md
%{_datadir}/wgdash/VERSION
%{_datadir}/wgdash/places.json
%{_sbindir}/wgdash-names
%{_sbindir}/wgdash-passwd
%{_sbindir}/wgdash-client-update
%{_sbindir}/wgdash-geoip-update
%{_sbindir}/wgdash-setup
%{_sbindir}/wgdash-check
%{_unitdir}/wgdash.service
%{_unitdir}/wgdash-helper.service
%config(noreplace) %{_sysconfdir}/logrotate.d/wgdash-audit
# solo le cartelle: nessun file di dati appartiene al pacchetto, quindi rimozioni e aggiornamenti non li toccano mai
%dir %attr(0750,root,wgdash) %{_sysconfdir}/wgdash
%dir %attr(0750,wgdash,wgdash) %{_sharedstatedir}/wgdash
%dir %attr(0750,root,wgdash) %{_sharedstatedir}/wgdash/clients
%dir %attr(0700,root,root) %{_localstatedir}/backups/wgdash

%changelog
* Tue Dec 29 2026 VMarotti <248012666+VMarotti@users.noreply.github.com> - 10.1.0-1
- Prima versione pubblica / First public release.
