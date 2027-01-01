# wgdash - modello di sicurezza e verifiche

## Architettura a due processi
| Processo | Utente | Permessi | Cosa puo' fare |
|---|---|---|---|
| `wgdash` (web) | `wgdash` | solo `CAP_NET_RAW` (ping) | leggere i dati, servire le pagine; **non** legge `wg0.conf`, **non** ha `CAP_NET_ADMIN` |
| `wgdash-helper` | root | socket Unix 660 `root:wgdash`, controllo SO_PEERCRED | solo le operazioni elencate in `OPS`, tutte con parametri validati |

Se qualcuno prendesse il controllo del processo web non potrebbe leggere la chiave privata del server (`wg showconf`),
ne' cambiare i peer a mano (`wg set`): puo' soltanto chiedere all'helper operazioni validate, e ogni modifica richiede
sessione + header anti-CSRF + password di conferma.

## Difese
- Login: scrypt (N=2^14), tempo costante anche per utenti inesistenti, blocco per IP dopo 5 errori (15 min), max 3
  scrypt contemporanei, password minima di 12 caratteri (`wgdash-passwd`).
- Sessioni: token casuale a 256 bit (nel server solo l'hash), cookie `HttpOnly; SameSite=Strict` (+ `Secure` con HTTPS).
- CSRF: ogni POST (login compreso) richiede `X-Requested-With: wgdash`; nessun header CORS.
- Intestazioni: CSP senza `unsafe-*`, `frame-ancestors 'none'`, `nosniff`, `Referrer-Policy`, `Permissions-Policy`,
  COOP/CORP, HSTS con `WGDASH_SECURE_COOKIE=1`. Nessun `innerHTML` nel front-end: tutto passa da `textContent`.
- Disponibilita': timeout di 15 s sulle richieste, max 32 connessioni per IP e 128 totali, limiti di dimensione dei corpi.
- Helper: nomi/note solo testo visibile (niente a capo Unicode, caratteri di controllo o di direzione), chiavi base64
  in forma canonica, IP/reti/porte/MTU validati con `ipaddress` e interi, scritture atomiche con backup + `wg-quick strip`
  + rollback, file temporanei aperti con `O_EXCL|O_NOFOLLOW`, registro senza chiavi.
- Utenti della dashboard: tutti amministratori. Creazione, cambio password ed eliminazione passano dall'helper (il processo
  web non scrive `users.json`); ogni operazione richiede la password dell'utente collegato, le sessioni dell'utente
  interessato vengono chiuse, non si puo' eliminare se stessi ne' l'ultimo utente. Le nuove password viaggiano in un
  campo distinto da quello di conferma.
- **Blocco delle impostazioni del server (v8.0).** Endpoint, porta, MTU, keepalive, rete della VPN e chiave del server
  si possono impostare solo finche' non esiste nessun dispositivo. Appena ne esiste uno (anche sospeso) l'helper rifiuta
  ogni modifica (`set_server`, `rotate_server_key`, `set_subnet`, `set_settings` con endpoint/MTU/keepalive) e il
  ripristino di un backup che cambierebbe quei valori (`backup_restore` confronta i parametri del server). Si sbloccano
  solo eliminando tutti i dispositivi. Il controllo sta **solo nell'helper**, sotto lo stesso lucchetto dell'operazione
  (nessuna finestra tra controllo e scrittura: aggiungere un peer e cambiare il server in parallelo non puo' produrre uno
  stato in cui il server cambia con dei peer presenti). Il conteggio dei dispositivi e' prudente: prende il massimo tra
  i peer letti dal file (sospesi compresi), qualunque riga `[Peer]` scritta in modo anomalo (maiuscole, spazi,
  commenti) e i peer realmente attivi in `wg show`. Unica eccezione, che non tocca `wg0.conf`: l'endpoint pubblico si
  puo' indicare una volta se e' ancora vuoto (server preesistente). Disabilitare un campo nell'interfaccia e' solo
  comodita': il rifiuto avviene comunque lato helper, anche con richieste costruite a mano.
