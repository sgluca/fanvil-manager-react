# Fanvil Manager

Console self-hosted in italiano per inventario Fanvil, persone, credenziali, gruppi, permessi desiderati, eventi e sincronizzazione simulata. React + Vite + TypeScript, Fastify e SQLite, unico container non-root per Coolify. Nessuna dipendenza da servizi cloud a runtime.

**Non è stata eseguita alcuna chiamata ai citofoni reali.** Le scritture reali sono disattivate per default; se abilitate permettono soltanto di **aggiungere** carte e PIN, con verifica per rilettura, mai di cancellare o modificare. I mock sono funzionanti e persistenti, non semplici schermate statiche.

## Avvio locale

Richiede Node.js 24 e npm. Da Bash nella cartella del progetto:

```bash
npm ci
cp .env.example .env
```

Modifica `.env`: `NODE_ENV=development`, `DATABASE_PATH=data/fanvil.sqlite`, `PUBLIC_ORIGIN=http://localhost:3000`, `DEMO_MODE=true`. Genera due segreti distinti con `openssl rand -hex 32`: assegna il primo a `ENCRYPTION_KEY` e il secondo a `SESSION_SECRET`. Non commettere `.env`.

```bash
set -a
source .env
set +a
read -rs -p 'Password amministratore (almeno 12 caratteri): ' admin_password
printf '\n'
printf '%s' "$admin_password" | npm run admin:create -- amministratore
unset admin_password
npm run build
npm start
```

Apri `http://localhost:3000`. Non esiste una password predefinita. La prima esecuzione con `DEMO_MODE=true` aggiunge quattro dispositivi sintetici; i62 ha due relay. Disabilitare la variabile non cancella i dati demo: utilizzare un volume distinto per l'ambiente operativo.

Per lo sviluppo: `npm run dev` serve l’API e l’ultima build web sulla porta 3000; per HMR avvia anche `npx vite --config apps/web/vite.config.ts`. Il proxy Vite inoltra `/api`; il browser deve usare un’origine coerente con `PUBLIC_ORIGIN`.

## Funzionalità

- Login Argon2id, sessioni SQLite, ruoli admin/operatore/lettura, CSRF e rate limit.
- Inventario CRUD, nomi logici dei relay, diagnostica read-only con approvazione esplicita e controllo LAN.
- Persone, più RFID/PIN, credenziali illeggibili, revoca e scadenza locali, gruppi, membri e permessi persona/gruppo → relay.
- Import mock in staging e riconciliazione confermata. Nessuna fusione automatica per nome; reimport idempotente.
- Anteprime con confronto versionato, protezione da conflitti, applicazione idempotente e verifica successiva nel mock. Credenziali remote sconosciute preservate.
- Eventi con provenienza, paginazione, filtri e export CSV/JSON della pagina corrente. UTC nel database, Europe/Rome nella UI.
- Audit protetto da modifica/cancellazione tramite API e trigger SQL, backup consistente e ripristino offline.
- OpenAPI autenticata su `/api/docs` e `/api/docs/json`.

Le scadenze, le revoche e i permessi locali **non diventano vincoli del dispositivo** senza un'applicazione verificata. I contatti HTTP e lo stato del lock non certificano lo stato fisico della porta.

## Deployment su Coolify

1. Collega il repository `sgluca/fanvil-manager-react` a Coolify e crea una risorsa **Docker Compose** usando `compose.yaml`.
2. Configura `ENCRYPTION_KEY` (64 caratteri hex), `SESSION_SECRET` (almeno 32 caratteri casuali) e `PUBLIC_ORIGIN=https://tuo-dominio`. Imposta il dominio del servizio `app` sulla porta interna **3000**, con HTTPS tramite proxy Coolify. Non aggiungere porte pubblicate sul nodo.
   Imposta le variabili applicative, inclusi `NODE_ENV`, `ENCRYPTION_KEY` e `SESSION_SECRET`, come **Runtime only**: disattiva **Available at Buildtime**. Nessuna variabile applicativa è necessaria per compilare il frontend. La fase Docker di build installa comunque esplicitamente le devDependencies con `npm ci --include=dev`, anche se Coolify passa `NODE_ENV=production`; vengono rimosse prima di creare l'immagine runtime. Compose può essere analizzato per la build senza segreti; l'applicazione rifiuta invece l'avvio se chiave, segreto sessione o origine HTTPS mancano o non sono validi.
   `TRUST_PROXY` (vuoto per default) fa leggere l'IP reale del client da `X-Forwarded-For` solo quando la connessione arriva da loopback o da una rete privata, come il proxy Traefik di Coolify: così il limite di tentativi di login vale per singolo client e non blocca tutti gli utenti insieme. Usa `TRUST_PROXY=false` se il container è esposto senza proxy, oppure un elenco di IP/CIDR del proxy (ad esempio `10.0.1.5/32`) per restringere la fiducia.
