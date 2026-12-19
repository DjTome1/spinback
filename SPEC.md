# SPEC — Spinback: mappe osu!mania giocabili col giradischi DJ Hero (PS3)

> **Nota:** è la specifica con cui è nato il progetto, tenuta come riferimento (il codice ne cita le sezioni). Alcune scelte sono cambiate strada facendo, per esempio la pista è in Three.js e non in PixiJS: se non coincidono, vale [`CLAUDE.md`](CLAUDE.md).

> **Per Claude Code:** questo file è la specifica completa del progetto. Leggilo tutto prima di scrivere codice, poi lavora **una milestone alla volta** (sezione 12), con un commit per milestone. Quando una milestone richiede il controller fisico, fermati e chiedi all'utente di fare il test, dicendogli esattamente cosa muovere/premere. Se una decisione qui sotto si rivela impossibile o chiaramente sbagliata, proponi l'alternativa all'utente prima di cambiarla. Il codice e gli identificatori vanno in inglese, i messaggi all'utente in italiano.

---

## 1. Obiettivo

Un'app desktop **locale per Windows** che:

1. legge una cartella di mappe **osu!mania** (formato osu! stable: una cartella per canzone con file `.osu` + audio, oppure file `.osz`);
2. **converte** ogni difficoltà da N tasti (4K, 5K, 6K, 7K, 8K+…) a **3 corsie** (verde / rosso / blu) in modo intelligente, cioè conservando ritmo, "forma" e direzione dei pattern;
3. **genera in automatico** gli **scratch** (giradischi) e i movimenti del **crossfader**, partendo dai pattern delle note e da un'analisi dell'audio;
4. fa **giocare** la canzone col **giradischi DJ Hero per PS3** (dongle USB), con tastiera come alternativa;
5. ha un **editor** in cui l'utente ritocca note, scratch e fader generati, e salva il risultato.

Nome provvisorio: **Spinback**. Non usare loghi, grafiche, font o suoni di DJ Hero/Activision: l'aspetto dev'essere originale.

I file originali di osu! sono **in sola lettura**: l'app non li modifica mai.

---

## 2. Stack (decisione presa)

| Livello | Scelta | Perché |
|---|---|---|
| Shell desktop | **Tauri 2** (Rust + WebView2) | App nativa leggera su Windows, accesso diretto all'HID da Rust |
| Lettura controller | **Rust `hidapi`** in un thread dedicato | Il giradischi PS3 espone crossfader e manopola in campi del report HID che la Gamepad API del browser potrebbe non esporre: leggere il report grezzo è l'unica strada affidabile |
| Frontend | **TypeScript + Vite** (senza framework pesanti; UI dei menu con **Preact** o vanilla) | Semplice, veloce |
| Rendering highway | **PixiJS v8** (WebGL) | 60–144 fps stabili |
| Audio | **Web Audio API** (`AudioContext`, `decodeAudioData`, filtri `BiquadFilterNode`) | Decodifica mp3/ogg nativa, clock preciso, effetti in tempo reale |
| Analisi audio | TypeScript in un **Web Worker** (FFT con `fft.js`) | Non blocca la UI; stesso codice usabile dalla CLI |
| File system / zip | Comandi Rust (`walkdir`, `zip`) | Scansione veloce di migliaia di cartelle |
| Test | **Vitest** | Parser e convertitore sono TypeScript puro, quindi testabile |
| CLI di debug | `tsx` (`npm run convert -- <percorso>`) | Convertire e vedere statistiche senza aprire l'app |

Regola d'architettura: **parser, convertitore e generatori sono TypeScript puro, senza dipendenze da DOM o Tauri** (cartella `src/core`). Devono girare uguali nell'app, nella CLI e nei test.

---

## 3. Struttura del progetto

