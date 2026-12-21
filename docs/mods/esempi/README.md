# Esempi di mod

Un esempio per ogni tipo di mod. Copia una cartella in `%APPDATA%\Spinback\mods\`, premi
**Ricarica** in Opzioni → Mod e accendila. Il manuale completo è in [../manuale.md](../manuale.md)
(English: [../manual.md](../manual.md)).

| Cartella | Che cosa mostra | Campi |
| --- | --- | --- |
| [tema-neon](tema-neon/) | Colori dell'interfaccia (solo CSS) | `styles` |
| [giradischi-cubo](giradischi-cubo/) | Un giradischi con il suo corpo | `decks` |
| [palco-semplice](palco-semplice/) | Un palco con fondale e schermo | `venues`, `screen` |
| [pulsanti-diamante](pulsanti-diamante/) | Pulsanti con la parte `cap` che affonda | `pads` |
| [note-stella](note-stella/) | Note a stella (prima mesh = testa) | `notes` |
| [personaggio-pmx](personaggio-pmx/) | Un personaggio: serve un tuo `.pmx` | `characters` |
| [pannello-ciao](pannello-ciao/) | Una pagina HTML a tutto schermo, con i tasti del giradischi | `panels` |

I file `.glb` sono generati da [genera-glb.mjs](genera-glb.mjs): `node docs/mods/esempi/genera-glb.mjs`.