3. Lascia `FANVIL_READ_ENABLED=false`, `FANVIL_WRITE_ENABLED=false`, `DEMO_MODE=false` per la configurazione iniziale operativa. Per una demo separata usa `DEMO_MODE=true` con un volume distinto.
4. Avvia il deploy. Il volume nominato `fanvil_data` persiste `/app/data`; non eliminarlo durante gli aggiornamenti. Il primo avvio applica migrazioni transazionali.
5. Apri il terminale del container `app` in Coolify e crea l’amministratore con l’applicazione avviata:

```bash
cd /app
node dist/cli.js admin:create amministratore
```

Inserisci una password di 12–200 caratteri quando richiesta: l’input è nascosto. Dopo `Amministratore creato`, accedi al portale con utente `amministratore` e la password appena scelta. Non esiste una password predefinita. Un nome già presente viene rifiutato senza cambiare la password dell’account esistente.

Da una shell del server puoi eseguire lo stesso comando con `docker compose exec app node dist/cli.js admin:create amministratore`. Per automazione rimane supportato l’input della password tramite stdin con `-T`, senza inserirla negli argomenti del comando.

La creazione utente e il relativo audit avvengono nella stessa transazione SQLite. Il lock condiviso permette questa operazione mentre il portale è attivo; il lock esclusivo continua a richiedere il servizio fermato per backup/ripristino CLI e seed demo. Un lock separato impedisce l’avvio di una seconda istanza applicativa sullo stesso database.

Su un host Docker configurato, dopo aver preparato `.env`, l’avvio standard è `docker compose up --build -d`. Il container è non-root, filesystem principale read-only, `/tmp` temporaneo, healthcheck `/api/health`, restart `unless-stopped`. Il volume nuovo riceve la proprietà dell’utente Node. Volumi importati devono essere leggibili/scrivibili dall’UID 1000.

### Letture reali, solo in un ambiente autorizzato

La release non effettua discovery automatica né scansioni. Il client è configurabile, ma non è stato provato sui tuoi dispositivi.

- `FANVIL_READ_ENABLED=true` abilita solo le letture esplicite dell’Inspector.
- `FANVIL_ALLOWED_CIDRS` è una lista di reti LAN autorizzate separata da virgole. Lasciarla vuota blocca tutte le destinazioni reali. La registrazione deve essere approvata da un admin. Per autorizzare un solo citofono, usare il suo IP con `/32`: ad esempio `192.168.1.50/32`. Per due dispositivi: `192.168.1.50/32,192.168.1.51/32`. Per un’intera sottorete, ad esempio `192.168.1.0/24`. Questi sono esempi: sostituire gli indirizzi con quelli effettivi. La variabile limita le connessioni in uscita verso i citofoni.
- Sono esclusi loopback, link-local/metadata, multicast e IP pubblici. Tutti gli IP risolti devono essere autorizzati; la connessione usa un indirizzo già validato per evitare DNS rebinding. Redirect sempre bloccati.
- Nel portale, come admin: **Dispositivi → Modifica → Approva dispositivo per letture nella LAN autorizzata**, poi salva. Dopo modifiche alle variabili Coolify fare Redeploy; riprovare **Test connessione / Inspector**.
- `FANVIL_TIMEOUT_MS` (100–60000, default 5000); massimo due richieste concorrenti e 1 MiB per risposta. L’Inspector legge una sola finestra 1–100; **Importa** ed **Acquisisci eventi** leggono invece tutte le finestre da 100 elementi, in sequenza, fino a pagina breve, totale dichiarato o massimo 50 pagine. Se il firmware ripete la stessa pagina o si raggiunge il limite, la UI segnala la lettura come possibile incompleta.
- Con un dispositivo reale approvato (solo admin), **Importa** legge carte e PIN in staging e **Acquisisci eventi** salva il log aperture (reimport e riacquisizione senza duplicati). Le persone (`/api/persons`) restano diagnostica strutturale: manca uno schema di risposta verificato. Nulla viene scritto sul citofono.

### Scritture reali (solo aggiunta carte e PIN)

Disattivate per default. Per attivarle servono tre consensi distinti:

1. `FANVIL_READ_ENABLED=true` e `FANVIL_WRITE_ENABLED=true` nelle variabili Coolify, poi Redeploy (le letture servono a verificare ogni scrittura).
2. Come admin: **Dispositivi → Modifica → Approva scritture** sul singolo citofono (richiede l’approvazione letture; si annulla se cambiano indirizzo, porta o protocollo; A10 escluso).
3. **Sincronizzazioni → Nuova anteprima** sul dispositivo, controllo delle operazioni, poi **Scrivi sul citofono** con conferma.