```
spinback/
├─ src-tauri/
│  ├─ src/
│  │  ├─ main.rs
│  │  ├─ hid/            # lettura dongle, decodifica report, profili controller
│  │  ├─ library.rs      # scansione cartelle, lettura header .osu, unzip .osz
│  │  ├─ clock.rs        # timestamp ad alta risoluzione + comando now_us()
│  │  └─ commands.rs     # comandi Tauri esposti al frontend
│  └─ tauri.conf.json    # scope dell'asset protocol = cartella mappe + app data
├─ src/
│  ├─ core/              # TS puro, testato
│  │  ├─ osu/            # parser .osu
│  │  ├─ chart/          # tipi del formato Spinback + (de)serializzazione
│  │  ├─ convert/        # laneReducer, density, holds
│  │  ├─ generate/       # scratchGen, faderGen, euphoriaGen
│  │  ├─ analysis/       # onset/spectral flux, RMS, novelty (usato dal worker)
│  │  └─ util/           # beat grid, rng con seed, quantizzazione
│  ├─ audio/             # engine, clock, effetti, worker di analisi
│  ├─ input/             # controller (eventi da Rust), tastiera, calibrazione
│  ├─ game/              # highway Pixi, judge, score, euphoria
│  ├─ editor/
│  └─ ui/                # schermate: libreria, selezione, impostazioni, calibrazione, gioco, risultati, editor
├─ cli/convert.ts
├─ tests/ (+ tests/fixtures/*.osu scritti a mano, piccoli)
└─ SPEC.md
```

Dati dell'app in `%APPDATA%/Spinback/`: `settings.json`, `controller-profile.json`, `library-index.json`, `charts/<songId>/<diffId>.spinback.json`, `cache/analysis/<audioHash>.json`, `imported/` (gli `.osz` estratti).

---

## 4. Il controller: DJ Hero turntable PS3

### 4.1 Cosa c'è sul giradischi
- **3 tasti sul piatto**: verde, rosso, blu → le 3 corsie.
- **Piatto girevole** → scratch (velocità con segno).
- **Crossfader** (slider orizzontale) → fader.
- **Manopola effetti** (rotativa) → effetti.
- **Tasto Euphoria** → attivazione bonus.
- Tasti di sistema (Start/Select/PS, croce direzionale) → navigazione nei menu.
- Il piatto si può montare a **sinistra o destra** (mancini): l'app deve avere l'opzione **"Mancino"**, che inverte la direzione del fader e degli scratch dove serve.

