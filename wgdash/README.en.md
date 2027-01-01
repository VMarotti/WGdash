# wgdash - WireGuard dashboard

This file describes where everything is on the server. You can also download it from the dashboard:
**Settings → Server → “Download the README”**. Permanent copies on the server: `/usr/share/wgdash/README.en.md` (this one)
and `/usr/share/wgdash/README.md` (Italian).

## How it is made

Two systemd services:

| Service | User | What it does |
|---|---|---|
| `wgdash.service` | `wgdash` (no privileges) | web pages and API, listens on `WGDASH_HOST:WGDASH_PORT` |
| `wgdash-helper.service` | `root` | the only one that touches `wg0.conf` and `wg`: it receives requests from the dashboard over a Unix socket, validates them again and runs them |

The dashboard cannot read the private key of the server, nor change the peers by itself.

## Where the files are

| Path | Content |
|---|---|
| `/usr/share/wgdash/` | the program (RPM package `wgdash`): `app.py`, `wgdash-helper`, the commands, `static/` (pages, the English ones in `static/en/`), `lingua_en.json` (English messages), `tools/`, this README, `SICUREZZA.md`, `VERSION` |
| `/usr/sbin/` | links to the commands: `wgdash-setup`, `wgdash-check`, `wgdash-passwd`, `wgdash-names`, `wgdash-client-update`, `wgdash-geoip-update` |
| `/usr/lib/systemd/system/wgdash.service`, `wgdash-helper.service` | the units (do not change them: an update rewrites them) |
| `/etc/systemd/system/wgdash.service.d/override.conf` | **address, port and interface of the dashboard** (it survives updates) |
| `/etc/wireguard/wg0.conf` | WireGuard configuration: see “Where the keys are” |
| `/etc/wgdash/users.json` | users of the dashboard (only scrypt hashes of the passwords), `root:wgdash` 0640 |
| `/etc/wgdash/ldap.json` | LDAP/FreeIPA sign-in settings (server, DN, group, emergency user; **no password**), `root:wgdash` 0640 |
| `/etc/wgdash/ldap.secret` | password of the LDAP search account, **only `root` 0600** (the dashboard never reads it and the GUI does not show it) |
| `/etc/wgdash/ldap-ca.pem` | certificate of the CA that signed the LDAP server certificate (public) |
| `/etc/wgdash/ldap_seen.json` | last sign-in seen for every LDAP user (only for the list in Account) |
| `/etc/wgdash/offsite.json` | settings of the copies to the NAS and of the log sent to syslog (folder, how many copies, syslog server; **no secret**), `root` 0644 |
| `/etc/wgdash/checkmk.json` | connection to Checkmk for the temperature (address, automation user and secret), **only `root` 0600**; it exists only if you set it up |
| `/etc/wgdash/settings.json` | dashboard settings (public endpoint, DNS, AllowedIPs of the clients...) |
| `/etc/wgdash/peers.json` | generated list public key → name and IP (no secret) |
| `/var/lib/wgdash/` | traffic history, geolocation database, history of the rings (`system.json`), operators and places per day (`nets.json`), speed tests (`speed.json`), apps and sites sent by Sondanet (`uso.json`), sessions of every device (`sessions.json`) |
| `/var/lib/wgdash/clients/` | **installers of the WireGuard clients** published in the sign-in page |
| `/var/lib/wgdash-helper/vpn.json` | state of the switch “interface on/off” |
| `/var/backups/wgdash/` | copies of `wg0.conf` made before every change (0700 root) |
| `/var/log/wgdash-audit.log` | log of all the changes (who, what, when; no secret) |
| `/run/wgdash/helper.sock` | socket between dashboard and helper |
| `/usr/sbin/wgdash-check` | status check of the installation (read-only) |
| `/root/wgdash-backup-*.tar.gz` | copies made before moving from the `.sh` installer to the RPM package (and from the old installers) |
| `/root/wgdash-pre-rpm/` | the old `.sh` installation set aside by the RPM package (it can be deleted after the checks) |
| `/etc/sysctl.d/99-wgdash-forward.conf` | IPv4 forwarding (only if it was created by `wgdash-setup` or the old installer) |

## Where the keys are

- **Private key of the server**: only in `/etc/wireguard/wg0.conf` (line `PrivateKey`), `root` 0600. The dashboard shows only
  the public key.
