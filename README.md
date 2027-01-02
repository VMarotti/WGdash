<p align="center"><img src="wgdash/static/logo.svg" width="72" alt=""></p>
<h1 align="center">wgdash</h1>
<p align="center"><b>A fast, good-looking web dashboard for your WireGuard server.</b><br>
Una dashboard web veloce e curata per il tuo server WireGuard.</p>
<p align="center"><a href="#english">English</a> · <a href="#italiano">Italiano</a></p>

![Overview: 3D map, connected devices, traffic](docs/overview.webp)

<sub>All screenshots show made-up data. / Le schermate contengono solo dati inventati.</sub>

---

## English

wgdash shows **who is connected to your VPN and how well it is doing**, and lets you manage devices from the browser.
It runs on the WireGuard server itself: plain Python standard library, no framework, no Node, no container, no cloud service.

### What it does

- **Devices**: add, rename, suspend, remove. Keys are generated **in your browser**: the private key of a device never reaches the server. QR code for phones, `.conf` file for everything else.
- **Overview**: a 3D satellite map (or an "orbit" view) with live traffic, who is connected now, 24 hour, 7 and 30 day charts, CPU, memory and disk of the server. There is a full-screen mode for a wall display.
- **Every device**: sessions, latency and packet loss, traffic, networks it connected from, a calendar of when it was online, CSV export.
- **Speed test** inside the tunnel, between the device you are using and the server.
- **Access**: local users or **LDAP / FreeIPA** with an authorised group and an emergency local account.
- **Safety nets**: a backup of `wg0.conf` before every change, copies to a NAS, a change log that can also go to syslog.
- **Optional extras**: real phone position through OwnTracks, server temperature read from Checkmk, read-only token for other programs.
- Italian and English interface, light and dark theme, made for desktop and phone.

| Devices | One device | Phone |
|---|---|---|
| ![Devices](docs/devices.webp) | ![Device page](docs/device.webp) | <img src="docs/phone.webp" width="220" alt="Phone"> |

### Try it without installing anything

You need Python 3.9 or later and the `wg` command (package `wireguard-tools`). No interface is created and nothing on the system is changed.

```bash
git clone https://github.com/VMarotti/WGdash.git && cd WGdash
python3 demo/demo.py 8099
```

Then open `http://127.0.0.1:8099` and sign in as `admin` with password `password-di-prova-123`. English is at the bottom of the menu.

### Install