### 4.2 Identificazione e lettura
- Il dongle si presenta come **dispositivo HID** su Windows, senza driver. Ipotesi da **verificare**: `VID 0x12BA`, `PID 0x0140`. Non dare per buoni questi valori: l'inspector (sotto) mostra tutti i dispositivi HID e l'utente sceglie il suo.
- Ipotesi sul report (**da verificare con l'inspector, non scriverle fisse**): tasti nella zona pulsanti standard di un report PS3; velocità del piatto come valore con segno centrato intorno a `0x80` in uno dei byte "stick"; crossfader e manopola come valori a ~10 bit nei byte successivi.
- **Strumento obbligatorio, Milestone 0: HID Inspector** (schermata di debug):
  - elenca i dispositivi HID (VID/PID/nome), l'utente seleziona il dongle;
  - mostra il report grezzo in esadecimale in tempo reale, evidenziando i byte che cambiano;
  - procedura guidata "muovi solo X": per ogni controllo (tasto verde, rosso, blu, euphoria, start, select, croce, piatto avanti/indietro, fader tutto a sinistra/centro/destra, manopola min/max) registra quali byte/bit cambiano e propone la mappatura;
  - salva la mappatura in `controller-profile.json` (offset byte, bitmask, tipo: bottone / asse con segno / asse a 10 bit, min/centro/max).
- La decodifica in Rust usa **solo** il profilo salvato. Se il profilo manca, l'app apre la procedura guidata.

### 4.3 Flusso degli eventi
- Thread Rust: `hid_read_timeout` in loop, confronta il report con il precedente e produce eventi solo sui cambiamenti: `ButtonDown/Up(button)`, `Platter(velocity)`, `Fader(value 0..1)`, `Knob(value 0..1)`. Ogni evento ha un timestamp `t_us` preso con `Instant` (orologio monotonico).
- Gli eventi arrivano al frontend tramite **Tauri `Channel`** (non `emit` globale, per la latenza).
- Sincronizzazione degli orologi: il frontend chiama `now_us()` ~ogni 2 s, misura il tempo di andata e ritorno (RTT) e stima l'offset tra l'orologio Rust e `performance.now()` (prende il campione con l'RTT minore). Così ogni evento è convertito nel tempo della canzone senza il ritardo dell'IPC.
- **Tastiera di riserva** (sviluppo e test): `A S D` = corsie, `↑/↓` = scratch su/giù, `Z X C` = fader sinistra/centro/destra, `Spazio` = euphoria, `Q/E` = manopola. Stessa interfaccia `InputSource` del controller.

### 4.4 Interpretare il piatto
- Velocità grezza → `v` normalizzata con zona morta (dalla calibrazione).
- **Rilevamento colpi di scratch**: un colpo inizia quando `|v|` supera la soglia; finisce quando `v` torna nella zona morta o cambia segno (e lì inizia un nuovo colpo). Ogni colpo ha `t_start`, `direction` (+1/−1) e `peak`.
- La direzione "su/giù" mostrata a schermo è indipendente dall'orientamento fisico: la mappa la calibrazione (e l'opzione Mancino).

---

## 5. Lettura delle mappe osu!mania

### 5.1 Libreria
- In Impostazioni l'utente sceglie la **cartella delle mappe** (es. `osu!/Songs`). Si possono aggiungere più cartelle.
- Scansione (Rust): ogni sottocartella che contiene file `.osu`, più i file `.osz` (zip) da estrarre in `%APPDATA%/Spinback/imported/`.
- Nella scansione si leggono **solo gli header** (`[General]`, `[Metadata]`, `[Difficulty]`, l'immagine di sfondo da `[Events]`) e si tengono solo le mappe con **`Mode: 3`** (mania). Il resto si analizza quando serve.
- L'indice va in cache in `library-index.json` (chiave: percorso + data di modifica + dimensione), così le scansioni successive sono incrementali.
- osu!lazer salva i file con nomi hash: non è supportato direttamente; va bene se l'utente esporta `.osz`.

### 5.2 Parser `.osu` (formato v14, compatibile con le versioni vecchie)
Campi necessari:
- `[General]`: `AudioFilename`, `AudioLeadIn`, `PreviewTime`, `Mode`.
- `[Metadata]`: `Title`, `TitleUnicode`, `Artist`, `ArtistUnicode`, `Creator`, `Version` (nome della difficoltà), `BeatmapID`, `BeatmapSetID`.
- `[Difficulty]`: `CircleSize` = **numero di tasti K**; `OverallDifficulty`; `HPDrainRate`.
- `[Events]`: sfondo (`0,0,"file.jpg",x,y`).
- `[TimingPoints]`: `time,beatLength,meter,sampleSet,sampleIndex,volume,uninherited,effects`.
  - `uninherited=1` (`beatLength > 0`) → cambio di BPM/metrica: costruiscono la **griglia dei beat**.
  - `uninherited=0` (`beatLength` negativo) → solo velocità di scorrimento: **ignorati** (Spinback ha scorrimento costante).
  - `effects & 1` → **kiai** (sezione "climax"): usato da fader ed euphoria.
- `[HitObjects]`: `x,y,time,type,hitSound,objectParams,hitSample`.
  - colonna = `floor(x * K / 512)`, limitata a `[0, K-1]`;
  - `type & 128` → **nota lunga (hold)**: `endTime` è il primo campo di `objectParams` prima di `:`;
  - altrimenti nota singola.
- Righe malformate: si saltano con un avviso, non si blocca tutto.
- Formato file `v4` o precedente: aggiungere **+24 ms** a tutti i tempi (stessa correzione che usa osu!).
- Il parser restituisce `OsuBeatmap` con note ordinate per tempo e colonna.

### 5.3 Griglia dei beat (`core/util/beatGrid.ts`)
Dai timing point non ereditati: per ogni istante `t` deve dare **posizione nel beat**, **numero di battuta** e **"forza metrica"**: battere della battuta > beat > 1/2 > 1/4 > 1/3 o 1/6 > altro. La quantizzazione alla griglia ha una tolleranza di ±8 ms. Serve per diradare le note, generare scratch e fader, e per lo snap nell'editor.

---

## 6. Formato chart di Spinback

`charts/<songId>/<diffId>.spinback.json`:

```ts
interface SpinbackChart {
  formatVersion: 1;
  source: { osuPath: string; osuMd5: string; keyCount: number; version: string };
  audio: { path: string; md5: string; offsetMs: number };
  meta: { title: string; artist: string; mapper: string; difficultyName: string; profile: Profile };
  timing: { time: number; beatLength: number; meter: number; kiai: boolean }[];
  notes:    { id: string; time: number; lane: 0 | 1 | 2; endTime?: number; locked?: boolean }[];
  scratches:{ id: string; time: number; lane: 0 | 2; dir: 'up' | 'down' | 'any';
              sustainEnd?: number; segmentId: string; locked?: boolean }[];
  scratchSegments: { id: string; start: number; end: number;
              sample: { source: 'song'; anchorMs: number; lengthMs: number }
                    | { source: 'builtin' | 'user'; name: string };
              locked?: boolean }[];
  fader:    { id: string; time: number; kind: 'move' | 'spike'; to: 'L' | 'C' | 'R';
              returnTo?: 'L' | 'C' | 'R'; returnTime?: number; locked?: boolean }[];
  effects:  { id: string; start: number; end: number; locked?: boolean }[];   // zone manopola
  euphoria: { start: number; end: number }[];                                // frasi che caricano euphoria
  generator: { version: string; seed: number; params: ConverterParams };
}
```

- Corsie: `0` = verde (sinistra), `1` = rosso (centro), `2` = blu (destra).
- `locked: true` = modificato a mano nell'editor: rigenerando, **gli elementi bloccati non si toccano** e quelli generati intorno si adattano.
- Tempi in **millisecondi** dall'inizio dell'audio.

---

## 7. Conversione da N tasti a 3 corsie (`core/convert`)

Obiettivo: tenere il **ritmo identico**, la **forma** (movimenti sinistra/destra, accordi, trilli, jack) il più possibile, e restare **giocabile** su 3 tasti.

### 7.1 Preparazione
1. **Righe**: raggruppa le note con lo stesso tempo (±2 ms) in "righe". Ogni riga ha le colonne originali, eventuali hold, e la **posizione normalizzata** di ogni colonna `p = col / (K-1)` (con K=1 → 0.5).
2. **Hold**: le hold più corte di `minHoldMs` (profilo, default 180 ms o 1/2 beat, il maggiore dei due) diventano note singole.
3. **Mappa statica di partenza**: posizione corsia `{0, 0.5, 1}`. Per K dispari la colonna centrale tende al rosso. Esempi di partenza: 4K → `[V, R, R, B]` come riferimento, ma il DP sotto può spostare. 7K → `[V, V, R, R, R, B, B]`.

### 7.2 Riduzione con programmazione dinamica (Viterbi)
- Per ogni riga `i` si sceglie un **sottoinsieme di corsie** `S_i` ⊆ {V,R,B}, non vuoto, di dimensione `c_i = min(|riga_i|, maxChord(profilo))`. Al massimo 7 stati per riga, quindi è velocissimo.
- **Vincolo duro**: una corsia occupata da una hold attiva non è disponibile fino alla fine della hold (+ `holdGapMs`, default 60 ms). Massimo `maxHolds` hold contemporanee (profilo).
- **Costo** della transizione `S_{i-1} → S_i` (pesi configurabili in `ConverterParams`):
  - `w_map` × distanza tra le posizioni originali della riga (ordinate) e le corsie scelte (ordinate);
  - `w_dir` × penalità se la **direzione del movimento** si inverte: `sign(Δcentroide_originale)` contro `sign(Δcentroide_nuovo)`; penalità piena se è opposta, mezza se il movimento si perde (Δ nuovo = 0 mentre l'originale si muoveva);
  - `w_jack` × penalità se si **crea un jack** (stessa corsia ripetuta entro `jackMs`, default 130 ms) dove l'originale **non** era un jack; e viceversa penalità se un jack originale (stessa colonna ripetuta) viene spezzato;
  - `w_trill`: un trillo originale tra due colonne (A-B-A-B veloce) deve restare un trillo tra due corsie;
  - `w_balance` × penalità leggera se in una finestra di 4 s una corsia supera il 50% delle note (evita "tutto sul rosso").
- Si sceglie il percorso di costo minimo; poi le note originali della riga vengono assegnate alle corsie di `S_i` in ordine di posizione. Quando bisogna togliere note da un accordo, si tengono prima le hold, poi le colonne più esterne.

### 7.3 Densità e profili
Profili: `easy`, `medium`, `hard`, `expert`, con parametri predefiniti (modificabili):

| Param | easy | medium | hard | expert |
|---|---|---|---|---|
| maxChord | 1 | 2 | 2 | 3 |
| maxHolds | 1 | 1 | 2 | 2 |
| maxNPS (finestra 2 s) | 4 | 7 | 10 | ∞ |
| minGapSameLaneMs | 250 | 160 | 110 | 80 |
| scratchCoverage | 3% | 6% | 10% | 15% |
| faderDensity | bassa | media | alta | alta + spike |

- **Profilo automatico** per ogni difficoltà osu: in base agli NPS medi e di picco della difficoltà originale (soglie nei parametri). L'utente può cambiarlo e rigenerare.
- **Diradamento**: se una finestra supera `maxNPS`, si tolgono prima le note con **forza metrica** più bassa (vedi 5.3), mai i battere delle battute, mai le note di inizio delle hold.
- Ogni difficoltà osu diventa **un** chart Spinback (stesso nome difficoltà + profilo tra parentesi).

### 7.4 Determinismo
Tutto è deterministico: il RNG ha come seed l'hash MD5 del file `.osu`. Stessa mappa + stessi parametri = stesso chart.

---

## 8. Generazione automatica degli scratch (`core/generate/scratchGen.ts`)

### 8.1 Candidati
Si cercano segmenti lunghi da 1 a 4 beat, allineati alla griglia, con un punteggio:
1. **Dai pattern delle note** (sul chart originale a N tasti, prima della riduzione):
   - stream veloci (≥ 1/4 di beat per ≥ 1 beat) su **una o due colonne vicine** (trilli, roll, jack) → punteggio alto;
   - "fill" a fine frase (ultime 1–2 battute prima di un cambio di frase da 8 battute o di un kiai) → bonus;
   - hold lunghe con note veloci intorno → possibile **scratch sostenuto** (solo `expert`).
2. **Dall'audio** (worker di analisi, vedi 10):
   - forza degli **onset in alta frequenza** (> 4 kHz, spectral flux) e densità di transienti nel segmento → bonus se coincidono con le note.

### 8.2 Selezione e costruzione
- Si scelgono i segmenti col punteggio più alto finché si raggiunge `scratchCoverage` (percentuale della durata della canzone), con distanza minima di 2 battute tra un segmento e l'altro.
- Le note del chart a 3 corsie dentro il segmento vengono **sostituite** da colpi di scratch: un colpo per ogni nota originale quantizzata, direzione alternata `up/down/up/…`; in `easy` solo sui beat e con direzione `any`.
- **Corsia** dello scratch: verde o blu, quella dove stavano la maggior parte delle note del segmento; se stavano sul rosso, decide la direzione del pattern intorno.
- Nessuno scratch che si sovrapponga a una hold sulla stessa corsia; nessuna nota normale sulla corsia dello scratch durante il segmento.

### 8.3 Valutazione in gioco
- Un colpo di scratch è riuscito se un **colpo del piatto** (4.4) comincia entro la finestra di giudizio, con la direzione giusta (`any` = qualsiasi).
- Opzione **"Scratch con tasto"** (spenta in easy/medium, accesa di default in hard/expert): bisogna tenere premuto il tasto della corsia mentre si gira il piatto.
- Scratch sostenuto: punti in proporzione al tempo passato con `|v|` sopra soglia.

### 8.4 Suono dello scratch (scratch "vero", guidato dal piatto)
Il suono **non** è un campione fisso che parte quando colpisci la nota: è l'audio che segue il piatto **in tempo reale**, come su un vinile.

- **Scrubber in un `AudioWorklet`** (`audio/scratchWorklet.ts`): legge un frammento di audio con una velocità di riproduzione che può essere anche **negativa** (all'indietro). La velocità viene dal piatto: `rate = v × scratchGain`, con un filtro di smoothing di 5–10 ms per evitare click. Piatto fermo vuol dire rate 0, quindi silenzio, come un disco tenuto fermo con la mano. Interpolazione almeno lineare (meglio cubica) e piccolo fade alle estremità del frammento.
- **Da dove viene il suono** (il "campione" che si scratcha), in ordine di priorità:
  1. **Dalla canzone stessa** (default): per ogni segmento di scratch, il generatore sceglie un **punto di ancoraggio** di 1/2–1 beat. È l'onset più forte in banda media (voce, stab, rullante) nelle 2 battute prima del segmento, oppure l'inizio del segmento. Il frammento è letto dallo stesso `AudioBuffer` della canzone, senza copiarlo.
  2. **Campioni integrati**: 3–4 suoni "da scratch" **sintetizzati proceduralmente** al primo avvio (es. una vocale formantica "ahh", uno stab di accordo, un colpo di rumore filtrato). Nessun campione preso da dischi o giochi esistenti.
  3. **Campioni dell'utente**: file `.wav`/`.ogg` messi in `%APPDATA%/Spinback/samples/`.
- **Mix durante gli scratch**: la traccia principale si abbassa di `scratchDuckDb` (default −6 dB, con rampa da 30 ms) per tutto il segmento, poi torna su.
- **Nota mancata**: se il colpo di scratch viene mancato, lo scrubber suona comunque (il piatto è sotto le mani del giocatore) ma passa nel filtro "errore", ovattato.
- **Fuori dai segmenti**: opzione **"Scratch libero"** (spenta di default). Se è accesa, il piatto scratcha l'ultimo ancoraggio anche fuori dai segmenti, senza punti.
- **Fader e scratch insieme**: il crossfader controlla anche il volume dello scrubber (lato del "secondo disco"), così si possono fare tagli tipo *transformer*: con il fader su **L** lo scratch è muto, su **C** o **R** si sente. Opzione attivabile, accesa di default.
- **Latenza**: gli eventi del piatto arrivano al worklet via `MessagePort` appena ricevuti, senza passare dal loop di rendering. Target: meno di 20 ms dal movimento al suono (più la latenza d'uscita di Windows). Nelle impostazioni c'è un'opzione per `latencyHint: 'interactive'` e per scegliere la dimensione del buffer, se WebView2 lo permette.
- **Impostazioni**: volume scratch, `scratchGain` (sensibilità piatto→velocità), riduzione della traccia principale, sorgente predefinita (canzone / integrati / utente), scratch libero sì/no, fader che taglia lo scratch sì/no.

---

## 9. Generazione automatica del crossfader (`core/generate/faderGen.ts`)

### 9.1 Eventi
- `move`: il fader deve passare in **L / C / R** a un certo tempo e restarci fino all'evento successivo.
- `spike`: colpo rapido verso un lato e ritorno (`to`, `returnTo`, `returnTime` ≈ 1/4–1/2 beat dopo).

### 9.2 Dove metterli
- **Confini di frase**: dalla griglia, frasi da 8 battute (4 in `expert`), più l'inizio e la fine di ogni **kiai**, più i picchi della **novità energetica** (cambio forte di RMS o dello spettro tra finestre di 2 battute) calcolata dal worker.
- A ogni confine scelto (in base a `faderDensity`): `move` verso una posizione **diversa** da quella attuale, senza ripetere lo stesso schema troppe volte (es. evitare L-R-L-R per tutto il pezzo).
- **Spike** (solo `hard`/`expert`, soprattutto nei kiai): sugli accenti forti, cioè righe originali con accordi di almeno ⌈K/2⌉ note o onset forti in banda bassa (cassa), con un massimo di uno ogni 2 beat.
- Vincoli: almeno 300 ms tra due eventi; in `easy`/`medium` niente eventi fader durante un segmento di scratch.

### 9.3 Valutazione in gioco
- Il valore del fader (0..1, dopo la calibrazione) viene letto come zona: **L** < 0.25, **R** > 0.75, **C** in mezzo, con isteresi di 0.05. L'opzione Mancino inverte.
- `move`: riuscito se la zona giusta viene raggiunta entro la finestra; poi si guadagnano punti in proporzione al tempo passato nella zona giusta.
- `spike`: riuscito se si arriva al lato e si torna entro i tempi.
- **Effetto audio**: se il fader è nella zona sbagliata, la musica viene leggermente ovattata (filtro passa-basso), così il giocatore lo sente.

### 9.4 Grafica
Il fader è un **percorso** che scorre sulla highway e si sposta tra sinistra, centro e destra; gli spike sono picchi a forma di freccia. Stile originale, non copiato dal gioco.

---

## 10. Audio e analisi

### 10.1 Motore audio
- Caricamento: `convertFileSrc(path)` → `fetch` → `decodeAudioData`. Configurare lo **scope dell'asset protocol** di Tauri sulle cartelle mappe scelte e su `%APPDATA%/Spinback`.
- **Orologio della canzone**: basato su `AudioContext.currentTime`, corretto con `outputLatency`; usare `getOutputTimestamp()` per collegarlo a `performance.now()`. Tempo di gioco = tempo audio + `audioOffsetMs` (calibrazione).
- Catena: sorgente → filtro "errore/fader" (passa-basso) → filtro manopola → guadagno (con ducking durante gli scratch) → mixer → uscita.
- Seconda linea nel mixer: **scrubber scratch** (`AudioWorklet`, vedi 8.4) → filtro "errore" → guadagno controllato da volume scratch e crossfader → mixer.
- Anteprima nella selezione canzoni da `PreviewTime`.

### 10.2 Analisi (Web Worker, cache per hash dell'audio)
- Downmix mono a 22050 Hz, finestre FFT da 1024 con hop 256.
- Calcolare: **spectral flux** a tre bande (bassi < 200 Hz, medi, alti > 4 kHz) con picking degli onset; **RMS** per finestra; **novità** (distanza tra medie spettrali di finestre adiacenti da 2 battute).
- Salvare in `cache/analysis/<audioHash>.json`. La prima analisi di un brano richiede qualche secondo: mostrare una barra di avanzamento.
- La conversione deve funzionare **anche senza analisi audio** (in quel caso usa solo i pattern delle note): utile per i test e per la conversione in blocco.

---

## 11. Gioco, editor, calibrazione, UI

### 11.1 Gameplay
- Highway verticale a 3 corsie, velocità di scorrimento costante (regolabile), linea di giudizio in basso.
- Giudizi (configurabili): **Perfect** ±35 ms, **Great** ±70 ms, **Good** ±110 ms, oltre = **Miss**. Le hold vanno tenute fino a `endTime − 80 ms`.
- Punteggio: combo, moltiplicatore (×1…×4 ogni 10 note di combo), precisione %.
- **Euphoria**: generata dalle sezioni **kiai** (le frasi che la caricano sono evidenziate); con la barra piena, il tasto Euphoria raddoppia il moltiplicatore per 8 beat.
- **Zone effetti** (opzionali, generate su alcune hold lunghe in hard/expert): girando la manopola si muove un filtro sull'audio; punti bonus per il movimento.
- Errore → effetto ovattato breve sull'audio.
- Pausa (Start), riavvio rapido, schermata risultati con grafico della precisione nel tempo.

### 11.2 Calibrazione (schermata dedicata, guidata)
1. **Controller**: rifà/controlla la mappatura (4.2), poi misura: fader min/centro/max, manopola min/max, zona morta del piatto (resta fermo 2 s), soglia scratch (fai 5 scratch normali), direzione su/giù, opzione Mancino.
2. **Audio offset**: metronomo + tap a tempo sul tasto verde per 16 battiti → mediana dello scarto.
3. **Input offset visivo**: note che scorrono senza audio, premi quando toccano la linea.
Tutto in `settings.json` / `controller-profile.json`.

### 11.3 Editor
- Timeline verticale come la highway, con **forma d'onda**, griglia dei beat (snap 1/1, 1/2, 1/4, 1/8, 1/3, 1/6), corsie V/R/B, traccia scratch, traccia fader, traccia effetti/euphoria.
- Strumenti: aggiungi/sposta/elimina nota, trasforma una nota in hold trascinando, **trasforma selezione in scratch** (e viceversa), disegna eventi fader (L/C/R/spike), copia/incolla, specchia (V↔B).
- **Suono di ogni segmento di scratch**: nel pannello laterale scegli la sorgente (canzone / integrati / utente). Per la canzone, trascini l'ancoraggio sulla forma d'onda e ne regoli la lunghezza; c'è un pulsante "ascolta" e si può scratchare dal vivo col piatto mentre l'editor è in pausa.
- Riproduzione a 25/50/75/100% (con `playbackRate` del buffer, accettando il cambio di intonazione; il time-stretch non serve).
- Undo/redo illimitato (pattern command).
- Ogni elemento modificato a mano diventa `locked`. Tasto **"Rigenera intorno ai blocchi"** con i parametri del profilo (si possono cambiare dal pannello laterale, es. più scratch, meno fader).
- Test rapido: avvia il gioco dal punto in cui si trova il cursore.
- Salvataggio automatico ogni 30 s + salvataggio manuale; i chart esportati sono i `.spinback.json`.

### 11.4 Schermate
Libreria (ricerca, ordina per artista/titolo/BPM/numero di tasti, sfondo della mappa) → Selezione difficoltà (profilo, statistiche: note, NPS, % scratch, eventi fader, pulsante "Rigenera" e "Apri nell'editor") → Gioco → Risultati. Più Impostazioni, Calibrazione, HID Inspector (debug). Tutta la UI si deve poter navigare **col giradischi** (croce direzionale, verde = conferma, rosso = indietro).

---

## 12. Milestone (in ordine; un commit ciascuna)

**M0 — Base + HID Inspector**
Progetto Tauri 2 + Vite + TS + Vitest funzionante con `npm run tauri dev`. Thread HID in Rust, elenco dispositivi, schermata inspector con report esadecimale in tempo reale e procedura guidata di mappatura che salva `controller-profile.json`.
✅ *Fatto quando:* l'utente collega il dongle, completa la procedura e vede scorrere eventi decodificati (tasti, velocità piatto, fader 0..1, manopola 0..1). → **Chiedere all'utente di fare il test fisico.**

**M1 — Parser e libreria**
Parser `.osu` + griglia dei beat + test con fixture fatte a mano (4K, 7K, hold, cambi di BPM, file v4). Scansione libreria in Rust, filtro `Mode: 3`, estrazione `.osz`, indice in cache. Schermata libreria minima.
✅ *Fatto quando:* i test passano e l'app mostra le mappe mania della cartella dell'utente con titolo, difficoltà e numero di tasti.

**M2 — Convertitore a 3 corsie**
`laneReducer` (DP), gestione hold, diradamento, profili, determinismo. CLI `npm run convert -- "<cartella o .osu>"` che stampa per ogni difficoltà: K, note prima/dopo, NPS medio/picco, profilo, distribuzione per corsia, jack creati, accordi.
Test di proprietà: niente note sovrapposte sulla stessa corsia, niente note dentro una hold sulla stessa corsia, accordi ≤ maxChord, tempi ordinati, stesso input = stesso output, il ritmo è un sottoinsieme dei tempi originali.
✅ *Fatto quando:* i test passano e la CLI gira su tutta la libreria dell'utente senza errori (segnalare le mappe problematiche).

**M3 — Gioco giocabile da tastiera**
Motore audio + orologio, highway Pixi, giudizi, punteggio, schermata risultati, solo note e hold.
✅ *Fatto quando:* si gioca una canzone intera a tastiera, a tempo, a 60+ fps.

**M4 — Controller + calibrazione**
Eventi da Rust via Channel, sincronizzazione degli orologi, `InputSource` del giradischi, schermata di calibrazione completa (11.2), navigazione dei menu col giradischi.
✅ *Fatto quando:* l'utente gioca col giradischi e dopo la calibrazione percepisce i tempi giusti. → **Test fisico.**

**M5 — Scratch**
Worker di analisi audio + cache, `scratchGen` (con scelta dell'ancoraggio audio), grafica degli scratch, rilevamento dei colpi del piatto, giudizio, opzione "Scratch con tasto". **Suono dello scratch** (8.4): scrubber `AudioWorklet`, campioni integrati sintetizzati, ducking, filtro di errore, impostazioni. Aggiungere alla schermata di calibrazione una prova "scratch libero" per regolare `scratchGain`.
✅ *Fatto quando:* le mappe convertite hanno scratch in punti sensati (la CLI mostra i segmenti scelti, il motivo e l'ancoraggio audio), si giocano col piatto, e **girando il piatto si sente l'audio andare avanti e indietro seguendo la mano**, senza click e con un ritardo che l'utente non nota. → **Test fisico.**

**M6 — Crossfader**
`faderGen`, grafica del percorso, giudizio a zone, effetto audio della zona sbagliata, spike.
✅ *Fatto quando:* come M5, per il fader. → **Test fisico.**

**M7 — Editor**
Tutto il punto 11.3, rigenerazione con i `locked`.
✅ *Fatto quando:* l'utente modifica un chart generato, rigenera intorno alle modifiche senza perderle, e lo gioca.

**M8 — Rifinitura**
Euphoria, zone effetti con manopola, impostazioni complete, gestione errori (audio mancante, mappe corrotte), build `npm run tauri build` → installer Windows.
✅ *Fatto quando:* l'installer funziona su un'installazione pulita di Windows.

---

## 13. Qualità e regole di lavoro

- TypeScript `strict`, ESLint + Prettier; Rust con `clippy` senza warning.
- `src/core` coperto da test; ogni bug trovato in una mappa reale diventa una fixture di test (ridotta al minimo).
- Niente valori magici sparsi: tutti i parametri del convertitore e dei generatori stanno in `ConverterParams` con default per profilo.
- Log di debug del generatore (perché ha messo uno scratch o un movimento del fader qui) disponibili dalla CLI con `--explain`.
- Prestazioni: scansione di 5.000 mappe in meno di 10 s dopo la prima volta; conversione di una difficoltà (senza analisi audio) in meno di 200 ms.
- Non leggere né scrivere fuori dalle cartelle scelte dall'utente e da `%APPDATA%/Spinback`.
- Crea un `CLAUDE.md` corto con: comandi (dev, test, convert, build), struttura delle cartelle e lo stato delle milestone, e aggiornalo alla fine di ogni milestone.

---

## 14. Fuori dallo scopo (per ora)
Multiplayer, classifiche online, supporto osu!lazer nativo, altri controller (chitarre, DJ Hero per Xbox/Wii: il sistema a profili HID però dovrebbe permetterlo dopo), time-stretch senza cambio d'intonazione, mappe osu! non mania.
