# Lyric Rush — Indovina la lyrics

Sito statico (Vite + React 19 + TypeScript) pronto per GitHub Pages: un quiz musicale in cui ascolti 10 secondi di un'anteprima audio ufficiale seguendo il testo continuo della canzone, con la copertina dell'album, artista e titolo al posto del video. Poi hai 10 secondi per pensare alla strofa successiva, mostrata con tutte le parole nascoste (un trattino per ogni lettera). Allo scadere del tempo il testo si svela e dichiari con due bottoni se la risposta è giusta o sbagliata.

## Cosa include

- **8 temi**: Hit Inglesi, Hit Italiane, Hit Italiane Anni 80, Italia Dance 2000, Italia Anni 90, Rock Anni 80–2000, Pop Anni 80–2000 e Hip Hop & Rap Anni 80–2000, con 83 brani verificati (titolo, artista, anteprima audio di 30 secondi, copertina, secondo di partenza, testo continuo sentito durante l'ascolto, strofa successiva con `___` e risposta; il link YouTube resta come riferimento).
- **Ricerca nel catalogo**: nella home una barra di ricerca filtra i brani per titolo, artista o tema; un clic su un risultato avvia subito una sfida veloce da un brano.
- **Categoria Playlist (YouTube)**: una barra di ricerca dedicata cerca playlist pubbliche su YouTube; scegliendo un risultato il gioco prepara i round con tutte le canzoni giocabili della playlist, con il player YouTube e il testo sincronizzato parola per parola (tempi da LRCLIB). Serve una chiave API gratuita di YouTube Data API v3, salvata solo nel browser.
- **Sfida veloce** (5 canzoni a caso, tema singolo o mix) con una bustina salvata nel browser: i brani non si ripetono finché non finisce il catalogo del tema. **Daily Challenge** da 10 canzoni, bilanciata tra i temi e uguale per tutti.
- **Archivio delle daily**: ogni giorno la sfida viene salvata come fotografia completa dei brani. Le sfide passate restano giocabili e resistono a modifiche o eliminazioni del catalogo.
- **Punteggio**: punti base + bonus serie per risposte consecutive. Il bonus velocità non si applica più: il testo si svela dopo i secondi di pensiero. Record salvati nel browser.
- **Testo in ascolto continuo**: durante i secondi di ascolto il testo scorre per intero, senza buchi; le parole si accendono una alla volta, sincronizzate con la voce, e l'ultima parola sentita resta evidenziata. Alla fine dell'ascolto compare la strofa successiva con tutte le parole nascoste (un trattino per ogni lettera), senza campo di testo. L'utente ha i secondi di pensiero per ricordare la frase; allo scadere del tempo il testo si svela per intero e solo dopo sceglie con i bottoni Giusta o Sbagliata. Il risultato evidenzia la risposta.
- **Anteprima audio con copertina**: l'audio è l'anteprima ufficiale di 30 secondi del brano (`previewUrl`), con i tempi allineati al parlato; al posto del video l'area del palco mostra la copertina dell'album, artista, titolo e tema, con un equalizzatore animato e controlli personalizzati di play/pausa, volume e tasto Riascolta (riparte dall'inizio del brano e azzera il timer di ascolto). Il timer di ascolto segue la riproduzione reale. Overlay per pronto, pausa, caricamento ed errore; se l'anteprima non è riproducibile il round offre Riprova o Salta brano.
- **Pannello Admin** (`admin` / `admin`) per modificare ogni impostazione: testi, tempi, punteggi, daily e archivio, tutti i 17 colori del sito con anteprima dal vivo, connessione GitHub e backup/importazione. Le sezioni Temi e Brani sono in sola lettura (elenco, ricerca e filtro).
- **Salvataggio su GitHub**: lettura e scrittura di `public/data/site.json` tramite API Contents con token personale.

## Avvio in locale

```sh
bun install
bun run dev
```

Il sito risponde su `http://localhost:3001` (Vite ascolta su `0.0.0.0`). Il file `public/data/site.json` viene servito come `/data/site.json` ed è la configurazione pubblicata.

```sh
bun run typecheck   # controllo TypeScript
bun test            # test di logica, daily e API GitHub (fetch simulato)
bun run build       # build statica in dist/
bun run preview     # anteprima della build
```

## Pannello Admin

Apri **Admin** dall'header (o dal footer) e accedi con:

- utente: `admin`
- password: `admin`

Sezioni disponibili:

1. **Generali** — nome sito, tagline, secondi di ascolto/risposta, round veloci, canzoni della daily, range caratteri risposta (3–10), punti base, bonus velocità, bonus serie, volume predefinito.
2. **Temi** — elenco in sola lettura: emoji, nome, descrizione, numero di brani e stato attivo/spento.
3. **Brani** — catalogo in sola lettura: ricerca, filtro per tema e scheda di ogni brano con testo, strofa da indovinare, risposta, anteprima audio e inizio.
4. **Daily** — genera e archivia una daily per una data, rigenera una data esistente (le altre restano), consulta l'archivio con i brani di ogni giorno.
5. **Colori** — tutti i colori del sito derivano da 17 token CSS (`:root`): sfondi, superfici, bordi, testi, primario, secondario, accento, stati, video, focus. Puoi cambiarli con selettore o codice esadecimale, applicare 4 palette pronte (Neon notte, Tramonto, Ghiaccio, Carta chiara) e vedere l'anteprima in tempo reale.
6. **GitHub & Token** — connessione al repository, verifica del token, caricamento da GitHub, rimozione del token, esportazione/importazione di `site.json`.

Il pulsante **Salva modifiche**:

- se la connessione GitHub è completa, crea un commit su `public/data/site.json`;
- altrimenti salva solo nel `localStorage` di quel browser e mostra un avviso.

## Categoria Playlist (YouTube)

La sezione **Playlist** della home cerca playlist pubbliche con la **YouTube Data API v3** e riproduce i brani con il player YouTube incorporato. Al primo uso serve una chiave API gratuita di Google, salvata solo nel `localStorage` del browser:

1. Apri [console.cloud.google.com](https://console.cloud.google.com/) e crea un progetto.
2. In **API e servizi → Libreria** attiva **YouTube Data API v3**.
3. In **API e servizi → Credenziali** crea una chiave API. Deve iniziare con `AIza...`: non usare una chiave di Google AI Studio (inizia con `AQ.`). Consigliato: limitala a YouTube Data API v3 e aggiungi tra i siti web consentiti l'indirizzo del sito.
4. Incolla la chiave nella sezione Playlist. Il sito la salva solo nel browser e la verifica subito con Google (1 chiamata); se qualcosa non va mostra il motivo in italiano (chiave non valida, restrizione sul sito, API non attiva, quota esaurita).

La chiave viene ripulita da spazi, a capo e caratteri invisibili, e viaggia sia nel parametro `key` sia nell'intestazione `x-goog-api-key`. Se Google risponde 403 `ACCESS_DENIED` ("Permission denied on the service") la richiesta è arrivata senza chiave o con una chiave non riconosciuta: il sito chiede di copiarla di nuovo da Google Cloud Console.

La barra di ricerca mostra nome, proprietario e numero di brani delle playlist trovate. Scegliendo una playlist, il gioco legge **tutti** i video della playlist (pagina per pagina), scarta i video non incorporabili e i brani senza testo sincronizzato, e prepara un round per ogni brano giocabile nell'ordine della playlist. I testi vengono da LRCLIB (LRC o lyricsfile con tempi parola per parola) e vengono accettati solo se la durata del testo è vicina a quella del video (±6 secondi).

Ogni round usa il ritornello (o la strofa più ripetuta, riconosciuta dalle righe vuote di `plainLyrics`): il verso da ascoltare parte al secondo del testo LRC (`start`), `lyricTimings` contiene i tempi di ogni parola relativi a quel secondo, e il verso successivo con `___` è la strofa da indovinare. Durante l'ascolto il player YouTube va avanti per `listenSeconds` e le parole si accendono seguendo i tempi; il video è visibile nell'area del palco e i controlli restano quelli del sito (play, pausa, Riascolta, volume).

Limiti gratuiti di Google: 100 ricerche al giorno (bucket `search.list`), 10.000 unità al giorno per le altre chiamate (1 unità per ogni 50 brani della playlist e per ogni 50 dettagli video) e circa 100 richieste al minuto per le chiamate senza `search`. Alcuni video non permettono la riproduzione incorporata o non sono disponibili in un Paese: in quel caso il round offre Salta brano. Deezer non è più usato: la sua API pubblica senza chiave chiude a gennaio 2027. Spotify richiede un'app personale con Premium e allowlist; SoundCloud non offre un catalogo pubblico usabile senza credenziali.

## Collegare GitHub e salvare con il token

1. Crea un repository su GitHub (pubblico o privato) e carica questo progetto.
2. Su GitHub: **Settings → Developer settings → Personal access tokens → Fine-grained tokens → Generate new token**.
3. In **Repository access** seleziona solo il repository del sito.
4. In **Permissions → Repository permissions** imposta **Contents: Read and write** (è l'unico permesso necessario).
5. Nel pannello Admin, sezione **GitHub & Token**, inserisci:
   - owner (utente o organizzazione),
   - nome repository,
   - branch (`main`),
   - percorso `public/data/site.json`,
   - token.
6. Premi **Salva e verifica connessione**, poi **Salva modifiche**.
7. Con **Carica da GitHub** rileggi la configurazione remota (le daily locali mancanti vengono unite, senza sovrascrivere quelle pubblicate).

Il file `public/data/site.json` generato con `bun run generate:data` contiene la configurazione predefinita e la daily del giorno. **Attenzione**: rilanciare `generate:data` sovrascrive `public/data/site.json` con i valori predefiniti; dopo aver iniziato a modificare dal pannello, evitalo oppure esporta prima un backup.

All'avvio il sito confronta `updatedAt` di `data/site.json` (pubblicato) con la copia locale nel browser e usa la più recente.

## Pubblicare su GitHub Pages

Il workflow incluso in `.github/workflows/deploy.yml` pubblica automaticamente a ogni push sul branch `main` (o manualmente da **Actions → Deploy GitHub Pages → Run workflow**): installa con Bun, esegue `bun run build` e carica `dist/` con le action ufficiali di GitHub Pages.

1. Metti il progetto su GitHub, branch `main`.
2. Nel repository: **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. Fai un push: il sito sarà su `https://<utente>.github.io/<repository>/`.
4. La build è configurata con `base: './'`, quindi funziona anche nei sottopercorsi di progetto.

Il primo salvataggio dal pannello Admin crea/aggiorna `public/data/site.json` sul repository; il workflow si attiva per quel commit e ripubblica il sito. Attendi la fine del deploy prima di ricaricare la pagina pubblica.

## Sicurezza e limiti (importante)

- L'account `admin` / `admin` è un **controllo locale lato browser** (`sessionStorage`), richiesto dal progetto: non è un'autenticazione server-side e non protegge il codice o il pannello da chi conosce le credenziali. Non condividere un dispositivo con il token salvato.
- Il token GitHub è salvato solo nel `localStorage` del browser e viene inviato esclusivamente a `api.github.com`. Non viene mai scritto in `site.json`, in file tracciati o in commit. Usa un token fine-grained limitato a un solo repository e con permesso minimo **Contents: Read and write**; revocalo se il dispositivo non è più sicuro.
- Non inserire token in `.env.local` o in altri file del progetto: questo sito è statico e non legge variabili d'ambiente a runtime. Il file `.env.local` presente nel workspace non viene usato né incluso nella build.
- Il salvataggio locale e i record di gioco restano nel browser; non c'è una classifica condivisa tra utenti.
- **Anteprima audio e copertina**: la musica viene dall'anteprima audio ufficiale di 30 secondi (Apple iTunes Preview) salvata in `previewUrl`, con `previewStart`, `artwork` e `lyricTimings` allineati al parlato. Il video YouTube non viene più incorporato: il link resta solo come riferimento nel pannello Admin. Tidal e SoundCloud non offrono un catalogo pubblico utilizzabile senza credenziali o registrazione di un'app e non forniscono testi sincronizzati; per questo l'audio resta l'anteprima Apple. Se l'anteprima non si carica o non parte, il round offre Riprova o Salta brano.
- I testi delle canzoni sono brevi estratti a scopo di quiz; verifica i diritti prima di un uso commerciale.

## Struttura del progetto

```text
index.html                     pagina HTML (font Syne + DM Sans, meta italiani)
vite.config.ts                 React + base './' + porta 3001
src/shared/types.ts            tipi condivisi (config, brani, daily, colori, punteggi)
src/shared/defaults.ts         colori, palette, impostazioni, temi e 83 brani predefiniti
src/shared/game.ts             normalizzazione risposte, punteggio, daily, validazione, coerce
src/shared/playlist.ts         round automatici da playlist: titoli YouTube, tempi LRC/word-sync, strofa da indovinare, brano
src/shared/github.ts           API Contents GitHub (test, load, save) ed errori in italiano
src/client/playlist.ts         YouTube Data API v3, ricerca playlist, tutti i brani, testi LRCLIB
src/client/App.tsx             avvio, configurazione, viste, statistiche, volume
src/client/components/Home.tsx     home dinamica
src/client/components/PlaylistSection.tsx  categoria Playlist: chiave API, ricerca playlist YouTube e avvio partita
src/client/components/Game.tsx     anteprima audio con copertina o player YouTube, timer, Riascolta, fase di pensiero, scelta Giusta/Sbagliata, risultato
src/client/components/Summary.tsx  riepilogo e record
src/client/components/Admin.tsx    pannello admin (generali, temi, colori, GitHub)
src/client/components/AdminSongs.tsx  catalogo brani e archivio daily
src/client/storage.ts          localStorage/sessionStorage
src/client/theme.ts            applica i 17 token CSS, theme-color e favicon
src/client/style.css           tutti gli stili (colori solo tramite variabili CSS)
scripts/generate-data.ts       rigenera public/data/site.json dai predefiniti
tests/game.test.ts             test di logica, daily, validazione e GitHub simulato
.github/workflows/deploy.yml   deploy automatico su GitHub Pages
```

## Dati predefiniti

- 8 temi: Hit Inglesi, Hit Italiane e Italia Dance 2000 (10 brani ciascuno), Hit Italiane Anni 80 (10), Italia Anni 90 (11), Rock Anni 80–2000 (10), Pop Anni 80–2000 (12) e Hip Hop & Rap Anni 80–2000 (10), per un totale di 83 canzoni; risposte da 3 a 10 caratteri (es. `hurt`, `testa`, `wonderwall`, `loving`).
- I nuovi brani sono stati trovati con la ricerca playlist di Deezer, verificati con iTunes Search API e LRCLIB e allineati al parlato con Whisper sulle anteprime ufficiali Apple.
- Ogni brano ha un testo continuo sentito durante l'ascolto (senza `___`, con l'ultima parola evidenziata nell'interfaccia), una strofa successiva da indovinare con `___` dopo almeno 3 parole, e un'anteprima audio ufficiale di 30 secondi con `previewStart` e `artwork`. 80 brani hanno anche `lyricTimings`, i secondi di ogni parola del testo per l'evidenziazione parola per parola; i 3 restanti usano l'evidenziazione dell'ultima parola. Per alcuni brani il testo mostrato è stato accorciato o spostato, così da stare tutto nei secondi di ascolto e finire prima della strofa da indovinare.
- I secondi di partenza dei video sono ricavati dai testi sincronizzati LRCLIB e restano solo come riferimento; i tempi dell'anteprima e i `lyricTimings` sono allineati al parlato con un riconoscimento vocale (Whisper) sull'anteprima stessa, con controllo incrociato su LRCLIB.
- `SiteConfig.version` è 2: al caricamento i brani del vecchio formato (v1, con `___` nel solo campo `lyric`) vengono scartati e, se non resta nessun brano valido, il sito usa gli 83 predefiniti.
- La daily automatica è deterministica: stessa data e stesso catalogo producono la stessa sequenza; una daily generata dal pannello usa un sale casuale e viene salvata nell'archivio.
