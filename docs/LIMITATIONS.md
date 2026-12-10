# Compatibilità e limitazioni note

## Disponibile

App e API persistenti, sicurezza, inventario, persone/credenziali, gruppi e regole, relay distinti, staging/reconcile, preview/apply mock, eventi demo, audit e backup/ripristino. I dati demo sono sintetici. Il funzionamento offline dei citofoni non dipende dalla console, che non interviene sulla loro configurazione.

## Manuale e hardware

Il manuale HTTP API V0.8.7 chiarisce i payload ma non prova la compatibilità dei firmware installati. I parser sono testati su esempi sintetici, nessuna capability hardware è `verified`. Il campo Model può essere generico. Il numero relay deriva dal modello dichiarato, non da discovery certificata.

A10 non è elencato per card_info/password_info/persons/device_log; queste capacità sono unsupported sulla base del manuale. Per gli altri modelli restano unknown fino a test autorizzati. Il relay CGI A10 è documentato ma non implementato.

## Intenzionalmente bloccato o limitato

- Scrittura hardware limitata all’aggiunta di carte e PIN (manuale 0.8.7, non verificata sul firmware installato), solo con `FANVIL_WRITE_ENABLED=true`, dispositivo approvato per le scritture, admin e conferma esplicita; ogni aggiunta è verificata rileggendo il dispositivo. Nessuna cancellazione o modifica di credenziali, apertura porta, reboot, reset, modifica ora, import remoto o sincronizzazione automatica: le rimozioni vanno fatte a mano sul citofono.
- Import (carte, PIN) ed eventi reali sono in sola lettura, solo admin e solo dispositivi approvati; i parser seguono il manuale e **non** sono verificati sul firmware: una risposta non conforme interrompe l’operazione senza importare nulla. Il numero carta non è mai esposto: l’identificativo remoto è un’impronta HMAC (cambiare `ENCRYPTION_KEY` rompe il collegamento con importazioni precedenti). Un PIN senza refid e senza valore non ha identità e viene ignorato; il conteggio è nel riepilogo.
- Letture complete a finestre da 100 (max 50 pagine); se il firmware ignora l’indice o si supera il limite la lettura è marcata incompleta. Inspector: una sola finestra. Persone e userlist: solo diagnostica strutturale, nessun import.
- Autenticazione Digest non implementata; Basic è quella della collezione, il manuale è contraddittorio.
- Revoche, scadenze, stato persona e permessi descrivono lo stato locale/desiderato; non promettono restrizioni sui citofoni. Finestre temporali disabilitate.
- Stato fisico porta sempre sconosciuto; nessun comando è presentato come misura dello stato porta.
- Export eventi della pagina filtrata, massimo 200 righe via parametro API limit (export completo non ancora disponibile). Audit UI mostra le ultime 100 righe; l’API è paginata.
- Nessun reset password via email, servizio cloud, multiistanza o rotazione automatica chiave.
- Retention audit e backup separata da quella eventi; audit applicativo immutabile, non storage WORM.

## Per validare in futuro

Usare un dispositivo di test e ottenere consenso per i comandi specifici. Acquisire risposte sanitizzate e firmware esatto; confrontare supporto e semantica relay, identità remota, paginazione, reason per elemento e timestamp. Solo dopo implementare un adapter versionato con rilettura e idempotenza, mantenendolo dietro flag disattivato e conferma esplicita. Non riutilizzare il payload ambiguo `reboot` dello ZIP.

## Elenco utenti CSV (i60K 2.12.55)

Su questo firmware `card_info` e `password_info` rispondono con liste vuote e codice diverso da 200; carte, PIN e nomi sono nell’export CSV di `GET /api/userlist` (osservato dall’utente, non nel manuale per questo modello). Se le letture JSON sono vuote, **Importa** legge il CSV: ignora righe disattivate o senza credenziali e il PIN segnaposto `*`; carta e PIN della stessa riga vanno alla stessa persona; righe senza nome ricevono un nome provvisorio. Stato (Period/Disable), numero di usi e relay del dispositivo **non** sono rappresentati nelle credenziali locali: le righe con limite sono segnalate nel riepilogo. Il CSV contiene carte e PIN in chiaro: transita nella LAN e viene cifrato nel database.

## Eventi (device_log)

