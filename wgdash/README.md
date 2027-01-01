# wgdash - dashboard WireGuard

Questo file descrive dove si trova ogni cosa sul server. Si scarica anche dalla dashboard:
**Impostazioni → Server → «Scarica il README»**. Copia permanente sul server: `/usr/share/wgdash/README.md`
e `/usr/share/doc/wgdash/README.md`.

## Come e' fatto

Due servizi systemd:

| Servizio | Utente | Cosa fa |
|---|---|---|
| `wgdash.service` | `wgdash` (senza privilegi) | pagine web e API, ascolta su `WGDASH_HOST:WGDASH_PORT` |
| `wgdash-helper.service` | `root` | unico a toccare `wg0.conf` e `wg`: riceve richieste dalla dashboard su un socket Unix, le rivalida e le esegue |

La dashboard non puo' leggere la chiave privata del server ne' modificare i peer da sola.

## Dove stanno i file

| Percorso | Contenuto |
|---|---|
| `/usr/share/wgdash/` | il programma (pacchetto RPM `wgdash`): `app.py`, `wgdash-helper`, i comandi, `static/` (pagine; in `static/en/` quelle in inglese), `lingua_en.json` (messaggi del server in inglese), `tools/`, questo README e `README.en.md`, `SICUREZZA.md`, `VERSION` |
| `/usr/sbin/` | collegamenti ai comandi: `wgdash-setup`, `wgdash-check`, `wgdash-passwd`, `wgdash-names`, `wgdash-client-update`, `wgdash-geoip-update` |
| `/usr/lib/systemd/system/wgdash.service`, `wgdash-helper.service` | le unit (non modificarle: un aggiornamento le riscrive) |
| `/etc/systemd/system/wgdash.service.d/override.conf` | **indirizzo, porta e interfaccia della dashboard** (sopravvive agli aggiornamenti) |
| `/etc/wireguard/wg0.conf` | configurazione WireGuard: vedi «Dove stanno le chiavi» |
| `/etc/wgdash/users.json` | utenti della dashboard (solo hash scrypt delle password), `root:wgdash` 0640 |
| `/etc/wgdash/ldap.json` | impostazioni dell'accesso LDAP/FreeIPA (server, DN, gruppo, utente di emergenza; **nessuna password**), `root:wgdash` 0640 |
| `/etc/wgdash/ldap.secret` | password dell'account di ricerca LDAP, **solo `root` 0600** (la dashboard non la legge mai e la GUI non la mostra) |
| `/etc/wgdash/ldap-ca.pem` | certificato della CA che ha firmato il certificato del server LDAP (pubblico) |
| `/etc/wgdash/ldap_seen.json` | ultimo accesso visto per ogni utente LDAP (solo per l'elenco in Account) |
| `/etc/wgdash/offsite.json` | impostazioni di copie su NAS e invio del registro a syslog (cartella, quante copie, server syslog; **nessun segreto**), `root` 0644 |
| `/etc/wgdash/checkmk.json` | collegamento a Checkmk per la temperatura (indirizzo, utente e segreto di automazione), **solo `root` 0600**; c'e' solo se lo configuri |
| `/etc/wgdash/settings.json` | impostazioni della dashboard (endpoint pubblico, DNS, AllowedIPs dei client...) |
| `/etc/wgdash/peers.json` | elenco generato chiave pubblica → nome e IP (nessun segreto) |
| `/var/lib/wgdash/` | storico del traffico, database di geolocalizzazione, storico degli anelli (`system.json`), operatori e luoghi per giorno (`nets.json`), prove di velocita' (`speed.json`), app e siti mandati da sondanet (`uso.json`), sessioni di ogni dispositivo (`sessions.json`) |
| `/var/lib/wgdash/clients/` | **installer dei client WireGuard** pubblicati nella pagina di accesso |
| `/var/lib/wgdash-helper/vpn.json` | stato dell'interruttore «interfaccia attiva/disattivata» |
| `/var/backups/wgdash/` | copie di `wg0.conf` fatte prima di ogni modifica (0700 root) |
| `/var/log/wgdash-audit.log` | registro di tutte le modifiche (chi, cosa, quando; nessun segreto) |
| `/run/wgdash/helper.sock` | socket tra dashboard e helper |
| `/usr/sbin/wgdash-check` | controllo di stato dell'installazione (sola lettura) |
| `/root/wgdash-backup-*.tar.gz` | copie fatte prima del passaggio dall'installer `.sh` al pacchetto RPM (e dai vecchi installer) |
| `/root/wgdash-pre-rpm/` | la vecchia installazione `.sh` messa da parte dal pacchetto RPM (si puo' cancellare dopo i controlli) |
| `/etc/sysctl.d/99-wgdash-forward.conf` | inoltro IPv4 (solo se l'ha creato `wgdash-setup` o il vecchio installer) |

## Dove stanno le chiavi

- **Chiave privata del server**: solo in `/etc/wireguard/wg0.conf` (riga `PrivateKey`), `root` 0600.
  La dashboard mostra soltanto la chiave pubblica.
- **Chiavi pre-condivise (PSK) e chiavi pubbliche dei dispositivi**: in `/etc/wireguard/wg0.conf`, nei blocchi `[Peer]`.
- **Chiavi private dei dispositivi**: NON stanno sul server. Sono generate nel browser quando crei il dispositivo,
  finiscono nel QR/file `.conf` e vengono distrutte alla chiusura della finestra.
- **I backup** in `/var/backups/wgdash/` contengono le stesse chiavi di `wg0.conf`: dopo una rotazione delle chiavi
  eliminali.
- **Password della dashboard**: solo come hash in `/etc/wgdash/users.json`. Con l'accesso LDAP le password degli utenti
  restano nella directory: la dashboard le inoltra al server LDAP e non le salva.
- **Password dell'account di ricerca LDAP**: in chiaro in `/etc/wgdash/ldap.secret` (`root` 0600): serve per collegarsi
  alla directory, quindi non puo' essere un hash. Usa un account di sola lettura creato apposta.

## Installer dei client WireGuard (pagina di accesso)

La pagina di accesso mostra i download dei client presenti in `/var/lib/wgdash/clients/`
(estensioni ammesse: `.msi .exe .apk .dmg .pkg .deb .zip`, massimo 200 MB, nomi con soli `A-Z a-z 0-9 . _ -`).

```bash
wgdash-client-update                     # scarica l'ultimo client Windows (MSI) da download.wireguard.com
wgdash-client-update /root/FILE.msi      # pubblica un file che hai gia' scaricato (anche piu' file)
wgdash-client-update --list              # elenca cio' che e' pubblicato
wgdash-client-update --remove FILE.msi   # toglie un file
```

A mano: copia il file in `/var/lib/wgdash/clients/` e imposta `chown root:wgdash FILE` e `chmod 640 FILE`.
Il server non e' obbligato a raggiungere Internet: scarica il file dal PC e caricalo con `scp`.

## Comandi utili

```bash
wgdash-passwd NOME            # crea l'utente o cambia la password (chiede la password, non resta nella history)
wgdash-passwd --list          # elenca gli utenti
wgdash-passwd --delete NOME   # elimina un utente
wgdash-passwd --ldap-status   # l'accesso LDAP e' attivo? qual e' l'utente locale di emergenza?
wgdash-passwd --ldap-off      # SPEGNE l'accesso LDAP (recupero): tornano validi gli utenti locali
wgdash-geoip-update   # scarica i database di geolocalizzazione (DB-IP Lite)
wgdash-check                  # controllo di stato
systemctl status wgdash wgdash-helper
journalctl -u wgdash -u wgdash-helper -n 50 --no-pager
```

## Accesso LDAP / FreeIPA

Si configura da **Impostazioni → Accesso LDAP** (server, Base DN, gruppo autorizzato, account di ricerca, CA, utente di
emergenza) e si prova con il pulsante «Prova la configurazione».

- Possono entrare solo gli utenti della directory che fanno parte del **gruppo autorizzato**; sono tutti amministratori.
- Con LDAP attivo gli **utenti locali sono aboliti**: resta solo l'**utente locale di emergenza** (lo scegli tra i
  locali esistenti), da usare se la directory non risponde. Gli altri utenti restano nel file ma non possono entrare;
  se spegni LDAP tornano validi.
- La connessione e' sempre cifrata: `ldaps://` oppure `ldap://` con StartTLS. Il certificato del server e il nome host
  vengono sempre verificati; con FreeIPA incolla la CA (`/etc/ipa/ca.crt`). Non esiste un'opzione per ignorare gli errori
  del certificato.
- Per **attivare** LDAP serve una prova riuscita con un utente del gruppo, altrimenti non si salva nulla (niente
  lockout). Alla conferma le sessioni degli utenti locali (tranne l'emergenza) si chiudono.
- Le sessioni LDAP durano al massimo 4 ore e ogni modifica richiede di nuovo la password (riverificata sulla directory,
  appartenenza al gruppo compresa): chi esce dal gruppo non puo' piu' modificare nulla.
- Account di ricerca consigliato per FreeIPA: un account di sistema in sola lettura (`cn=sysaccounts,cn=etc,...`), con
  permesso di leggere `uid` e `memberOf` degli utenti e `member` del gruppo.
- Gli utenti si gestiscono nella directory: la pagina Account mostra l'elenco in sola lettura (membri del gruppo e ultimo
  accesso). Il nome utente LDAP deve avere solo lettere, numeri, `.` `_` `-`.
- **Recupero se resti chiuso fuori**: da root, `wgdash-passwd --ldap-off`.
- Prova senza una vera directory: `tools/ldap_testserver.py` (server LDAP finto con TLS) e `tools/pentest_ldap.py`.

## Copie su NAS e registro via syslog (v8.5)

Da **Impostazioni → Copie e registro** (serve la password di conferma):

- **Copia di `wg0.conf` sul NAS.** Indichi una cartella del NAS gia' **montata sul server** (NFS o SMB, per esempio
  `/mnt/nas/config/wgdash`). Ogni 20 secondi l'helper confronta `wg0.conf` con l'ultima copia e, se e' cambiato, ne salva una
  nuova (`wg0.conf.<nome-host>.AAAAMMGG-OOMMSS`, permessi 0600). Si conservano le ultime N copie (5-365, predefinito 30); piu'
  server possono usare la stessa cartella perche' il nome host e' nel nome del file. La cartella deve stare su un montaggio di
  rete: se il NAS non e' montato la copia non parte (e la scheda lo dice), cosi' non finisce sul disco locale.
  «Prova la cartella» scrive e cancella un file di prova; «Copia adesso» forza una copia. Se il NAS non risponde l'helper
  riprova ogni 2 minuti senza bloccarsi.
- **Registro via syslog.** Ogni riga del registro delle modifiche (anche accessi e accessi falliti) viene inviata in tempo reale a
  un server syslog (UDP o TCP, facility `local0`, formato classico accettato da rsyslog/syslog-ng/Checkmk). Il registro locale
  resta. Con UDP non c'e' conferma di ricezione.
- **Attenzione:** `wg0.conf` contiene la chiave privata del server e le chiavi condivise: limita l'accesso alla cartella del
  NAS. Se il NAS usa «root squash» i permessi 0600 possono essere ignorati: la protezione e' quella della cartella.

## Disconnessione automatica per inattivita' (v8.5.1)

In **Impostazioni → Accesso → Disconnessione automatica** si sceglie dopo quanto tempo senza uso la sessione si chiude
(5, 15, 30 minuti, 1, 2, 4, 8 o 12 ore; predefinito **1 ora**). Conta solo l'uso vero (clic, tasti, tocchi, movimento del
mouse): l'aggiornamento automatico delle pagine non tiene viva la sessione. Un minuto prima compare un avviso discreto con
«Resta collegato». La modifica vale subito per tutte le sessioni aperte e vale anche per gli utenti LDAP e per l'utente di
emergenza (per gli utenti LDAP resta in piu' il limite assoluto di 4 ore). Le uscite per inattivita' sono nel registro
(`idle_logout`).

## Nomi dei dispositivi per altri programmi (v8.5.2)
Un programma di monitoraggio (per esempio una sonda di rete) puo' leggere **nome, indirizzo VPN e stato sospeso** dei
dispositivi con un token di sola lettura. Si crea in **Impostazioni > Altri programmi**: scegli da quali indirizzi e'
accettato (consigliato: solo l'IP del programma), conferma con la password e copia il token, che viene mostrato una volta sola.
Il programma chiede `GET /api/v1/peer-names` con l'intestazione `Authorization: Bearer <token>` e riceve
`{"peers": [{"name": "...", "ip": "10.0.0.2", "suspended": false}], "generated": <ora>}`.
Il token non apre nessun'altra pagina o API e non permette modifiche; ce n'e' uno solo (crearne uno nuovo sostituisce il
vecchio) e si revoca dalla stessa scheda. Sul server resta solo l'impronta SHA-256 in `/etc/wgdash/readtoken.json`.

## Collegamento a sondanet (v9.1)
In **Impostazioni > Altri programmi > Collegamento a sondanet** si scrive l'indirizzo di sondanet come lo si apre nel browser
(per esempio `https://192.168.1.20:8443`) e si salva con la password. Da quel momento la scheda di ogni dispositivo ha il
pulsante **Apri Sondanet**, che apre in un'altra scheda la Ricerca di sondanet gia' filtrata su quel dispositivo, ultime 24 ore
(sondanet 5.7 o successiva). C'e' anche nel pannello di lato e, per piu' dispositivi insieme, nell'elenco. Campo vuoto = nessun pulsante.
Al contrario, `host.html?ip=10.0.0.2` apre qui il dispositivo con quell'indirizzo VPN: e' il collegamento che usa sondanet
(5.4 o successiva). Ogni programma chiede il proprio accesso; dopo l'accesso si arriva alla pagina chiesta.
L'indirizzo sta in `/etc/wgdash/settings.json` (`sondanet_url`): le versioni precedenti lo conservano senza usarlo.

## Storico, registro e corrente che manca (v9.2)
- Configurazione, impostazioni e storico vengono portati sul disco (`fsync`) prima di sostituire il file precedente: dopo uno
  spegnimento brusco si ritrova la versione vecchia o quella nuova, mai un file vuoto.
- Una volta al giorno lo storico viene copiato in `/var/lib/wgdash/history.json.ieri`. Se `history.json` fosse illeggibile la
  dashboard lo mette da parte come `history.json.rovinato` e riparte dalla copia.
- La pagina **Registro** mostra anche i mesi archiviati da logrotate (`wgdash-audit.log.1`, `.2.gz`, ...) e il CSV contiene tutte
  le voci trovate, non solo la prima pagina.
- VPN spenta a tempo: se alla scadenza la riaccensione non riesce, si riprova ogni 5 secondi finche' `wg0` non riparte.

## Anelli, velocita', app e siti (v9.3)
- **Anelli.** Panoramica, Statistiche e schermo a parete mostrano processore, memoria e disco di questo server, letti da `/proc`,
  con la curva delle ultime 24 ore (`system.json`, un valore al minuto).
- **Temperatura, da Checkmk.** Una macchina virtuale non vede i sensori del processore: la temperatura e' quella del nodo Proxmox su
  cui il server sta girando, letta da Checkmk (niente da installare sui nodi). In Checkmk serve un utente di automazione con ruolo
  *Guest user*; in **Impostazioni > Altri programmi > Temperatura del nodo, da Checkmk** si scrivono indirizzo con il nome del sito
  (per esempio `http://192.168.1.30/monitoring`), utente e segreto. Si salva solo se la lettura riesce. Il nodo si trova dal servizio
  *Proxmox VE VM Info*, quindi segue la macchina quando migra. Una lettura al minuto; senza collegamento l'anello lo dice e basta.
- **Velocita'.** La pagina misura ritardo, scaricamento e caricamento tra il dispositivo da cui la apri e questo server, dentro il
  tunnel. *Leggera* usa al massimo 30 MB, *Completa* 300 MB. Una prova alla volta. Restano gli ultimi 60 risultati di ogni dispositivo.
  Fuori casa lo scaricamento non puo' superare la velocita' con cui la linea di casa invia.
- **App e siti.** Con sondanet 5.6 o successiva la scheda di un dispositivo mostra una torta con le app piu' usate nelle ultime
  24 ore e negli ultimi 7 giorni. Li manda sondanet ogni 10 minuti con lo stesso token che usa per i nomi:
  `POST /api/v1/uso` con `{"v": 1, "generato": <ora>, "dispositivi": {"10.0.0.2": {"1": P, "7": P}}}`, dove `P` e'
  `{"giu": n, "su": n, "inet": [giu, su], "app": [[nome, giu, su]], "siti": [[dominio, giu, su]]}`. Ogni invio sostituisce tutto il
  precedente, `"dispositivi": {}` cancella; al massimo 100 dispositivi e 256 KB. Oltre un'ora la pagina dice che i dati sono vecchi,
  dopo 48 ore li nasconde.
- **Periodi.** Tutte le torte seguono il periodo scelto (24 ore, 7 giorni, 30 giorni, tutto) e cambiano subito: gli altri periodi
  sono gia' pronti e una lettura non riuscita si ripete dopo mezzo secondo. Operatori e luoghi si contano per giorno da questa versione.
- Le versioni precedenti ignorano i file nuovi e li lasciano dove sono: tornando alla 9.3 si ritrova tutto.

## Lingua (v10.1)

- La scelta **Italiano / English** sta in fondo al menu (sul telefono dentro «Altro»), nella pagina di accesso e nella ricerca veloce
  (Ctrl K). Vale per il browser che stai usando: gli altri non cambiano. Si parte sempre in italiano.
- E' tradotta tutta l'interfaccia: pagine, avvisi, messaggi di errore, file CSV, questo README e le parole fisse del Registro.
- Sul server non cambia nulla: nomi, note, impostazioni, storico e il file `/var/log/wgdash-audit.log` restano come sono, e il registro
  si scrive sempre in italiano. Per questo la ricerca nel Registro cerca le parole scritte nel file.
- Per sbloccare le impostazioni del server la pagina inglese chiede la parola `UNLOCK`, per cambiare la chiave `ROTATE`; quelle italiane
  (`SBLOCCO` e `RUOTA`) valgono sempre.
- Le risposte per gli altri programmi (`/api/v1/...`, Checkmk, sondanet) sono sempre in italiano, uguali a prima.
- La scelta e' nel cookie `wgdash-lang`. Le versioni precedenti lo ignorano: con `dnf downgrade` non si perde nulla.

## Nuova dashboard (v10.0)
WGDASH dice **chi e' collegato e come sta**; che cosa ha fatto un dispositivo in rete lo dice sondanet, a un clic di distanza.
- **Panoramica**, in una sola schermata: in alto le cose da guardare, che compaiono solo quando ce ne sono (pacchetti persi, server
  al limite, collegamento da un Paese nuovo); la mappa 3D o l'Orbita con accanto chi e' collegato adesso; sotto il grafico *Nel tempo*
  (una linea per il download, una per l'upload di tutta la VPN, su 24 ore, 7 o 30 giorni) oppure *Collegati* (una linea per
  dispositivo, accesa quando c'era), la torta e gli anelli del server. Un clic su un dispositivo lo apre di lato.
- **Dispositivi.** Filtri con il conto (collegati, non collegati, sospesi, da guardare, fermi da 30 giorni), ricerca con le ultime otto
  parole usate, colonne, ordine e gruppi a scelta. Selezionando piu' righe (anche con Maiusc) si sospendono, si riattivano, si tolgono
  o si cercano insieme in sondanet. Queste scelte restano nel browser, non sul server.
- **Pannello di lato.** Le informazioni che servono e le azioni piu' usate; frecce su e giu' per passare al vicino, Esc per chiudere.
  L'indirizzo della pagina lo ricorda, quindi si puo' salvare o mandare. Con Ctrl e clic si apre invece la scheda completa.
- **Scheda del dispositivo** in quattro parti: Riepilogo, Sessioni, Qualita', Configurazione.
- **Sessioni** (`sessions.json`). Per ogni dispositivo: inizio, durata, da dove, operatore, traffico, cambi di rete. Le ultime 500, con
  CSV (`GET /api/sessions.csv?id=`, senza `id` tutti i dispositivi). WireGuard non ha un vero accesso o una vera uscita: una sessione
  finisce quando il dispositivo tace da piu' di 15 minuti. Al primo avvio della 10.0 si ricostruiscono quelle delle ultime 24 ore dai
  minuti gia' salvati, e lo stesso succede per il tempo passato con una versione precedente.
- **Colori.** Blu notte e grafite; il verde vuol dire solo «collegato». Tema chiaro e tema scuro seguono il computer o la scelta fatta.
- Dati e impostazioni nello stesso formato della 9.3.0: con `dnf downgrade` non si perde nulla. `sessions.json` resta al suo posto,
  la 9.3.0 non lo legge e tornando alla 10.0 le sessioni sono di nuovo li'.

## Nuova grafica (v8.7)

- **Panoramica.** L'*Orbita* mostra il server e i dispositivi intorno: piu' uno e' vicino, piu' risponde in fretta; gli impulsi
  sul cavo sono il traffico di adesso. Le *Corsie* mostrano le ultime 24 ore di ogni dispositivo: fascia chiara = collegato,
  sopra il download, sotto l'upload. In alto si sceglie se vederle insieme o una sola (la scelta resta nel browser).
- L'oggetto disegnato (telefono, tablet, portatile, PC, mini PC) e' ricavato dal **nome** del dispositivo, poi dalla nota:
  per cambiarlo basta un nome che contenga per esempio «iPad», «Notebook», «PC», «NAS».
- **Dispositivi.** Dettagli e gestione sono in una sola pagina: clic sul dispositivo, poi menu «Gestisci».
- **Ctrl K** (o la lente sul telefono) apre la ricerca rapida di dispositivi, pagine e azioni.
- Dati e impostazioni hanno lo stesso formato della 8.6.0: si puo' tornare indietro con `dnf downgrade` senza perdere nulla.

## Posizione vera, torte e linee (v9.0)

- **Posizione.** L'indirizzo IP dice qual e' l'operatore, non dove si trova il telefono: per questo la mappa puo' sbagliare di
  centinaia di chilometri. Dalla 9.0 una posizione ricavata dall'IP e' disegnata come cerchio tratteggiato («zona di ...»). Per
  quella vera il telefono la manda da solo con l'app gratuita **OwnTracks** (iPhone e Android): nella scheda del dispositivo,
  sotto la mappa, aprire «Posizione vera, dal telefono» e inquadrare il codice. A mano: modalita' HTTP, indirizzo
  `http://IP-DEL-SERVER:8099/api/v1/posizione`. Si conserva solo l'ultima posizione (`/var/lib/wgdash/positions.json`), vale 12 ore
  e si cancella con «Dimentica la posizione del telefono». Se dopo l'invio il dispositivo torna sulla rete di casa o cambia
  Paese, vale di nuovo l'indirizzo.
- Va bene anche qualunque programma che mandi `POST` con `Content-Type: application/json` e `{"lat": 41.9028, "lon": 12.4964, "acc": 15}`.
- **Torte.** Prime 5 voci e «Altri»; operatori e luoghi si ricavano minuto per minuto dall'indirizzo di allora, quindi solo per le
  ultime 24 ore. Luogo = zona stimata dall'IP.
- **Linee.** Un punto ogni 5 minuti, scala logaritmica fino al picco di quel dispositivo e media sui punti vicini; i valori veri
  si leggono passando sopra. Chi non si collega da 24 ore e' elencato sotto. Nei grafici del traffico la scala e' a radice.
- **Paese mai visto.** Avviso per 24 ore se un dispositivo si collega da un Paese nuovo per lui.
- Dati e impostazioni hanno lo stesso formato della 8.9.0: `dnf downgrade` non perde nulla.

## Mappa piena, tessere e pagine veloci (v8.9)

- La mappa arriva fino ai bordi: oltre l'Italia si vedono Europa e Mediterraneo (Sentinel-2, stessa fonte).
- Le ultime 24 ore sono 48 tessere da mezz'ora: vuota = non collegato, verde = collegato, blu o ambra = traffico
  (download o upload), piu' carica da 20 Kb/s, 100 Kb/s, 500 Kb/s e 2 Mb/s medi. La scala e' uguale per tutti.
- Chi ha fatto l'accesso riusa la stessa connessione (HTTP/1.1) finche' le sue connessioni aperte sono poche; accessi,
  modifiche e richieste con un corpo la chiudono sempre. Pagine e fogli di stile richiamano i file con `?v=impronta`:
  il browser li tiene, e dopo un aggiornamento o un ritorno indietro prende subito quelli giusti.
- Dati e impostazioni hanno lo stesso formato della 8.8.0: `dnf downgrade` non perde nulla.

## Italia e mondo in 3D (v8.8)

- **Mappa 3D** nella Panoramica: l'Italia vista dal satellite, con i rilievi veri. Il server sta fisso a **Roma**
  (per spostarlo: `WGDASH_HOME_LAT`, `WGDASH_HOME_LON`, `WGDASH_HOME_NAME` nel drop-in di `wgdash.service`). Se un
  dispositivo si collega **dall'estero** la vista passa da sola al mondo, con giorno e notte di quel momento.
  La posizione viene dall'indirizzo IP: sulle reti mobili indica spesso la sede dell'operatore.
- Serve WebGL 2 (tutti i browser recenti); se manca si apre l'Orbita. Le immagini sono nel pacchetto: niente viene
  scaricato da Internet dal browser.
- L'immagine di un dispositivo dipende dal nome: iPhone, Galaxy/Android, iPad/tablet, MacBook/notebook, PC, NAS,
  router, TV, Raspberry/mini PC. Per cambiarla basta rinominare il dispositivo.
- **Eventi dal vivo**: chi si collega accende il cavo e fa comparire un avviso; chi cade si spegne piano. La caduta si
  vede dopo circa 3 minuti senza contatto, perche' WireGuard non avvisa quando un dispositivo sparisce.
- **Schermo a parete**: pulsante "A parete" o indirizzo `/?parete`. Tiene viva la sessione fino alla durata massima.
- **Scheda del dispositivo**: percorso dispositivo, operatore, server con la latenza; calendario delle presenze di 26
  settimane (`GET /api/presence?id=`), preso dai consumi giornalieri gia' salvati.
- Dati e impostazioni hanno lo stesso formato della 8.7.0: `dnf downgrade` non perde nulla.

## Aggiornamento delle statistiche

La dashboard campiona WireGuard **ogni secondo** (variabile `WGDASH_INTERVAL`, predefinita 1) e le pagine delle
statistiche (Panoramica, scheda del dispositivo, Statistiche) si aggiornano **ogni mezzo secondo**. L'aggiornamento si ferma quando
la scheda e' nascosta e riparte appena ci si torna. Lo storico dei grafici resta di 24 ore. Dalla 8.5 il browser riceve solo **cio' che e' cambiato** (i dispositivi con dati nuovi), non l'intero stato ogni volta: con tanti dispositivi e piu' schede aperte il traffico e il carico sul server scendono molto, senza cambiare i dati mostrati.

## Cambiare indirizzo o porta della dashboard

Con un drop-in (non modificare le unit): `systemctl edit wgdash` e scrivere

```ini
[Service]
Environment=WGDASH_HOST=127.0.0.1
Environment=WGDASH_PORT=8099
```

poi `systemctl restart wgdash`. Se la metti dietro HTTPS (Nginx) aggiungi anche
`Environment=WGDASH_SECURE_COOKIE=1` e `Environment=WGDASH_TRUSTED_PROXIES=<IP di Nginx>`.
Altre variabili facoltative: `WGDASH_ALLOWED_HOSTS`, `WGDASH_SESSION_HOURS`, `WGDASH_MAX_FAILS`,
`WGDASH_UNLOCK_SECONDS` (durata dello sblocco, per l'helper).

## Regole sul server WireGuard

- Finche' non esiste nessun dispositivo puoi cambiare liberamente endpoint, porta, MTU, keepalive, rete e chiave.
- Dal primo dispositivo creato in poi queste impostazioni sono **bloccate**. Per cambiarle (tranne la rete) serve lo
  sblocco protetto: password + parola `SBLOCCO`, valido pochi minuti e per una sola modifica.
- La **rete della VPN** si cambia solo a zero dispositivi. Si indica la rete (es. `10.0.0.0/24`): il server prende
  automaticamente il primo indirizzo utile (`10.0.0.1`).
- Il numero di dispositivi e' limitato dalla rete: indirizzi totali meno rete, broadcast e server
  (`/24` = 253, `/28` = 13, `/30` = 1).

## Aggiornare, tornare indietro, disinstallare

- **Installare** (server nuovo): `dnf install ./wgdash-VERSIONE.noarch.rpm`, poi `wgdash-setup` (primo utente,
  indirizzo e porta, WireGuard se manca, firewall, avvio). Il pacchetto da solo non avvia nulla su un server nuovo.
- **Aggiornare**: `dnf upgrade ./wgdash-VERSIONE.noarch.rpm`. Conserva utenti, storico, impostazioni, indirizzo e porta
  della dashboard e non modifica mai `wg0.conf` ne' l'interfaccia `wg0`: si riavviano solo `wgdash-helper` e `wgdash`.
- **Dall'installer `.sh` al pacchetto RPM**: `dnf install ./wgdash-VERSIONE.noarch.rpm`. Il pacchetto riconosce la
  vecchia installazione in `/opt/wgdash`, ne fa una copia in `/root/wgdash-backup-pre-rpm-*.tar.gz`, sposta i vecchi
  file in `/root/wgdash-pre-rpm/`, abilita le unit del pacchetto e riavvia la dashboard. `wg0` non viene toccata.
- **Tornare indietro** a una versione RPM precedente: `dnf downgrade ./wgdash-VECCHIA.noarch.rpm`.
- **Tornare all'installer `.sh`**: `dnf remove wgdash`, poi lancia l'installer `.sh` di prima: ritrova utenti e
  impostazioni (la rimozione del pacchetto non cancella mai `/etc/wgdash`, `/var/lib/wgdash`, il registro e `wg0.conf`).
- **Disinstallare**: `dnf remove wgdash` ferma e toglie solo la dashboard. Restano `/etc/wgdash`, `/var/lib/wgdash`,
  `/var/lib/wgdash-helper`, `/var/backups/wgdash`, `/var/log/wgdash-audit.log`, il drop-in in
  `/etc/systemd/system/wgdash.service.d/` e l'utente `wgdash`: eliminali a mano se non servono piu'. WireGuard e
  `wg0.conf` non vengono toccati.
- **Controllo**: `wgdash-check` (sola lettura) controlla servizi, file del pacchetto (`rpm -V`), permessi e residui.

Per il modello di sicurezza e i test eseguiti vedi `/usr/share/wgdash/SICUREZZA.md`.