- **Preshared keys (PSK) and public keys of the devices**: in `/etc/wireguard/wg0.conf`, in the `[Peer]` blocks.
- **Private keys of the devices**: they are NOT on the server. They are generated in the browser when you create the device, end up
  in the QR code or in the `.conf` file and are destroyed when you close the window.
- **The backups** in `/var/backups/wgdash/` contain the same keys as `wg0.conf`: delete them after a key rotation.
- **Dashboard passwords**: only as hashes in `/etc/wgdash/users.json`. With LDAP sign-in the passwords of the users stay in the
  directory: the dashboard passes them to the LDAP server and does not save them.
- **Password of the LDAP search account**: in clear text in `/etc/wgdash/ldap.secret` (`root` 0600): it is needed to connect to the
  directory, so it cannot be a hash. Use a read-only account created for this purpose.

## Installers of the WireGuard clients (sign-in page)

The sign-in page shows the downloads of the clients found in `/var/lib/wgdash/clients/`
(allowed extensions: `.msi .exe .apk .dmg .pkg .deb .zip`, 200 MB at most, names with only `A-Z a-z 0-9 . _ -`).

```bash
wgdash-client-update                     # downloads the latest Windows client (MSI) from download.wireguard.com
wgdash-client-update /root/FILE.msi      # publishes a file you already downloaded (more than one file is fine)
wgdash-client-update --list              # lists what is published
wgdash-client-update --remove FILE.msi   # removes a file
```

By hand: copy the file to `/var/lib/wgdash/clients/` and set `chown root:wgdash FILE` and `chmod 640 FILE`.
The server does not have to reach the Internet: you can download the file on your PC and copy it over.

## Useful commands

```bash
wgdash-passwd NAME            # creates the user or changes the password (it asks for the password, which does not stay in the history)
wgdash-passwd --list          # lists the users
wgdash-passwd --delete NAME   # deletes a user
wgdash-passwd --ldap-status   # is LDAP sign-in on? which is the local emergency user?
wgdash-passwd --ldap-off      # TURNS OFF LDAP sign-in (recovery): the local users are valid again
wgdash-geoip-update           # downloads the geolocation databases (DB-IP Lite)
wgdash-check                  # status check
systemctl status wgdash wgdash-helper
journalctl -u wgdash -u wgdash-helper -n 50 --no-pager
```

The commands and the system logs are in Italian only.

## Language (v10.1)

- The choice **Italiano / English** is at the bottom of the menu (on the phone, in the menu “More”), in the sign-in page and in the
  quick search (Ctrl K). It applies to the browser you are using: the others do not change. The starting language is Italian.
- The whole interface is translated: pages, notices, error messages, CSV files, this document and the fixed words of the Log.
- Nothing changes on the server: names, notes, settings, history and the file `/var/log/wgdash-audit.log` stay as they are, and the
  log is always written in Italian. For this reason the search in the Log looks for the words written in the file.
- To unlock the server settings the English page asks for the word `UNLOCK`, to rotate the key `ROTATE`; the Italian ones
  (`SBLOCCO` and `RUOTA`) are always accepted too.
- The answers for other programs (`/api/v1/...`, Checkmk, sondanet) are always in Italian, the same as before.
- The choice is in the cookie `wgdash-lang`. Earlier versions ignore it: going back with `dnf downgrade` loses nothing.

## LDAP / FreeIPA sign-in

You set it up in **Settings → Sign-in** (server, Base DN, authorised group, search account, CA, emergency user) and test it with the
button “Test the configuration”.

- Only the directory users who belong to the **authorised group** can enter; they are all administrators.
- With LDAP on the **local users are abolished**: only the **local emergency user** stays (you choose it among the existing local
  users), to be used if the directory does not respond. The other users stay in the file but cannot enter; if you turn LDAP off they
  are valid again.
- The connection is always encrypted: `ldaps://` or `ldap://` with StartTLS. The server certificate and the host name are always
  verified; with FreeIPA paste the CA (`/etc/ipa/ca.crt`). There is no option to ignore certificate errors.
- To **turn on** LDAP a successful test with a user of the group is needed, otherwise nothing is saved (no lockout). On confirmation
  the sessions of the local users (except the emergency one) are closed.
- LDAP sessions last 4 hours at most and every change asks for the password again (verified on the directory, group membership
  included): whoever leaves the group can no longer change anything.
