# Manuale delle mod di Spinback

Una mod è una cartella con un file `mod.json` e i file che il manifesto nomina (CSS, modelli `.glb`,
personaggi `.pmx`). Spinback la legge all'avvio e quando premi **Ricarica** in Gestione mod. Gli
esempi pronti da copiare sono in [esempi/](esempi/): un mod per ogni tipo.

> Le mod sono cartelle di file: nessun loro codice gira dentro il gioco. Solo un pannello HTML può
> avere JavaScript, e resta in una pagina isolata dal resto dell'app.

## 1. Dove stanno e come si attivano

1. Apri la cartella delle mod: **Opzioni → Mod → Apri la cartella delle mod**. Di solito è
   `%APPDATA%\Spinback\mods\` (cioè `C:\Users\<nome>\AppData\Roaming\Spinback\mods\`).
2. Copia dentro una cartella del mod, per esempio `mods\tema-neon\` con dentro `mod.json`.
3. In **Opzioni → Mod** premi **Ricarica** e poi il pulsante del mod per accenderlo. Lo stato
   (acceso/spento) resta salvato in `settings.json`.
4. Se una mod è rotta, la scheda mostra il motivo: il resto delle mod funziona lo stesso.

**Modalità sicura.** Se una mod blocca l'app, avvia Spinback con l'argomento `--safe-mode`:
nessuna mod viene applicata, e puoi spegnerla dalla schermata. Per esempio crea un collegamento
a `Spinback.exe` e aggiungi `--safe-mode` al campo *Destinazione*, oppure avvia dal terminale:

```
"C:\percorso\di\Spinback.exe" --safe-mode
```

## 2. Il manifesto `mod.json`

```json
{
  "id": "tema-neon",
  "name": "Tema neon",
  "version": "1.0",
  "author": "Il tuo nome",
  "description": "Che cosa fa la mod.",
  "styles": "css/tema.css",
  "decks":  [ { "id": "cubo", "name": "Cubo viola", "file": "deck.glb" } ],
  "venues": [ { "id": "palco", "name": "Palco", "file": "palco.glb",
                "screen": { "y": 3.2, "z": -6.4, "fill": [6, 3.4] } } ],
  "characters": [ { "id": "dj", "name": "Dj", "file": "PMX/modello.pmx", "height": 2.9 } ],
  "pads":  [ { "id": "diamante", "name": "Diamante", "file": "pulsante.glb" } ],
  "notes": [ { "id": "stella", "name": "Stella", "file": "nota.glb" } ]
}
```

| Campo | Obbligatorio | Note |
| --- | --- | --- |
| `id` | sì | Solo lettere minuscole, cifre e `-`; non all'inizio né alla fine; al massimo 40 caratteri. Deve essere unico tra le mod. |
| `name` | sì | Il nome che vedi in Gestione mod e nelle scelte. |
| `version`, `author`, `description` | no | Solo testo, mostrato nella scheda. |
| `styles` | no | Un file `.css` nella cartella. Massimo 512 KB. |
| `decks`, `venues`, `characters`, `pads`, `notes` | no | Liste di voci. Ogni voce ha `id` (come sopra), `name` e `file`. |

Ogni `id` di voce deve essere unico **dentro la mod**. Il nome completo di una voce, quello che
usa l'app, è `mod:<id mod>:<id voce>` (per esempio `mod:tema-neon:cubo`).

I percorsi `file` sono relativi alla cartella della mod: niente `..`, niente percorsi assoluti.
Il file deve avere l'estensione giusta (`.glb` per i modelli, `.pmx` per i personaggi) e non
superare la dimensione massima: 30 MB per un `.glb`, 80 MB per un `.pmx` (senza le texture).

Se qualcosa non va, la mod non si applica e Gestione mod dice perché. Gli errori più comuni:

- **mod.json non valido**: JSON con una virgola di troppo o un apice mancante.
- **id non valido**: maiuscole, spazi o caratteri speciali.
- **id ripetuto**: due voci della stessa mod hanno lo stesso `id`.
- **file mancante** o **percorso non valido**: il file non c'è o è fuori dalla cartella.
- **file troppo grande**.
- **altezza o schermo non validi**: per i personaggi l'altezza deve essere positiva; per il palco
  `fill`, se c'è, deve avere due numeri positivi.

Un errore in una voce fa saltare **tutta la mod** che la contiene (un file mancante del personaggio
spegne anche i suoi giradischi, se ne ha). Per questo conviene avere una mod per ogni pezzo.

## 3. Stili (`styles`)

Il foglio CSS viene aggiunto in fondo alla pagina quando la mod è accesa: vince su quello
dell'app. Il modo più semplice è cambiare le variabili dell'interfaccia in `:root`:

```css
:root {
  --accent: #00ffc8;     /* colore principale: pulsanti, selezioni, bagliori */
  --accent-2: #ff2fd1;
  --accent-3: #ffe14d;
}
```

Per cambiare altro (sfondi, bordi, forme dei pulsanti) serve il selettore della parte da cambiare.
Il codice dell'interfaccia è in `src/ui/*.css` nel repository di Spinback: i nomi delle classi lì
sono gli stessi che il CSS della mod può usare. Le variabili di base sono in `src/ui/styles.css`
(`--bg`, `--panel`, `--text`, `--line`, `--accent`…).

Consigli: tieni il foglio piccolo, cambia poche cose per volta, e ricorda che un selettore può
cambiare con una nuova versione di Spinback.

## 4. Modelli 3D (`.glb`)

Tutti i modelli sono file **glTF 2.0 binari** (`.glb`). Si esportano da Blender (File → Export →
glTF 2.0, formato *glTF Binary (.glb)*), da Maya, da Unity e simili. Consigli per l'esportazione:

- **Unità**: metri. Y è in alto. Applica le trasformazioni (scala, rotazione) prima di esportare.
- **Materiali**: colore e texture integrate nel `.glb` vanno bene. I colori dei pulsanti e delle
  note sono decisi dal gioco (vedi sotto), quindi per quelli conta soprattutto la forma.
- **Peso**: massimo 30 MB. Con qualche migliaio di triangoli un giradischi o un pulsante stanno
  largamente; un palco può essere più grande, ma non esagerare: deve girare in tempo reale.

I quattro tipi di modello hanno regole diverse per la scala. Questa è la tabella di riferimento;
i valori di serie sono quelli usati dall'app.

| Tipo | Chi scala | Dove sta | Riferimento di serie |
| --- | --- | --- | --- |
| **Giradischi** (`decks`) | nessuno: usa le unità del file | base su y = 0, centrata sull'origine (x = 0, z = 0) | base 2,6 × 2,2; piatto a `platter` = `[-0.18, 0.36, 0]`; il disco è largo circa 2 unità |
| **Palco** (`venues`) | nessuno: usa le unità del file | pavimento con la faccia alta a y = 0; il DJ sta davanti, lo schermo sta al fondo (z negativo) | lo schermo del club è a z ≈ -8,5; deserto e bosco hanno lo schermo a y = 4,1 |
| **Pulsante** (`pads`) | l'app: scala la larghezza a 0,86 | la base mette il fondo del file a y = 0 | pulsante di serie di diametro 0,86 |
| **Nota** (`notes`) | l'app: scala la testa a 0,7 di larghezza e la centra | il file è centrato automaticamente | testa di serie di diametro 0,68 |
| **Personaggio** (`characters`) | l'app: scala il modello all'altezza `height` | in piedi su y = 0, guarda verso +z | `height` di default 2,9 (come i DJ di serie) |

### Giradischi (`decks`)

Il corpo del giradischi: la base poggia su y = 0 e il centro della base sta sull'origine. Il
disco, l'anello e i tre pulsanti li disegna il gioco sopra il corpo; il disco va dove dice
`platter` (default `[-0.18, 0.36, 0]`). Se il tuo corpo è alto diversamente, imposta `platter`
così che il disco stia sulla sua superficie. Esempio: [giradischi-cubo](esempi/giradischi-cubo/).

**Orientamento.** Il DJ sta dal lato −z e il pubblico dal lato +z. La scena gira il giradischi di 180°
verso il DJ, quindi modellalo come quello di serie: il braccio e il cursore del pitch dal lato +z (verso
il pubblico). Così la testina punta al DJ.

### Palco (`venues`)

Il `.glb` è tutto l'ambiente: porta il suo pavimento (la faccia alta a y = 0) e le sue pareti.
Il DJ e la console li mette l'app. Lo **schermo** del video va in `screen`:

- `y`: altezza del centro dello schermo (es. `3.2`).
- `z`: profondità. Lo schermo guarda verso il pubblico, quindi sta al fondo: z negativo. Mettilo
  un po' davanti alla tua parete (es. parete a z = -6.9, schermo a z = -6.4).
- `fill` (facoltativo): `[larghezza, altezza]` in unità. Il video riempie quell'area, ritagliato,
  come il muro a LED del club. Senza `fill` il video è in una cornice, come quelli di bosco e
  deserto (che usano y = 4,1 e z = -6,4).

In VR il giocatore guarda il pubblico, quindi l'app mette da sola un altro schermo davanti a lui,
in alto dietro la folla. Se una parete del modello lo copre, lo avvicina: non devi fare nulla.

Esempio: [palco-semplice](esempi/palco-semplice/).

### Pulsanti (`pads`)

Sono i tre pulsanti sulla linea di colpo, uno per corsia. Il file è un solo modello, che l'app
scala a 0,86 di larghezza e appoggia sul fondo a y = 0.

- Il **nodo chiamato `cap`** è la parte che affonda quando il giocatore preme. Il resto resta
  fermo (la base). Il nodo deve avere questo nome esatto.
- Il **colore di `cap`** lo decide il gioco: prende il colore della corsia e si illumina quando si
  colpisce. Il colore che metti nel file per `cap` non conta.
- Senza nodo `cap` il pulsante è fermo, ma compare comunque.
- Il `cap` affonda di circa 0,045 unità sul pulsante di serie: fai che sia alto qualche
  centimetro, altrimenti l'affondamento si vede poco.

Esempio: [pulsanti-diamante](esempi/pulsanti-diamante/).

### Note (`notes`)

La forma della nota che scende sulla pista. **La prima mesh del file è la testa**: le altre
mesh vengono ignorate. L'app la scala a 0,7 di larghezza e la centra.

- Il **colore** lo decide il gioco (la nota prende il colore della corsia): il colore del file
  non si vede. Conta la forma.
- Tienila piatta: appoggiata sulla pista si legge meglio. Lo spessore è la sua altezza nel file.
- Il dischetto sopra la testa (il tappo) è quello di serie.

Esempio: [note-stella](esempi/note-stella/).

### Personaggi PMX (`characters`)

Un personaggio è un modello **PMX** (formato MikuMikuDance, con le sue texture). Il file `.pmx`
va indicato in `file`, e le texture che il PMX nomina devono stare **dentro la cartella della
mod**, a percorsi relativi al file `.pmx`. Esempio di cartella:

```
personaggio/
  mod.json
  PMX/
    modello.pmx
    texture/
      capelli.png
      viso.png
```

- `height` è l'altezza in unità (default 2,9). Il modello viene scalato su quell'altezza, in piedi
  su y = 0, con il viso verso +z.
- Il personaggio sostituisce il DJ scelto in Personalizza. Finché il file non è caricato si vede il
  DJ di serie.
- Il ballo è procedurale: il busto sale sul battito, la testa annuisce, le braccia scendono sul
  banco. Non ci sono file di movimento (VMD), fisica di capelli o gonne, né cinematica inversa.
- Le texture che non si trovano dentro la mod vengono saltate: il materiale resta semplice.

Esempio: [personaggio-pmx](esempi/personaggio-pmx/) (la cartella non contiene il PMX: va messo lì).

**Diritti.** Usa solo modelli che hai creato tu o di cui hai i diritti per uso privato. Non
distribuire mod con personaggi di altri (per esempio VTuber, personaggi di giochi o di anime) senza
permesso, e non metterli nei repository pubblici.

## 4b. Pannelli HTML (`panels`)

Un pannello è una pagina HTML che si apre a tutto schermo sopra l'app, da **Opzioni → Mod**,
con il pulsante **Apri** accanto al pannello di un mod acceso. Il file è dichiarato così:

```json
"panels": [ { "id": "ciao", "name": "Ciao", "file": "panel.html" } ]
```

- La pagina gira in un **riquadro isolato** (sandbox): ha script e CSS suoi, ma non può toccare
  l'app, i file di Spinback o le impostazioni. Può usare altri file della sua cartella (immagini,
  CSS, script): i percorsi sono relativi alla pagina.
- Il **giradischi funziona nel pannello**: frecce, piatto, verde (Invio), blu, euphoria, start e
  select arrivano alla pagina come messaggi; **rosso** (o Esc) chiude il pannello.
- Il pannello può solo **chiudersi**. Non c'è altra API: non legge il profilo né le partite.
  Attenzione: il riquadro non blocca la rete, quindi una pagina può comunque caricare risorse da
  internet. Non mettere script o link esterni in una mod che distribuisci.
- Il file pesa al massimo 512 KB. Il pannello è `.html`: un altro tipo di file viene rifiutato.

I messaggi (vedi `core/mods/panel.ts`):

| Verso | Messaggio | Significato |
| --- | --- | --- |
| app → pannello | `{ type: 'spinback:key', key }` | un tasto: `ArrowUp`, `ArrowDown`, `ArrowLeft`, `ArrowRight`, `Enter`, `NavBlue`, `NavEuphoria`, `NavStart`, `NavSelect` |
| pannello → app | `{ type: 'spinback:close' }` | chiude il pannello |

Esempio minimo, da [pannello-ciao](esempi/pannello-ciao/):

```js
window.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'spinback:key') console.log(e.data.key);
});
// per chiudere:
window.parent.postMessage({ type: 'spinback:close' }, '*');
```

Con il pannello aperto i menu sotto non si muovono: tutti i tasti del giradischi vanno alla pagina.

## 5. Sicurezza e limiti

- Una mod non esegue codice fuori dal suo pannello: CSS e modelli 3D sono dati; un pannello è una pagina isolata nel suo riquadro.
- Limiti di dimensione: 512 KB per il CSS e per una pagina di pannello, 30 MB per `.glb`, 80 MB per `.pmx`.
- I file di una mod vengono letti solo quando la mod è accesa.

## 6. Per chi crea le mod

1. Copia un esempio da [esempi/](esempi/), rinominalo e cambia `id`.
2. Cambia il modello (o il CSS). Mantieni i nomi speciali: `cap` per i pulsanti, la prima mesh per
   le note.
3. Metti la cartella in `%APPDATA%\Spinback\mods\`, premi **Ricarica** in Gestione mod e accendila.
4. Se non si vede, controlla il messaggio di errore nella scheda della mod, poi prova in
   modalità sicura per capire se è la mod.

I modelli d'esempio si rigenerano con `node docs/mods/esempi/genera-glb.mjs`: lo script scrive
i `.glb` di tutti gli esempi e si può leggere per vedere come sono fatti.
