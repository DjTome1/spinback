# Spinback

[English](README.md) · **Italiano**

[![Latest version](https://img.shields.io/github/v/release/DjTome1/spinback?label=versione)](https://github.com/DjTome1/spinback/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/DjTome1/spinback/total?label=download)](https://github.com/DjTome1/spinback/releases)
[![Checks](https://github.com/DjTome1/spinback/actions/workflows/ci.yml/badge.svg)](https://github.com/DjTome1/spinback/actions/workflows/ci.yml)
[![MIT](https://img.shields.io/badge/licenza-MIT-blue)](LICENSE)
![Windows 10 | 11](https://img.shields.io/badge/Windows-10%20%7C%2011-0078D4)

Spinback è un gioco musicale per Windows. Prende le tue mappe di **osu!mania**, le converte a
**3 corsie** e te le fa giocare col **giradischi di DJ Hero per PS3**: pulsanti, scratch (col suono) e
crossfader. Non hai il giradischi? Si gioca anche con la tastiera.

Si gioca anche in **[realtà virtuale](#realtà-virtuale)**, con i brani in fila nelle
**[scalette](#scalette)**, e si può cambiare con le **[mod](#mod)**: personaggi, giradischi, ambienti,
pulsanti, note e colori.

**[Scarica l'installer per Windows](https://github.com/DjTome1/spinback/releases/latest)** · [Novità](CHANGELOG.md) (in inglese)

![La pista durante una canzone: tre corsie, gli scratch e la corsia verde spostata dal crossfader](docs/gameplay.png)

## Perché esiste

DJ Hero è uno dei giochi con cui sono cresciuto. Avevo voglia di tornare a giocarci e di ridare un senso al
suo giradischi, che senza il gioco è solo un bel pezzo di plastica. Invece di copiare l'originale ho scelto
qualcosa che può continuare a crescere: i giocatori di osu!mania hanno creato migliaia di mappe, e qui
diventano canzoni nuove per un vecchio controller.

Se quel giradischi ce l'hai ancora in un cassetto, è anche per te.

## Prima di tutto: è vibe coding al 100%

Io ho avuto l'idea, ho provato ogni versione col giradischi vero e ho detto cosa mi piaceva e cosa no.
**Tutto il codice l'ha scritto un'AI** (Claude, con Claude Code). Non l'ho scritto io e
**non ho assolutamente idea di come sia fatto dentro**.

Quindi:

- se mi fai una domanda tecnica sul codice, probabilmente non so risponderti;
- ci sono test automatici, ma nessuno ha controllato il codice riga per riga: aspettati scelte strane;
- se sai quello che fai, qui il tuo aiuto vale tanto.

## Chiunque può aggiungere pezzi

Mi piacerebbe che la gente **creasse e aggiungesse parti al gioco**. Non serve chiedere il permesso: fai
un fork, prova qualcosa, apri una pull request. Anche segnalare bug e proporre idee nelle issue è utile.

Qualche punto da cui partire:

| Idea                                                 | Dove guardare                                                                        |
| ---------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Una mod, senza toccare il codice                     | [Manuale delle mod](docs/mods/manuale.md) ed [esempi](docs/mods/esempi/)              |
| Nuovi DJ, giradischi, location, pulsanti, temi       | `src/core/progress/cosmetics.ts`, poi `src/scene/` (modelli 3D) o `src/game/pads.ts` |
| Nuovi achievement                                    | `src/core/progress/achievements.ts`                                                  |
| Conversione a 3 corsie migliore                      | `src/core/convert/`                                                                  |
| Scratch e crossfader generati meglio                 | `src/core/generate/`                                                                 |
| Altri controller (giradischi Xbox o Wii, MIDI, ...)  | `src-tauri/src/hid/`, `src/core/controller/`, `src/input/`                           |
| Traduzioni, nuove o da correggere                    | `src/locales/`, vedi [sotto](#tradurla)                                              |

Prima di una pull request lancia `npm run check`: deve passare. Non aggiungere mappe, canzoni o materiale
preso da DJ Hero, osu! o altri giochi: nel repository ci va solo roba originale o con licenza libera.

[`CLAUDE.md`](CLAUDE.md) è la mappa del codice e raccoglie tutte le decisioni prese finora;
[`SPEC.md`](SPEC.md) è la specifica iniziale. Se vuoi contribuire usando un'AI va benissimo, ovviamente:
basta che provi la modifica prima di mandarla.

### Tradurla

L'app parla italiano, inglese, giapponese, coreano e cinese semplificato. Le ultime tre le ha tradotte
un'AI e nessun madrelingua le ha ancora rilette: se trovi una frase strana, correggila pure.

Tutti i testi dell'app stanno in un file per lingua, `src/locales/<lingua>.json`. Per aggiungerne una:

1. copia `en.json` con il codice della tua lingua, per esempio `fr.json`, e traduci i valori a destra.
   Lascia come sono le chiavi, i `{nomi}`, i `<tag>` e gli `**`;
2. importalo e aggiungi la sua riga a `LANGUAGES` in `src/core/i18n/index.ts`.

I testi mancanti compaiono in inglese, quindi anche mezza traduzione è utile. `npm test` ti dice se si è
perso un segnaposto.

## Cosa c'è nel gioco

- Converte mappe da 4K a 8K e oltre a tre corsie, in quattro profili (easy, medium, hard, expert), e
  genera scratch e movimenti del crossfader dai pattern e dall'audio.
- Selezione delle canzoni come cassa di dischi o griglia, con ricerca, filtri e ordinamento.
- Crossfader che sposta le corsie, euphoria (finché dura il crossfader si muove da solo), combo,
  moltiplicatore, risultati e record.
- Il video della mappa (mp4) va sullo schermo del locale, dietro al DJ.
- Realtà virtuale: tutta l'app nel visore, dai menu ai risultati, col pubblico intorno. Vedi
  [sotto](#realtà-virtuale).
- Mod: personaggi, giradischi, ambienti, pulsanti, note, colori e pannelli tuoi. Vedi [sotto](#mod).
- In due sullo stesso PC, fianco a fianco: due giradischi, un giradischi e una tastiera, due tastiere,
  oppure una tastiera divisa a metà. Ognuno sceglie il suo profilo.
- Scalette: fino a 10 brani uno dopo l'altro. Vedi [sotto](#scalette).
- In due su due PC, nella stessa rete o via internet. Vedi [sotto](#in-due-in-rete).
- Tutorial interattivo e calibrazione di giradischi, ritardo audio e ritardo video.
- Carriera con livelli, achievement e cose da sbloccare: DJ, giradischi, location, pulsanti.
- Download delle mappe dai mirror pubblici di osu! (osu.direct, catboy.best), con ricerca, filtri e
  anteprime. L'app va su internet solo qui e nelle partite in rete, mai da sola.
- Mappe da zero: scegli una canzone, l'app ne trova il tempo e propone le note, tu le finisci
  nell'editor.
- Editor per ritoccare i chart generati.
- Menu che si usano col solo giradischi, tranne poche cose elencate [sotto](#giradischi-nei-menu).
- Interfaccia in italiano, inglese, giapponese, coreano e cinese semplificato.

I tuoi file di osu! vengono solo letti, mai modificati.

## Cosa serve

- Windows 10 o 11.
- Qualche mappa di osu!mania: cartelle con i file `.osu` e il loro audio, oppure file `.osz`. **Mappe e
  canzoni non sono incluse.**
- Facoltativo: il giradischi di DJ Hero per PS3 con la sua chiavetta USB. È l'unico controller provato.
- Facoltativo: un visore VR collegato al PC.

## Scaricarlo

1. Apri l'[ultima versione](https://github.com/DjTome1/spinback/releases/latest) e scarica `Spinback_<versione>_x64-setup.exe`.
2. Lancialo. L'installer non è firmato, quindi Windows può mostrare "PC protetto da Windows": premi
   **Ulteriori informazioni → Esegui comunque**.
3. Apri **Spinback** dal menu Start, poi segui il [primo avvio](#primo-avvio).

Per aggiornarlo installa la versione nuova sopra la vecchia: impostazioni, record e chart restano. Cosa
cambia in ogni versione è nel [changelog](CHANGELOG.md) (in inglese).

## Installarlo dal codice

Per lavorare sul codice, o per provare ciò che non è ancora in una versione pubblicata.


1. Installa gli strumenti. In PowerShell:

   ```powershell
   winget install Git.Git
   winget install OpenJS.NodeJS.LTS
   winget install Rustlang.Rustup
   winget install Microsoft.VisualStudio.2022.BuildTools --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
   ```

   Serve Node.js 22.13 o successivo della serie 22, oppure 24. Windows 11 ha già WebView2; su Windows 10
   potrebbe essere da [installare](https://developer.microsoft.com/microsoft-edge/webview2/).

2. Chiudi e riapri PowerShell, poi copia l'indirizzo del repository dal pulsante verde **Code** su
   GitHub:

   ```powershell
   git clone <indirizzo del repository> spinback
   cd spinback
   npm install
   ```

## Avviarlo

**Per provarlo o lavorarci:**

```powershell
npm run tauri dev
```

Il primo avvio compila tutto e richiede qualche minuto; i successivi sono veloci.

**Per creare l'installer da te:**

```powershell
npm run tauri build
```

L'installer finisce in `src-tauri/target/release/bundle/nsis/`. Lancialo, poi apri **Spinback** dal menu
Start. Non è firmato, quindi Windows può mostrare l'avviso "PC protetto da Windows".

## Primo avvio

L'app segue la lingua di Windows, oppure usa l'inglese se la tua non c'è. Si cambia in
**Opzioni → Impostazioni → Generale**.

1. **Opzioni → Impostazioni → Generale**: aggiungi la cartella con le tue mappe e aspetta la scansione.
   Con una libreria grande la prima volta ci vuole qualche minuto.
2. Giradischi: collega la chiavetta e apri **Opzioni → Calibrazione**. La procedura guidata ti chiede di premere e
   muovere ogni comando, perché del controller non viene dato niente per scontato.
3. **Gioca → Tutorial**, poi **Gioca → Scegli un brano**.

### Giradischi nei menu

Quando un giradischi è collegato, in fondo a ogni schermata c'è scritto cosa fanno i suoi tasti.

| Comando        | Azione                                                                  |
| -------------- | ----------------------------------------------------------------------- |
| Croce          | Si sposta in quella direzione, cambia un cursore; tenuta, continua      |
| Piatto         | Scorre                                                                  |
| Verde / rosso  | Scegli / indietro                                                       |
| Blu            | Scheda successiva; scelta del brano: profilo; menu: vai al brano in onda |
| Euphoria       | Anteprima del brano; nel menu principale, play e pausa                  |
| Start          | Nella scelta del brano: filtri, ordinamento, editor e opzioni di gioco  |
| Select         | Menu principale                                                         |

Il verde su un testo apre una tastiera a schermo. Mouse e tastiera servono ancora per scegliere file e
cartelle, per scrivere i chart nell'editor e per mappare il giradischi.

### Tastiera

| Tasto                    | Azione                    |
| ------------------------ | ------------------------- |
| S D F oppure J K L       | Le tre corsie             |
| ↑ ↓                      | Scratch                   |
| ← →                      | Crossfader                |
| Spazio                   | Euphoria                  |
| Q E                      | Manopola degli effetti    |
| F1 F2, rotella del mouse | Volume                    |
| F3 F4                    | Velocità di scorrimento   |
| Esc                      | Pausa                     |

In due sulla stessa tastiera (tasti della tastiera italiana, l'app mostra quelli della tua):

| Azione                 | Giocatore a sinistra | Giocatore a destra |
| ---------------------- | -------------------- | ------------------ |
| Corsie                 | F G H                | K L Ò              |
| Scratch                | W S                  | ↑ ↓                |
| Crossfader             | A D                  | ← →                |
| Euphoria               | Spazio               | Invio              |
| Manopola degli effetti | Q E                  | O P                |

Molte tastiere perdono qualche tasto quando se ne tengono premuti tanti insieme. Con due tastiere
ognuno ha la sua intera, con i tasti della prima tabella.

## Scalette

**Gioca → Scalette**: metti in fila fino a 10 brani, ognuno col suo profilo, e suonali uno dopo l'altro.
Tra un brano e il successivo passano 15 secondi, in cui senti un'anteprima e vedi il titolo e il record da
battere. Il verde parte subito, il rosso ferma il conto alla rovescia. Alla fine c'è il riepilogo della
serata. Ogni brano conta come una partita normale, per record e livelli.

## Realtà virtuale

![La vista dal visore: la console sotto le mani, la pista in mezzo e il pubblico davanti](docs/vr.png)

Col visore sei al posto del DJ: hai davanti la console, la pista e il pubblico, vedi le mani del tuo
personaggio che suonano e il video della mappa sta dietro la folla. Anche i menu sono nel visore.

1. Collega il visore al PC e avvia il suo programma. Il gioco è stato provato con Virtual Desktop.
2. Premi **Gioca → Entra in VR** col mouse o con Invio: il verde del giradischi qui non basta. Si può
   entrare anche dalla pausa di una canzone.
3. Gioca come sempre, col giradischi o con la tastiera. I controller del visore non servono e non si usano.

Per uscire: **Gioca → Esci dalla VR**. Togliersi il visore durante una canzone la mette in pausa. Tutorial,
partite in due e prova dell'editor restano piatte, su un pannello davanti a te.

## Mod

Una mod è una cartella con un file `mod.json` e i suoi file. Può portare:

- i colori e lo stile dell'interfaccia (CSS);
- giradischi, ambienti, pulsanti e forma delle note, come modelli `.glb`;
- personaggi MMD in formato `.pmx`, che ballano a tempo al posto del DJ;
- pannelli HTML da aprire a tutto schermo, isolati dal resto dell'app.

Per usarne una: **Opzioni → Mod → Apri la cartella delle mod**, copia lì la sua cartella, premi **Ricarica** e
accendila. Personaggi e modelli si scelgono poi in **Carriera → Personalizza**. Se una mod blocca l'app,
avvia `Spinback.exe --safe-mode`: parte senza nessuna mod.

Per farne una tua ci sono il [manuale](docs/mods/manuale.md) e un [esempio](docs/mods/esempi/) per ogni
tipo. Se usi modelli di altri, rispetta la loro licenza.

## In due in rete

Ognuno gioca sul suo PC, con la sua pista e il suo audio, e vede i punti dell'altro. Serve la stessa
versione di Spinback su tutti e due.

1. Uno apre **Gioca → In due → In rete → Apri la stanza**. La prima volta Windows chiede se far passare Spinback
   dal firewall: rispondi di sì.
2. L'altro va nella stessa schermata. Nella stessa rete la stanza compare da sola; altrimenti si scrive
   l'indirizzo. Chi ha aperto la stanza decide chi entra.
3. Chi ospita sceglie la canzone. Se all'altro manca la mappa, la può scaricare da lì, quando i mirror
   ce l'hanno. Chi è ospite dice che c'è, chi ospita fa partire.

Via internet, chi ospita deve aprire la porta **TCP 24872** sul router verso il suo PC e dare all'altro
il suo indirizzo IP pubblico. I punteggi viaggiano in chiaro: gioca con chi conosci, e chiudi la porta
quando hai finito. Se usate tutti e due una VPN che mette i PC nella stessa rete, basta il suo indirizzo
senza aprire niente.

Precisione, euphoria e zone effetti sono quelle di chi ospita, per tutti e due. I chart ritoccati
nell'editor non si usano.

## Spegnerlo

- **Durante una canzone:** Esc, poi **Esci** per tornare al menu.
- **L'app:** **Esci** nel menu principale, oppure chiudi la finestra. Non resta niente acceso in
  sottofondo.
- **Avviata con `npm run tauri dev`:** chiudi la finestra, oppure premi Ctrl+C nel terminale.

Per toglierlo, disinstalla Spinback dalle impostazioni di Windows. Impostazioni, record e chart modificati
stanno in `%APPDATA%\Spinback`: elimina anche quella cartella se vuoi ripartire da zero.

## Sviluppo

| Cosa                                | Comando                                  |
| ----------------------------------- | ---------------------------------------- |
| Tutti i controlli (lint e test)     | `npm run check`                          |
| Test TypeScript / test Rust         | `npm test` / `npm run test:rust`         |
| Formattare il codice                | `npm run format`                         |
| Convertire una mappa da terminale   | `npm run convert -- "<mappa>" --summary` |

È fatto con Tauri 2 (Rust), TypeScript, Preact, Three.js e Web Audio.

Ogni push e pull request lancia `npm run check` su GitHub. Per pubblicare una versione alza il numero in
`package.json`, `src-tauri/Cargo.toml` e `src-tauri/tauri.conf.json`, scrivi la sua sezione in
[CHANGELOG.md](CHANGELOG.md), poi fai il push di un tag come `v0.2.0`: GitHub crea l'installer e lo mette
in una nuova release.

## Licenza e note legali

Il codice è distribuito con [licenza MIT](LICENSE). Le parti di altri sono elencate in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Spinback è un progetto amatoriale, non ufficiale e senza scopo di lucro. Non è affiliato, sponsorizzato o
approvato da Activision, Sony, ppy Pty Ltd (osu!) o Anthropic. DJ Hero, PlayStation, osu! e gli altri nomi
appartengono ai rispettivi proprietari e sono usati solo per dire con cosa funziona il progetto. Mappe e
canzoni sono dei loro autori: usa solo quelle che hai il diritto di usare.