- Search account recommended for FreeIPA: a read-only system account (`cn=sysaccounts,cn=etc,...`), allowed to read `uid` and
  `memberOf` of the users and `member` of the group.
- The users are managed in the directory: the Account page shows a read-only list (members of the group and last sign-in). The LDAP
  user name must have only letters, numbers, `.` `_` `-`.
- **Recovery if you get locked out**: as root, `wgdash-passwd --ldap-off`.
- Test without a real directory: `tools/ldap_testserver.py` (fake LDAP server with TLS) and `tools/pentest_ldap.py`.

## Copies to the NAS and log via syslog (v8.5)

From **Settings → Copies and log** (the confirmation password is needed):

- **Copy of `wg0.conf` to the NAS.** You enter a folder of the NAS already **mounted on the server** (NFS or SMB, for example
  `/mnt/nas/config/wgdash`). Every 20 seconds the helper compares `wg0.conf` with the last copy and, if it changed, saves a new one
  (`wg0.conf.<host-name>.YYYYMMDD-HHMMSS`, permissions 0600). The latest N copies are kept (5-365, default 30); several servers can use
  the same folder because the host name is in the file name. The folder must be on a network mount: if the NAS is not mounted the copy
  does not start (and the page says so), so it never ends up on the local disk. “Test the folder” writes and deletes a test file;
  “Copy now” forces a copy. If the NAS does not respond the helper tries again every 2 minutes without blocking.
- **Log via syslog.** Every line of the change log (sign-ins and failed sign-ins too) is sent in real time to a syslog server (UDP or
  TCP, facility `local0`, classic format accepted by rsyslog/syslog-ng/Checkmk). The local log stays. With UDP there is no
  confirmation of receipt.
- **Warning:** `wg0.conf` contains the private key of the server and the preshared keys: limit access to the folder of the NAS. If the
  NAS uses “root squash” the 0600 permissions may be ignored: the protection is the one of the folder.

## Automatic sign-out for inactivity (v8.5.1)

In **Settings → Sign-in → Automatic sign-out** you choose after how long without use the session closes (5, 15, 30 minutes, 1, 2, 4, 8
or 12 hours; default **1 hour**). Only real use counts (clicks, keys, taps, mouse movement): the automatic update of the pages does not
keep the session alive. One minute before, a discreet notice appears with “Stay signed in”. The change applies at once to all open
sessions, LDAP users and emergency user included (for LDAP users the absolute limit of 4 hours also applies). The sign-outs for
inactivity are in the log (`idle_logout`).

## Device names for other programs (v8.5.2)

A monitoring program (for example a network probe) can read **name, VPN address and suspended state** of the devices with a read-only
token. You create it in **Settings > Other programs**: choose from which addresses it is accepted (recommended: only the IP of the
program), confirm with the password and copy the token, which is shown only once. The program asks for `GET /api/v1/peer-names` with the
header `Authorization: Bearer <token>` and receives `{"peers": [{"name": "...", "ip": "10.0.0.2", "suspended": false}], "generated": <time>}`.
The token opens no other page or API and allows no changes; there is only one (creating a new one replaces the old one) and it is
revoked from the same page. Only its SHA-256 fingerprint stays on the server, in `/etc/wgdash/readtoken.json`.

## Link to Sondanet (v9.1)

In **Settings > Other programs > Link to Sondanet** you write the address of Sondanet as you open it in the browser (for example
`https://192.168.1.20:8443`) and save it with the password. From then on every device page has the button **Open Sondanet**, which opens
in another tab the Sondanet search already filtered on that device, last 24 hours (Sondanet 5.7 or later). It is also in the side panel
and, for several devices together, in the list. Empty field = no button. The other way round, `host.html?ip=10.0.0.2` opens here the
device with that VPN address: it is the link used by Sondanet (5.4 or later). Each program asks for its own sign-in; after signing in
you land on the page you asked for. The address is in `/etc/wgdash/settings.json` (`sondanet_url`).

## History, log and power failures (v9.2)

- Configuration, settings and history are flushed to disk (`fsync`) before replacing the previous file: after a sudden power-off you
  find either the old version or the new one, never an empty file.
- Once a day the history is copied to `/var/lib/wgdash/history.json.ieri`. If `history.json` cannot be read, the dashboard sets it aside
  as `history.json.rovinato` and starts again from the copy.