- **Sblocco protetto (v8.2).** Con dei dispositivi presenti i parametri del server restano bloccati, ma un amministratore
  puo' aprire una *finestra di sblocco*: serve la sessione, l'header anti-CSRF, la password di conferma (con limite di
  tentativi) e la parola esatta `SBLOCCO` (maiuscole, nessuno spazio). La finestra vive solo in memoria dell'helper e
  dura `WGDASH_UNLOCK_SECONDS` (predefinito 600 s, limitato tra 30 e 3600); un riavvio dell'helper la chiude. Si chiude da
  sola dopo la prima modifica riuscita (`set_server`, `rotate_server_key`, `backup_restore`) o a mano (`lock_server`), e
  si azzera appena il conteggio dei dispositivi torna a 0, cosi' non puo' "rivivere" in seguito. Anche dentro la finestra
  la **rete della VPN (Address) resta bloccata** finche' esiste un dispositivo (`set_subnet` richiede zero peer), e
  `settings/save` continua a rifiutare endpoint/MTU/keepalive. Ogni sblocco, richiusura e modifica fatta con sblocco
  e' nel registro di audit ("unlock_server", "lock_server", "(con sblocco)").
- **Installer (v8.3).** Script unico autoestraente: il payload e' verificato con SHA-256 prima dell'estrazione, il
  pacchetto e' marcato Debian o AlmaLinux 9 e si rifiuta di girare sull'altra famiglia, fa un backup della
  configurazione precedente, conserva indirizzo e porta di ascolto (drop-in systemd) e non lascia segreti nell'output.
  **Se WireGuard e `wg0.conf` esistono non li modifica mai** (nemmeno un valore); se mancano installa `wireguard-tools`
  e crea un `wg0.conf` temporaneo con valori casuali (chiave, porta, rete) che a fine installazione viene riportato allo
  stato iniziale con una chiave nuova, senza peer. Su una nuova installazione il primo utente della dashboard e'
  obbligatorio e si crea dalla riga di comando: nome e password si chiedono sul terminale (password mai in `argv`: arriva
  a `wgdash-passwd --stdin` da una pipe; senza terminale si usa la variabile `WGDASH_ADMIN_PASSWORD`, rimossa
  dall'ambiente subito dopo la lettura). Senza terminale e senza variabile l'installer si ferma PRIMA di toccare il sistema.
- **Pacchetto RPM (v8.6).** Da AlmaLinux 10 wgdash si distribuisce come RPM `noarch`: i file del programma sono di
  `root` e verificabili con `rpm -V wgdash`, i comandi stanno in `/usr/sbin`, le unit in `/usr/lib/systemd/system`.
  Gli script del pacchetto **non toccano mai** `/etc/wireguard`, `wg-quick@wg0`, l'interfaccia `wg0` ne' il firewall:
  all'aggiornamento riavviano solo `wgdash-helper` e `wgdash`. La rimozione ferma solo la dashboard e non cancella dati,
  utenti, registro o backup (nessun file di dati appartiene al pacchetto, nemmeno come `%ghost`). Il passaggio
  dall'installer `.sh` fa prima una copia completa (0600) in `/root` e mette da parte, senza cancellarli, i vecchi file
  di `/opt/wgdash`, `/usr/local/sbin` e le vecchie unit in `/etc/systemd/system`. Su un server nuovo il pacchetto non
  avvia nulla: il primo utente e la configurazione si fanno con `wgdash-setup`, che ha le stesse protezioni del vecchio
  installer (password mai in `argv`, `wg0.conf` esistente mai modificato).
- **Rete della VPN e limite dei dispositivi (v8.3).** Si indica la rete (es. `10.0.0.0/24`): il server prende sempre il
  primo indirizzo utile (`10.0.0.1`), i bit di host eventualmente scritti sono ignorati. I dispositivi possibili sono
  gli indirizzi della rete meno rete, broadcast e server (`/28` = 13, `/24` = 253): il limite e' applicato dall'helper
  in `add_peer` (i sospesi contano), non solo dall'interfaccia, e la fuzz-verifica controlla a ogni operazione che
  `wg0.conf` non superi il tetto e che nessun dispositivo abbia l'indirizzo di rete, il broadcast o quello del server.
- **README (v8.3).** `/api/readme` serve `README.md` dalla cartella del programma solo con sessione valida (come ogni
  altra API), con `Content-Disposition: attachment`, `nosniff`, nessuna cache; il percorso e' fisso, quindi nessuna
  query o percorso puo' farlo puntare ad altri file. Contiene solo percorsi, mai segreti.
- I valori che ogni client eredita dal server (MTU, keepalive, endpoint) non sono piu' impostazioni dei nuovi peer: il
  server li ricava dalla propria configurazione, quindi non possono divergere da quelli del server.
- Rete della VPN: anteprima (`subnet-plan`) e applicazione separate; l'helper rivalida tutto (prefisso /16-/30, rete
  privata o CGNAT, nessuna sovrapposizione con altre rotte), riscrive il file in modo atomico con backup e ripristino
  automatico se `wg-quick up` fallisce. Si puo' cambiare solo a zero dispositivi. Le righe PostUp/PostDown non vengono
  mai modificate automaticamente.