wgdash is packaged as an RPM for **AlmaLinux 10**. Other systems are not supported or tested.
Download the RPM from [Releases](https://github.com/VMarotti/WGdash/releases), copy it to the server and install it there as root:

```bash
dnf install epel-release                          # on the server; EPEL provides python3-maxminddb, used by the map
dnf install ./wgdash-10.1.1-1.el10.noarch.rpm
wgdash-setup                                      # first user, address and port, WireGuard if missing, firewall
wgdash-geoip-update                               # optional: DB-IP Lite databases, for places on the map
```

The package never touches an existing `wg0.conf`. The dashboard listens on port 8099 over **plain HTTP**: keep it on your LAN or inside the VPN,
and put an HTTPS reverse proxy in front of it if you need more. The map puts the server in Rome by default: set
`WGDASH_HOME_LAT`, `WGDASH_HOME_LON` and `WGDASH_HOME_NAME` with `systemctl edit wgdash`.

To build the package yourself (needs Docker): `bash packaging/build.sh`, the RPM ends up in `dist/`.
The full manual is [wgdash/README.en.md](wgdash/README.en.md).

### Security

Two processes: the web part runs as an unprivileged user and cannot read the server's private key; only a small root helper edits
`wg0.conf`, and it validates every request again. Changes ask for your password. Strict CSP, scrypt password hashes, lockout after
repeated failures. The model is described in [wgdash/SICUREZZA.md](wgdash/SICUREZZA.md) (Italian), and the test tools (penetration test, LDAP test,
helper fuzzing) are in [`tests`](tests). Nobody outside the project has audited the code.

### Good to know

- Comments and documentation in the code are in Italian. The English pages are generated from the Italian ones with [`lingua`](lingua).
- [Sondanet](https://github.com/VMarotti/Sondanet), named in some settings, is a separate network probe by the same author. wgdash does not need it.
- WireGuard is a registered trademark of Jason A. Donenfeld. This project is not affiliated with or endorsed by the WireGuard project.

---

## Italiano

wgdash mostra **chi è collegato alla tua VPN e come sta andando**, e permette di gestire i dispositivi dal browser.
Gira direttamente sul server WireGuard: solo la libreria standard di Python, senza framework, Node, container o servizi cloud.

### Cosa fa

- **Dispositivi**: si aggiungono, rinominano, sospendono, eliminano. Le chiavi nascono **nel browser**: la chiave privata di un dispositivo non arriva mai al server. Codice QR per i telefoni, file `.conf` per tutto il resto.
- **Panoramica**: mappa satellitare 3D (o vista "orbita") con il traffico dal vivo, chi è collegato adesso, grafici di 24 ore, 7 e 30 giorni, processore, memoria e disco del server. C'è anche la modalità a tutto schermo per un monitor a parete.
- **Ogni dispositivo**: sessioni, latenza e pacchetti persi, traffico, reti da cui si è collegato, calendario delle presenze, esportazione CSV.
- **Prova di velocità** dentro il tunnel, tra il dispositivo che stai usando e il server.
- **Accesso**: utenti locali oppure **LDAP / FreeIPA**, con gruppo autorizzato e utente locale di emergenza.
- **Reti di sicurezza**: copia di `wg0.conf` prima di ogni modifica, copie su NAS, registro delle modifiche che può andare anche a un syslog.
- **Extra facoltativi**: posizione vera del telefono con OwnTracks, temperatura del server letta da Checkmk, token di sola lettura per altri programmi.
- Interfaccia in italiano e in inglese, tema chiaro e scuro, pensata per computer e telefono.

### Provarla senza installare niente

Servono Python 3.9 o successivo e il comando `wg` (pacchetto `wireguard-tools`). Non viene creata nessuna interfaccia e il sistema non viene modificato.

```bash
git clone https://github.com/VMarotti/WGdash.git && cd WGdash
python3 demo/demo.py 8099
```

Poi apri `http://127.0.0.1:8099` ed entra come `admin` con password `password-di-prova-123`.

### Installazione

wgdash è un pacchetto RPM per **AlmaLinux 10**. Gli altri sistemi non sono supportati né provati.
Scarica l'RPM dalle [Release](https://github.com/VMarotti/WGdash/releases), copialo sul server e installalo lì da root:

```bash
dnf install epel-release                          # sul server; da EPEL arriva python3-maxminddb, usato dalla mappa
dnf install ./wgdash-10.1.1-1.el10.noarch.rpm
wgdash-setup                                      # primo utente, indirizzo e porta, WireGuard se manca, firewall
wgdash-geoip-update                               # facoltativo: database DB-IP Lite, per i luoghi sulla mappa
```

Il pacchetto non tocca mai un `wg0.conf` esistente. La dashboard ascolta sulla porta 8099 in **HTTP semplice**: tienila nella rete locale o dentro la VPN,
e mettile davanti un proxy HTTPS se ti serve altro. La mappa mette il server a Roma: per spostarlo imposta
`WGDASH_HOME_LAT`, `WGDASH_HOME_LON` e `WGDASH_HOME_NAME` con `systemctl edit wgdash`.

Per costruire il pacchetto da solo (serve Docker): `bash packaging/build.sh`, l'RPM finisce in `dist/`.
Il manuale completo è [wgdash/README.md](wgdash/README.md).

### Sicurezza

Due processi: la parte web gira come utente senza privilegi e non può leggere la chiave privata del server; solo un piccolo helper di root modifica
`wg0.conf`, e ricontrolla ogni richiesta. Le modifiche chiedono la password. CSP rigida, password salvate come hash scrypt, blocco dopo troppi
tentativi. Il modello è descritto in [wgdash/SICUREZZA.md](wgdash/SICUREZZA.md), gli strumenti di prova (penetration test, prove LDAP, fuzzing
dell'helper) sono in [`tests`](tests). Il codice non è stato verificato da nessuno di esterno al progetto.

### Da sapere

- Le pagine inglesi si generano da quelle italiane con [`lingua`](lingua).
- [Sondanet](https://github.com/VMarotti/Sondanet), nominata in alcune impostazioni, è una sonda di rete separata dello stesso autore. wgdash funziona anche senza.
- WireGuard è un marchio registrato di Jason A. Donenfeld. Questo progetto non è affiliato al progetto WireGuard né approvato da esso.

---

## License / Licenza

Copyright (C) 2026 VMarotti. [GNU Affero General Public License v3.0](LICENSE) only (`AGPL-3.0-only`).

Third-party fonts, libraries, images and place names keep their own licenses / i caratteri, le librerie, le immagini e i nomi dei luoghi di terzi
mantengono la propria licenza: [LICENSES.txt](wgdash/static/vendor/LICENSES.txt). Contains modified Copernicus Sentinel data (2021) processed by the
ESA WorldCover consortium (CC BY 4.0), GeoNames (CC BY 4.0), NASA Earth Observatory, Natural Earth.