Vengono aggiunte, una alla volta, le credenziali leggibili di persone attive con un permesso sul dispositivo che non risultano già presenti (importate o scritte in precedenza), con `card_info`/`password_info` `cmd: add` come nel manuale 0.8.7 e relay `1`, `2` o `all` secondo i permessi. Dopo l’invio il dispositivo viene riletto per intero (anche dall’elenco utenti CSV): ogni operazione risulta **verificata**, **rifiutata** (codice applicativo diverso da 200) o **inviata ma non trovata**; quest’ultima non viene reinviata in automatico. Revoche, scadenze e persone disattivate compaiono come «da rimuovere a mano sul citofono»: **la console non invia mai comandi di cancellazione**, perché lo schema di delete non è documentato in modo affidabile. Il comando di aggiunta non è ancora stato provato sul firmware installato: la prima volta crea una persona di prova con una sola tessera di test, applica, e controlla il risultato anche dall’interfaccia web del citofono. Una scrittura verificata marca la capacità «Scrittura credenziali» come verificata per quel dispositivo.

- Autenticazione **Basic** confermata dalla collezione; il manuale menziona anche Digest. Digest non è implementata: una risposta 401 richiede diagnosi e non provoca fallback automatici.
- TLS verificato per HTTPS. Se il dispositivo usa solo HTTP, Basic e payload attraversano la LAN in chiaro: segmentare la rete e limitarne l’accesso.

## Backup, ripristino e upgrade

Il pulsante in Impostazioni scarica un backup SQLite consistente tramite API nativa di backup (versione dello schema nell’header `X-Fanvil-Schema-Version` e nella tabella migrations).

Lo schema è versionato: all’avvio vengono applicate, ciascuna in una propria transazione, le migrazioni mancanti (attualmente versione 3: la 2 aggiunge indici per eventi per persona, sessioni e diagnostica, la 3 l’approvazione scritture per dispositivo). Un database o un backup creato da una versione più recente dell’applicazione viene rifiutato invece di essere aperto; un backup di una versione precedente viene accettato dal ripristino e aggiornato automaticamente al primo avvio. Conservare i backup protetti insieme a una copia separata della chiave: senza la **ENCRYPTION_KEY originale** i segreti non sono recuperabili.

CLI a servizio fermato (stessa immagine, volume e variabili):

```bash
docker compose stop app
docker compose run --rm -T app node dist/cli.js backup /app/data/backups/prima-upgrade.sqlite
docker compose run --rm -T app node dist/cli.js restore /app/data/backups/prima-upgrade.sqlite
docker compose up -d
```

Il comando backup genera anche un sidecar JSON con metadati; copiare entrambi fuori dall’host. Non fare una semplice copia del file SQLite mentre WAL è attivo. Il restore acquisisce un lock, controlla integrità, versione e foreign key, salva una copia preventiva del DB corrente e sostituisce il database offline. Le sessioni contenute nel backup tornano con esso: ruotare `SESSION_SECRET` dopo un ripristino per invalidarle.

Prima di un upgrade: fermare app, creare backup, distribuire nuova immagine, riavviare e verificare healthcheck/login/inventario. Per rollback ripristinare immagine e backup compatibili. Non avviare più repliche sullo stesso SQLite.

`EVENT_RETENTION_DAYS` (1–3650, default 90) elimina periodicamente eventi vecchi e diagnostica; lo staging applicato perde i valori cifrati oltre la retention. Gli audit, privi di valori delle credenziali, restano conservati. Gestire separatamente la retention dei backup. Gli eventi più vecchi della retention non vengono importati: per conservare tutto lo storico del dispositivo aumentare questo valore.

`EVENT_COLLECT_MINUTES` (0–1440, default 5) acquisisce automaticamente, in sola lettura, gli eventi di tutti i dispositivi reali approvati (con `FANVIL_READ_ENABLED=true`); `0` disattiva l'acquisizione automatica. Gli esiti sono nella diagnostica del dispositivo; l'audit registra solo le acquisizioni che portano novità.

## Qualità

```bash
npm run lint
npm run typecheck
npm run test
npm run build
npx playwright install chromium
npm run test:e2e
docker build -t fanvil-manager:local .
npm run test:docker
```

I test HTTP avviano un server mock sull’interfaccia privata **locale** del runner; non contattano dispositivi. E2E usa SQLite temporaneo e un account sintetico creato solo dal test. I file di ambiente originali e le credenziali non entrano nelle fixture.

In ambienti con proxy TLS ispettivo la build accetta opzionalmente `--secret id=proxy_ca,src=/percorso/ca.pem`; Coolify con accesso normale a Internet non richiede questo secret.

Documentazione: [matrice API](docs/FANVIL_API_MATRIX.md), [modello dati](docs/DATA_MODEL.md), [sicurezza](docs/SECURITY.md), [limitazioni](docs/LIMITATIONS.md), [verifica](docs/VERIFICATION.md).

Il test Docker usa un progetto Compose e un volume temporanei distinti; verifica UID 1000, healthcheck, persistenza dopo SIGKILL e backup/ripristino, poi elimina solo le proprie risorse.

L’Inspector distingue ora letture disabilitate, dispositivo non approvato, LAN mancante/non autorizzata, DNS, timeout, autenticazione, redirect, TLS e formato risposta. Il codice errore e i metadati sanitizzati sono consultabili nello storico diagnostica; nessun header di autenticazione o body remoto viene conservato.