- Eliminazione dei dispositivi: l'elenco si aggiorna subito (il campionamento "dimentica" i dispositivi eliminati senza
  aspettare i campioni mancanti).
- Chiave pre-condivisa (PSK) e azioni multiple sui peer: la PSK e' generata nel browser e non compare mai nel registro;
  le azioni multiple (sospendi/riattiva/elimina) accettano al massimo 200 id, verificati tutti prima di toccare il file.
- Download dei client (pagina di accesso): unico contenuto servito senza login, in sola lettura da `/var/lib/wgdash/clients`
  (root:wgdash 750, file 640). Nomi solo `[A-Za-z0-9._-]`, estensioni ammesse in elenco, niente collegamenti simbolici
  (`O_NOFOLLOW`), niente percorsi: ogni altro nome risponde 404. I file arrivano da `wgdash-client-update` (root) e si
  controllano con lo SHA-256 mostrato accanto al link.
- File di configurazione generati nel browser (`.conf`/QR): ogni valore ricevuto dal server viene riverificato.

- **Accesso LDAP (v8.4).** Il client LDAP e' nell'helper (root), non nella dashboard, ed e' scritto con la sola libreria
  standard. Le ricerche sono strutture BER, mai stringhe di filtro: il nome utente e' un valore opaco e non puo' alterare il
  filtro (in piu' e' limitato a `[A-Za-z0-9._-]`). TLS obbligatorio (LDAPS o StartTLS, TLS >= 1.2), certificato e nome host
  sempre verificati, nessuna opzione per disattivare i controlli; con `ldap://` la password non viene mai inviata se
  StartTLS non riesce. Password o DN vuoti non partono mai (niente bind anonimo scambiato per login riuscito). Il login
  controlla utente trovato (una sola voce) + appartenenza al gruppo (`memberOf` o `member`/`uniqueMember`) + bind con la
  password dell'utente su una connessione nuova. Timeout totale 8 s, risposte max 1 MiB, al massimo 4 operazioni LDAP
  contemporanee, al massimo 50 voci per ricerca. Errori sempre generici verso il client (nessuna differenza tra utente
  inesistente, password errata e non membro); il motivo reale va solo nel registro. Blocco per utente (10 errori in 5
  minuti -> 5 minuti di pausa) oltre al blocco per IP.
- **Utenti locali aboliti con LDAP attivo**: l'unico utente locale che entra e' quello di emergenza (confrontato senza
  distinguere maiuscole); un utente LDAP con lo stesso nome non puo' esistere. Le sessioni seguono la modalita': con LDAP
  attivo decadono quelle locali (tranne l'emergenza), a LDAP spento decadono quelle LDAP. Se `ldap.json` e' rotto si
  resta in modalita' LDAP senza utenti locali (fail-closed); il recupero e' `wgdash-passwd --ldap-off` da root.
- **Anti-lockout**: l'attivazione richiede una prova riuscita con un utente del gruppo e un utente di emergenza locale
  esistente; altrimenti non si salva nulla.
- **Segreti LDAP**: la password dell'account di ricerca sta in `/etc/wgdash/ldap.secret` (root 0600, scrittura atomica,
  `O_NOFOLLOW`), non e' mai restituita da nessuna API, non compare nel registro ne' nei log. Non e' cifrata a riposo: deve
  essere usabile dal servizio. Usa un account di sola lettura e limita sul server LDAP da dove puo' collegarsi.