- The **Log** page also shows the months archived by logrotate (`wgdash-audit.log.1`, `.2.gz`, ...) and the CSV contains all the entries
  found, not only the first page.
- VPN turned off for a time: if turning it back on fails when the time is up, it tries again every 5 seconds until `wg0` restarts.

## Rings, speed, apps and sites (v9.3)

- **Rings.** Overview, Statistics and wall mode show processor, memory and disk of this server, read from `/proc`, with the curve of the
  last 24 hours (`system.json`, one value per minute).
- **Temperature, from Checkmk.** A virtual machine cannot see the processor sensors: the temperature is the one of the Proxmox node the
  server is running on, read from Checkmk (nothing to install on the nodes). In Checkmk you need an automation user with the role
  *Guest user*; in **Settings > Other programs > Node temperature, from Checkmk** you write the address with the name of the site (for
  example `http://192.168.1.30/monitoring`), user and secret. It is saved only if the reading works. The node is found from the service
  *Proxmox VE VM Info*, so it follows the machine when it migrates. One reading per minute; without a connection the ring just says so.
- **Speed.** The page measures latency, download and upload between the device you open it from and this server, inside the tunnel.
  *Light* uses at most 30 MB, *Full* 300 MB. One test at a time. The latest 60 results of every device are kept. Away from home the
  download cannot be faster than the home line uploads.
- **Apps and sites.** With Sondanet 5.6 or later the device page shows a pie with the apps used most in the last 24 hours and 7 days.
  Sondanet sends them every 10 minutes with the same token it uses for the names (`POST /api/v1/uso`). Every upload replaces the previous
  one completely; at most 100 devices and 256 KB. After one hour the page says that the data is old, after 48 hours it hides it.
- **Periods.** All the pies follow the chosen period (24 hours, 7 days, 30 days, all) and change at once.

## The dashboard (v10.0)

WGDASH tells **who is connected and how they are doing**; what a device did on the network is told by Sondanet, one click away.

- **Overview**, on a single screen: at the top the things that need attention, which appear only when there are any (packets lost,
  server at its limit, connection from a new country); the 3D map or the Orbit, with who is connected now next to it; below, the chart
  *Over time* (one line for the download and one for the upload of the whole VPN, over 24 hours, 7 or 30 days) or *Connected* (one line
  per device, lit when it was there), the pie and the rings of the server. Click a device to open it on the side.
- **Devices.** Filters with the count (connected, not connected, suspended, needs attention, idle for 30 days), search with the latest
  eight words used, columns, order and groups of your choice. By selecting several rows (Shift works too) you suspend, resume, remove or
  search them together in Sondanet. These choices stay in the browser, not on the server.
- **Side panel.** The information you need and the actions used most; up and down arrows to move to the next device, Esc to close. The
  address of the page remembers it, so it can be saved or sent. Ctrl and click opens the full page instead.
- **Device page** in four parts: Summary, Sessions, Quality, Configuration.
- **Sessions** (`sessions.json`). For every device: start, length, from where, operator, traffic, network changes. The latest 500, with
  CSV (`GET /api/sessions.csv?id=`, without `id` all the devices). WireGuard has no real sign-in or sign-out: a session ends when the
  device has been silent for more than 15 minutes.
- **Colours.** Midnight blue and graphite; green only means “connected”. The light and dark themes follow the computer or your choice.

## Position and maps (v8.8 - v9.0)

- **3D map**: Italy seen from the satellite, with the real relief. The server is fixed in **Rome** (to move it: `WGDASH_HOME_LAT`,
  `WGDASH_HOME_LON`, `WGDASH_HOME_NAME` in the drop-in of `wgdash.service`). If a device connects **from abroad** the view switches to the
  world by itself, with day and night of that moment. It needs WebGL 2 (all recent browsers); without it the Orbit opens. The images are
  in the package: the browser downloads nothing from the Internet.
- **Position.** The IP address tells the operator, not where the phone is: that is why the map can be hundreds of kilometres off. A
  position taken from the IP is drawn as a dashed circle (“near ...”). For the real one the phone sends it by itself with the free app
  **OwnTracks** (iPhone and Android): in the device page, under Configuration, open “Position from the phone” and scan the code. By hand:
  HTTP mode, address `http://SERVER-IP:8099/api/v1/posizione`. Only the latest position is kept (`/var/lib/wgdash/positions.json`), it is
  valid for 12 hours and is deleted with “Forget the phone's position”.