Acquisizione automatica ogni `EVENT_COLLECT_MINUTES` minuti (default 5) da tutti i dispositivi reali approvati, oltre al pulsante **Acquisisci**. La lettura prosegue oltre un `total` uguale alla finestra restituita (alcuni firmware riportano la dimensione della pagina, non del log) e si ferma su pagina corta, pagina ripetuta o errore della richiesta aggiuntiva. Se l'ultima pagina letta è piena (firmware che ignora l'indice e restituisce sempre i primi 100 eventi), il log viene percorso in avanti con il campo documentato `datetime` (`AAAA.MM.GG hh:mm:ss-AAAA.MM.GG hh:mm:ss`, ora di Europe/Rome con 2 ore di margine), a partire dall'evento più recente già letto o salvato; le risposte sovrapposte vengono unite senza duplicati. Se il dispositivo rifiuta o ignora il filtro per data, la lettura è segnalata come incompleta. La deduplica usa data/ora, relay, esito e ordine di comparsa, non l'`id` del dispositivo, che su alcuni firmware è la posizione nella finestra; le chiavi degli eventi acquisiti in precedenza vengono convertite alla prima acquisizione. La persona è associata solo con dati forniti dal dispositivo: credenziale nota (impronta HMAC di carta o PIN in `cardNumber`/`extra` con prefisso esplicito) oppure `userName` uguale al nome di una sola persona locale; l'associazione si applica anche agli eventi già acquisiti senza persona. Nome e credenziale del log non vengono salvati. Gli eventi più vecchi di `EVENT_RETENTION_DAYS` non vengono importati. Formato dei campi `userName`/`extra` non verificato sul firmware.

## Gruppo accessi rilevati

Dopo la riconciliazione di un import viene creato (o aggiornato) un gruppo locale «Accesso rilevato · <dispositivo>» con le persone le cui credenziali sono presenti sul dispositivo e un permesso su ogni relay. All’avvio l’applicazione crea automaticamente il gruppo per i dispositivi con import già riconciliati che ne sono privi (ad esempio import fatti con versioni precedenti); il pulsante **Gruppo accessi** del dispositivo resta disponibile per aggiornarlo a mano. L’elenco utenti e card_info non indicano un relay affidabile: sull’i62 vengono assegnati entrambi i relay, da correggere a mano se necessario. L’aggiornamento è solo additivo; eliminando il dispositivo il gruppo generato viene rimosso. Persone e credenziali mostrano nella colonna **Apre** i dispositivi/relay raggiungibili tramite permessi diretti o gruppi.

## Lettura nuova tessera

**Leggi nuova tessera** (solo admin per i dispositivi reali) non mette il citofono in modalità emissione e non scrive nulla: legge il log aperture (`device_log`), memorizza le voci presenti (chiave su data/ora, relay, esito e credenziale, non sull’`id` del dispositivo), e dopo il passaggio della tessera cerca i nuovi eventi con un numero tessera nei campi `extra`/`extraJson` (forme accettate: `C:`/`R:<hex>`, solo cifre/hex, JSON con `cardNumber`; `P:` è un PIN e viene sempre ignorato). Il formato di `extra` per le tessere sconosciute non è documentato nel manuale né verificato sul firmware: se il numero non viene riconosciuto la UI mostra solo il prefisso e la lunghezza del campo, per adattare il parser. Il codice rilevato è mostrato all’amministratore e può essere salvato come credenziale RFID (cifrata). Il log è letto come per l’acquisizione eventi (fino a 200 pagine, anche oltre un `total` pari alla finestra). In alternativa: modalità emissione carte dall’interfaccia web del citofono, poi **Importa**.

## Modifica degli accessi

Gli accessi si gestiscono da un’unica schermata **Accessi** (da Persone, Credenziali o dalla tabella permessi) o **Ingressi e membri** (dal gruppo): si spuntano tutti gli ingressi e i gruppi (o i membri) e si salva una volta sola. Una nuova persona o un nuovo gruppo apre direttamente questa schermata. Le API `PUT /api/people/:id/access` e `PUT /api/groups/:id/access` sostituiscono in un’unica transazione i permessi diretti e le appartenenze. Restano stato desiderato locale: diventano effettivi sui citofoni solo con la sincronizzazione.

## Riconciliazione e importazioni successive

Solo l’importazione più recente di un dispositivo può essere riconciliata: una nuova lettura segna come «superata» quella ancora in attesa. Le voci nuove con lo stesso nome nella stessa riconciliazione (ad esempio carta e PIN) vengono assegnate a una sola persona; se il nome esiste già in anagrafica la voce è preimpostata su «Non importare» finché l’operatore non sceglie la persona. Le anteprime di sincronizzazione dei dispositivi reali contano tra le sincronizzazioni da verificare solo se le scritture sono abilitate e il dispositivo è approvato. Le credenziali già osservate sul dispositivo (importate o scritte e verificate) non vengono riproposte.