- **Copie su NAS e syslog (v8.5).** La configurazione sta in `/etc/wgdash/offsite.json` (senza segreti); le operazioni
  `offsite_*` dell'helper richiedono sessione valida e password di conferma come ogni modifica. La cartella di destinazione
  deve essere un percorso assoluto e pulito (niente `..`, doppie barre o caratteri di controllo), esistere, non essere una
  cartella di sistema o di wgdash, e stare su un montaggio (altrimenti si scriverebbe sul disco locale). La scrittura usa un
  file temporaneo creato con `O_EXCL|O_NOFOLLOW`, `fsync` e `rename`; ogni accesso al NAS gira in un thread con scadenza, cosi'
  un montaggio bloccato non ferma l'helper. Il syslog accetta solo nome/IP validi e porta 1-65535, non fa mai bloccare il
  registro locale (coda limitata, invio in un thread a parte, righe senza a capo) e viaggia in chiaro: da usare su rete interna.
- **Stato a delta (v8.5).** `/api/state` e' richiesto con la sola sessione valida come prima; la revisione parte da un valore
  casuale a ogni avvio (dopo un riavvio i client ripartono dallo stato completo), il parametro `since` e' accettato solo come
  numero breve e qualunque valore non riconosciuto restituisce lo stato completo. Lo stato viene calcolato al massimo una volta
  ogni 0,45 s a prescindere dal numero di schede aperte.