- Any program that sends `POST` with `Content-Type: application/json` and `{"lat": 41.9028, "lon": 12.4964, "acc": 15}` works too.
- The image of a device depends on its **name**, then on its note: iPhone, Galaxy/Android, iPad/tablet, MacBook/notebook, PC, NAS,
  router, TV, Raspberry/mini PC. To change it just rename the device.
- **Country never seen before.** A notice for 24 hours if a device connects from a country that is new for it.
- **Wall mode**: button “Wall mode” or address `/?parete`. It keeps the session alive up to its maximum length.

## Updating of the statistics

The dashboard samples WireGuard **every second** (variable `WGDASH_INTERVAL`, default 1) and the statistics pages update **every half
second**. The update stops when the tab is hidden and starts again as soon as you come back. The charts keep 24 hours of history. The
browser receives only **what changed**, not the whole state every time.

## Changing address or port of the dashboard

With a drop-in (do not change the units): `systemctl edit wgdash` and write

```ini
[Service]
Environment=WGDASH_HOST=127.0.0.1
Environment=WGDASH_PORT=8099
```

then `systemctl restart wgdash`. If you put it behind HTTPS (Nginx) also add `Environment=WGDASH_SECURE_COOKIE=1` and
`Environment=WGDASH_TRUSTED_PROXIES=<IP of Nginx>`. Other optional variables: `WGDASH_ALLOWED_HOSTS`, `WGDASH_SESSION_HOURS`,
`WGDASH_MAX_FAILS`, `WGDASH_UNLOCK_SECONDS` (how long the unlock lasts, for the helper).

## Rules on the WireGuard server

- As long as there are no devices you can freely change endpoint, port, MTU, keepalive, network and key.
- From the first device on these settings are **locked**. To change them (except the network) you need the protected unlock: password +
  the word `UNLOCK`, valid for a few minutes and for a single change.
- The **VPN network** can be changed only with zero devices. You enter the network (e.g. `10.0.0.0/24`): the server automatically takes the
  first usable address (`10.0.0.1`).
- The number of devices is limited by the network: total addresses minus network, broadcast and server (`/24` = 253, `/28` = 13, `/30` = 1).

## Updating, going back, uninstalling

- **Install** (new server): `dnf install ./wgdash-VERSION.noarch.rpm`, then `wgdash-setup` (first user, address and port, WireGuard if
  missing, firewall, start). The package alone does not start anything on a new server.
- **Update**: `dnf upgrade ./wgdash-VERSION.noarch.rpm`. It keeps users, history, settings, address and port of the dashboard and never
  changes `wg0.conf` or the interface `wg0`: only `wgdash-helper` and `wgdash` are restarted.
- **From the `.sh` installer to the RPM package**: `dnf install ./wgdash-VERSION.noarch.rpm`. The package recognises the old installation in
  `/opt/wgdash`, makes a copy of it in `/root/wgdash-backup-pre-rpm-*.tar.gz`, moves the old files to `/root/wgdash-pre-rpm/`, enables the
  units of the package and restarts the dashboard. `wg0` is not touched.
- **Go back** to an earlier RPM version: `dnf downgrade ./wgdash-OLD.noarch.rpm`. Data and settings stay.
- **Go back to the `.sh` installer**: `dnf remove wgdash`, then run the previous `.sh` installer: it finds users and settings again
  (removing the package never deletes `/etc/wgdash`, `/var/lib/wgdash`, the log and `wg0.conf`).
- **Uninstall**: `dnf remove wgdash` stops and removes only the dashboard. `/etc/wgdash`, `/var/lib/wgdash`, `/var/lib/wgdash-helper`,
  `/var/backups/wgdash`, `/var/log/wgdash-audit.log`, the drop-in in `/etc/systemd/system/wgdash.service.d/` and the user `wgdash` stay:
  delete them by hand if you no longer need them. WireGuard and `wg0.conf` are not touched.
- **Check**: `wgdash-check` (read-only) checks services, files of the package (`rpm -V`), permissions and leftovers.

For the security model and the tests that were run see `/usr/share/wgdash/SICUREZZA.md` (in Italian).