- **Disconnessione per inattivita' (v8.5.1).** Ogni sessione ha un'ora di ultimo uso lato server; oltre il limite scelto
  (valori fissi, validati dall'helper) la sessione e' eliminata e l'evento va nel registro. Solo le richieste dell'utente
  la rinnovano: le letture automatiche (header `X-Background: 1`, solo GET) no, e il valore non e' mai deciso dal client.
  `POST /api/activity` richiede sessione e `X-Requested-With`. Il limite si legge dal file delle impostazioni, quindi la
  modifica vale subito per le sessioni aperte.
- **Token di sola lettura (v8.5.2).** `GET /api/v1/peer-names` e' raggiungibile senza sessione ma
  richiede `Authorization: Bearer` con il token creato da un amministratore (sessione, `X-Requested-With` e password di
  conferma, come ogni modifica). Il token (`wgro_` + 256 bit casuali) e' mostrato una sola volta; sul server resta la sola
  impronta SHA-256 in `readtoken.json` (root:wgdash 0640, scritto dall'helper con `O_EXCL|O_NOFOLLOW`), confrontata a tempo
  costante. Facoltativamente vale solo da reti indicate (0.0.0.0/0 rifiutato: per "tutti" si lascia vuoto). La risposta contiene
  solo nome, IP e sospeso dai dati gia' pubblici di `peers.json` (niente chiavi, note o rotte), `Cache-Control: no-store`.
  Il token non apre altre API (la sessione si basa solo sul cookie) e la sessione non apre questo punto. Ogni token errato conta
  per il blocco anti brute-force dell'indirizzo (lo stesso del login) e finisce nel registro come `readtoken_fail`; creazione e
  revoca come `readtoken_create`/`readtoken_revoke`. La dashboard parla HTTP: il token viaggia in chiaro se non c'e' un proxy
  HTTPS davanti, quindi limitane l'uso all'IP del programma e a una rete interna.

- **Posizione dal telefono (v9.0).** `POST /api/v1/posizione` e' raggiungibile senza sessione, ma solo da un indirizzo VPN di un
  dispositivo presente e non sospeso: WireGuard garantisce che quell'indirizzo sia davvero suo, quindi ognuno puo' dichiarare
  solo la propria posizione. Da ogni altro indirizzo risponde 403. Il `Content-Type: application/json` obbligatorio impedisce a
  una pagina web aperta sul telefono di farlo al posto suo (servirebbe un consenso CORS che non viene mai dato). Corpo massimo
  24 KB, coordinate controllate, non piu' di un invio ogni 5 secondi. La risposta non rivela dati di altri. Il file
  `positions.json` e' 0600 dell'utente `wgdash`, contiene solo l'ultima posizione. `POST /api/position/forget` richiede la
  sessione e `X-Requested-With`. Chi vede la dashboard vede anche queste posizioni: attivarle solo d'accordo con chi usa il telefono.

## Come ripetere le verifiche (solo su un'istanza di PROVA)
```bash
apt install wireguard-tools            # serve un wg-quick vero per i test
python3 tools/fuzz_helper.py 5000      # fuzzing dell'helper: 5000 operazioni ostili, controllo di wg0.conf
                                       # e del vincolo "server immutabile con dispositivi presenti"
# penetration test HTTP (fase 1: istanza con WGDASH_MAX_FAILS=1000; fase 2: istanza normale)
WGDASH_PT_URL=http://127.0.0.1:8099 WGDASH_PT_USER=utente WGDASH_PT_PASS=password WGDASH_PT_CONF=/percorso/di/prova/wg0.conf python3 tools/pentest.py
WGDASH_PT_PHASE=lock WGDASH_PT_URL=http://127.0.0.1:8099 WGDASH_PT_USER=utente WGDASH_PT_PASS=password python3 tools/pentest.py
# test dell'accesso LDAP (usa tools/ldap_testserver.py: server LDAP finto con TLS, anche ostile)
WGDASH_PT_URL=http://127.0.0.1:8099 WGDASH_PT_USER=utente WGDASH_PT_PASS=password WGDASH_PT_ETC=/etc/wgdash-prova WGDASH_PT_DIR=/percorso/certificati_e_dati python3 tools/pentest_ldap.py
```

## Collegamento a sondanet (v9.1)
- L'indirizzo accetta solo `http(s)://nome-o-IP[:porta]`: niente percorsi, utenti, altri schemi o caratteri nascosti. Lo
  controllano l'helper quando si salva (con la password di conferma) e di nuovo la dashboard quando legge il file.
- E' solo un collegamento: la dashboard non contatta sondanet e non gli passa token o sessioni. Si apre senza `opener` e senza
  `Referer`; nell'indirizzo ci sono solo l'IP VPN del dispositivo (o dei dispositivi scelti) e il periodo.
- Il cookie resta `SameSite=Strict`. Il ritorno alla pagina chiesta dopo l'accesso (`?torna=`) accetta solo pagine di questa
  dashboard, mai indirizzi esterni.

## Checkmk, prova di velocita', app e siti (v9.3)
- **Checkmk.** Indirizzo, utente e segreto stanno in `/etc/wgdash/checkmk.json`, `root` 0600: li legge solo l'helper, la dashboard non li
  vede e la pagina mostra solo se un segreto c'e'. Il segreto non finisce nel registro ne' nei messaggi di errore. Con un indirizzo nuovo
  va riscritto: quello salvato non viene mandato a un altro server. I rinvii (HTTP 3xx) non si seguono, le risposte hanno un tetto di
  grandezza e di tempo, i testi ricevuti vengono ripuliti. Con `http://` il segreto passa in chiaro nella rete locale: per questo l'utente
  di automazione deve avere solo il ruolo *Guest user*, che legge e basta.
- **Prova di velocita'.** Parte solo con una sessione aperta, da un indirizzo VPN di un dispositivo noto (quello della connessione, non
  un'intestazione), una alla volta e con qualche secondo di pausa. Ogni prova ha una chiave casuale, un tetto di traffico e di tempo; se
  il dispositivo tace per 12 secondi finisce da sola. I dati sono rumore casuale, quelli ricevuti si buttano senza toccare il disco.
- **App e siti** (`POST /api/v1/uso`). Accettato solo con il token di sola lettura e dagli indirizzi scelti per quel token, che continua a
  non aprire nessun'altra API. I nomi arrivano dal traffico, quindi sono testo di altri: ripuliti, accorciati e mostrati come testo.
  Un corpo malformato viene rifiutato per intero e i dati di prima restano.
- **Pagina di accesso.** Senza login si vedono in piu' solo due immagini disegnate (`/img/phone.webp`, `/img/server.webp`).

## Sessioni dei dispositivi (v10.0)
- `sessions.json` sta in `/var/lib/wgdash`, 0600 dell'utente `wgdash`: ora di inizio e di fine, byte, indirizzi pubblici usati e nome del
  dispositivo. Sono dati personali: li vede solo chi ha fatto l'accesso, il token di sola lettura non apre ne' `/api/sessions` ne' il CSV.
- Il file viene riletto con sospetto: una riga malformata, con numeri fuori scala o con una data futura si scarta, le altre restano.
  Al massimo 500 sessioni per dispositivo e 8 indirizzi per sessione, quindi non puo' crescere senza limite.
- Togliendo un dispositivo si cancellano anche le sue sessioni; con una chiave nuova lo seguono.
- Nel CSV le celle che un foglio di calcolo prenderebbe per una formula vengono precedute da un apostrofo.
- Ricerche recenti, colonne, ordine e gruppi stanno solo nel browser (`localStorage`): sul server non arrivano.

## Lingua (v10.1)
- Il cookie `wgdash-lang` dice solo `it` o `en`: non e' un segreto, non apre nulla e ogni altro valore vale come italiano. Non finisce mai
  dentro una pagina o in un percorso: il programma sceglie tra due cartelle fisse.
- Le pagine e i file di `/en/` seguono le stesse regole di quelli italiani: senza accesso si vedono solo la pagina di ingresso e i suoi file.
- La traduzione riguarda solo cio' che esce verso il browser. Quello che entra (nomi, note, impostazioni) e quello che si scrive
  (`wg0.conf`, impostazioni, registro) non cambia con la lingua; l'unica eccezione sono le parole di conferma `UNLOCK` e `ROTATE`, che
  valgono come `SBLOCCO` e `RUOTA`.
- Si traducono solo i messaggi noti, confrontati con un elenco fisso. Nomi e note dei dispositivi restano testo e non diventano mai HTML.

## Da sapere
- Le copie di `wg0.conf` sul NAS contengono le chiavi private del server e le chiavi condivise dei dispositivi: proteggi la cartella
  del NAS (accesso solo agli amministratori) e tienine conto dopo una rotazione delle chiavi, come per `/var/backups/wgdash`.
- Il processo che scrive sul NAS e' l'helper (root): la cartella la sceglie un amministratore con la password di conferma, e viene
  rifiutata se non e' un montaggio di rete esterno a wgdash/WireGuard.
- Con LDAP attivo la dashboard e' raggiungibile da chiunque conosca un utente del gruppo: il blocco per IP e quello per utente
  limitano i tentativi, ma un attaccante puo' bloccare per 5 minuti un utente LDAP noto con tentativi errati (non l'utente di emergenza).
- Il pulsante «Prova» e il salvataggio fanno collegare l'helper (root) all'indirizzo indicato: possono usarlo solo gli
  amministratori e con la password di conferma, ma l'indirizzo e' libero (anche interno).
- Metti sempre la dashboard dietro HTTPS (Nginx) e imposta `WGDASH_SECURE_COOKIE=1` e `WGDASH_TRUSTED_PROXIES=<IP di Nginx>`:
  senza `TRUSTED_PROXIES` tutti i client sembrano lo stesso IP e il blocco anti brute-force li colpisce insieme.
- `WGDASH_ALLOWED_HOSTS=vpn.example.it` (facoltativo) rifiuta richieste con un nome host diverso (anti DNS-rebinding).
- I backup di `wg0.conf` in `/var/backups/wgdash` contengono le chiavi private: restano 0600 root, ma dopo una
  rotazione delle chiavi vanno eliminati.
- Il registro `/var/log/wgdash-audit.log` non contiene segreti; abilita la rotazione con `tools/wgdash-audit.logrotate`.
- Il blocco anti brute-force e' per indirizzo IP: contro un attacco distribuito conta la robustezza della password
  (min 12 caratteri) e, se serve, un secondo fattore a livello di reverse proxy.
