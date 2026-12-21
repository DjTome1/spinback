# Spinback mods manual

A mod is a folder with a `mod.json` file and the files it names (CSS, `.glb` models, `.pmx`
characters). Spinback reads it at start-up and when you press **Reload** in Mod management.
Ready-to-copy examples, one per kind of mod, are in [examples/](esempi/).

> Mods are folders of data: none of their code runs inside the game. Only an HTML panel can have
> JavaScript, and it stays in a page isolated from the rest of the app.

## 1. Where they live and how to switch them on

1. Open the mods folder: **Options → Mods → Open the mods folder**. It is usually
   `%APPDATA%\Spinback\mods\` (that is `C:\Users\<name>\AppData\Roaming\Spinback\mods\`).
2. Copy a mod folder in, for example `mods\neon-theme\` with its `mod.json` inside.
3. In **Options → Mods** press **Reload**, then the button of the mod to switch it on. The on/off
   state is saved in `settings.json`.
4. If a mod is broken, its card shows the reason; the other mods still work.

**Safe mode.** If a mod stops the app, start Spinback with `--safe-mode`: no mod is applied, and
you can switch them off from the screen. For example, add `--safe-mode` to the *Target* field of a
shortcut to `Spinback.exe`, or run from a terminal:

```
"C:\path\to\Spinback.exe" --safe-mode
```

## 2. The manifest `mod.json`

```json
{
  "id": "neon-theme",
  "name": "Neon theme",
  "version": "1.0",
  "author": "Your name",
  "description": "What the mod does.",
  "styles": "css/theme.css",
  "decks":  [ { "id": "cube", "name": "Purple cube", "file": "deck.glb" } ],
  "venues": [ { "id": "stage", "name": "Stage", "file": "stage.glb",
                "screen": { "y": 3.2, "z": -6.4, "fill": [6, 3.4] } } ],
  "characters": [ { "id": "dj", "name": "DJ", "file": "PMX/model.pmx", "height": 2.9 } ],
  "pads":  [ { "id": "diamond", "name": "Diamond", "file": "pad.glb" } ],
  "notes": [ { "id": "star", "name": "Star", "file": "note.glb" } ]
}
```

| Field | Required | Notes |
| --- | --- | --- |
| `id` | yes | Only lowercase letters, digits and `-`; not at the ends; at most 40 characters. Unique among mods. |
| `name` | yes | The name you see in Mod management and in the choices. |
| `version`, `author`, `description` | no | Text, shown on the card. |
| `styles` | no | One `.css` file in the folder. At most 512 KB. |
| `decks`, `venues`, `characters`, `pads`, `notes` | no | Lists of entries. Each entry has `id` (as above), `name` and `file`. |

Each entry `id` must be unique **within the mod**. The full name the app uses is
`mod:<mod id>:<entry id>` (for example `mod:neon-theme:cube`).

`file` paths are relative to the mod folder: no `..`, no absolute paths. The file must have the
right extension (`.glb` for models, `.pmx` for characters) and stay under the size limit: 30 MB
for a `.glb`, 80 MB for a `.pmx` (without its textures).

If something is wrong, the mod is not applied and Mod management says why. The common errors:

- **invalid mod.json**: a trailing comma or a missing quote.
- **invalid id**: capitals, spaces or special characters.
- **id used twice**: two entries of the same mod share an `id`.
- **file missing** or **invalid path**: the file is not there, or it is outside the folder.
- **file too large**.
- **invalid height or screen**: a character's height must be positive; a venue's `fill`, if
  present, must have two positive numbers.

An error in one entry stops **the whole mod** that contains it (a missing character file also
switches off the decks of that mod). So keep one kind of piece per mod when you can.

## 3. Styles (`styles`)

The stylesheet is added at the end of the page while the mod is on, so it wins over the app's
own. The simplest way is to change the interface variables in `:root`:

```css
:root {
  --accent: #00ffc8;     /* main colour: buttons, selections, glows */
  --accent-2: #ff2fd1;
  --accent-3: #ffe14d;
}
```

To change more (backgrounds, borders, button shapes) you need the selector of that part. The
interface CSS is in `src/ui/*.css` in the Spinback repository: the class names there are the ones
your CSS can use. The base variables are in `src/ui/styles.css` (`--bg`, `--panel`, `--text`,
`--line`, `--accent`…).

Advice: keep the stylesheet small, change a few things at a time, and remember that a selector can
change with a new version of Spinback.

## 4. 3D models (`.glb`)

All models are **binary glTF 2.0** (`.glb`). Export them from Blender (File → Export → glTF 2.0,
format *glTF Binary (.glb)*), Maya, Unity or similar. Export tips:

- **Units**: metres. Y is up. Apply transforms (scale, rotation) before exporting.
- **Materials**: colours and textures embedded in the `.glb` are fine. The colours of pads and
  notes are set by the game (see below), so for those the shape is what matters.
- **Size**: at most 30 MB. A few thousand triangles are plenty for a turntable or a pad; a venue
  can be bigger, but it must still run in real time.

The four kinds of model scale differently. This is the reference table; the defaults are the
values the app uses.

| Kind | Who scales | Where it stands | Built-in reference |
| --- | --- | --- | --- |
| **Turntable** (`decks`) | nobody: the file's units are used | base on y = 0, centred on the origin (x = 0, z = 0) | base 2.6 × 2.2; platter at `platter` = `[-0.18, 0.36, 0]`; the record is about 2 units across |
| **Venue** (`venues`) | nobody: the file's units are used | floor with its top face at y = 0; the DJ stands in front, the screen is at the back (negative z) | the club screen is at z ≈ -8.5; desert and forest screens are at y = 4.1 |
| **Pad** (`pads`) | the app: scales the width to 0.86 | the base puts the bottom of the file at y = 0 | built-in pad of 0.86 diameter |
| **Note** (`notes`) | the app: scales the head to 0.7 width and centres it | centred automatically | built-in head of 0.68 diameter |
| **Character** (`characters`) | the app: scales the model to `height` | standing on y = 0, facing +z | default `height` 2.9 (like the built-in DJs) |

### Turntable (`decks`)

The turntable body: the base stands on y = 0 and the centre of the base is on the origin. The
record, the ring and the three buttons are drawn by the game on top of the body; the record goes
where `platter` says (default `[-0.18, 0.36, 0]`). If your body is at a different height, set
`platter` so the record sits on its surface. Example: [deck-cube](esempi/giradischi-cubo/).

**Orientation.** The DJ stands on the −z side and the crowd on the +z side. The scene turns the
turntable 180° towards the DJ, so model it like the built-in one: the tonearm and the pitch slider
on the +z side (towards the crowd). That way the tonearm head points at the DJ.

### Venue (`venues`)

The `.glb` is the whole environment: it brings its own floor (top face at y = 0) and walls. The
app places the DJ and the booth. The **screen** for the video goes in `screen`:

- `y`: height of the centre of the screen (for example `3.2`).
- `z`: depth. The screen faces the crowd, so it is at the back: negative z. Put it a little in
  front of your wall (for example wall at z = -6.9, screen at z = -6.4).
- `fill` (optional): `[width, height]` in units. The video fills that area, cropped, like the club's
  LED wall. Without `fill` the video sits in a frame, like the forest and desert venues (which use
  y = 4.1 and z = -6.4).

In VR the player looks at the crowd, so the app adds another screen in front of them, high up
behind the audience. If a wall of the model hides it, it comes closer: nothing to do on your side.

Example: [venue-stage](esempi/palco-semplice/).

### Pads (`pads`)

These are the three buttons on the hit line, one per lane. The file is one model, which the app
scales to 0.86 width and stands on y = 0.

- The **node named `cap`** is the part that sinks when the player presses. The rest stays still
  (the base). The node must have exactly this name.
- The **colour of `cap`** is set by the game: it takes the lane colour and lights up when hit. The
  colour you put in the file for `cap` does not matter.
- Without a `cap` node the pad is still, but it still appears.
- The `cap` sinks about 0.045 units on the built-in pad: make it a few centimetres high, or the
  movement barely shows.

Example: [pads-diamond](esempi/pulsanti-diamante/).

### Notes (`notes`)

The shape of the note that falls down the track. **The first mesh of the file is the head**: other
meshes are ignored. The app scales it to 0.7 width and centres it.

- The **colour** is set by the game (the note takes its lane colour): the file's colour is not
  visible. Only the shape counts.
- Keep it flat: lying on the track it reads better. Its thickness is its height in the file.
- The small disc on top of the head (the cap) is the built-in one.

Example: [note-star](esempi/note-stella/).

### PMX characters (`characters`)

A character is a **PMX** model (MikuMikuDance format, with its textures). Name the `.pmx` file in
`file`; the textures it refers to must be **inside the mod folder**, at paths relative to the `.pmx`
file. Example folder:

```
character/
  mod.json
  PMX/
    model.pmx
    texture/
      hair.png
      face.png
```

- `height` is the height in units (default 2.9). The model is scaled to that height, standing on
  y = 0, its face towards +z.
- The character replaces the chosen DJ in Customise. Until the file has loaded, the built-in DJ is
  shown.
- The dance is procedural: the torso rises on the beat, the head nods, the arms rest on the desk.
  There are no motion files (VMD), no hair or skirt physics, and no inverse kinematics.
- Textures not found inside the mod are skipped: the material stays plain.

Example: [pmx-character](esempi/personaggio-pmx/) (its folder has no PMX file: you put yours there).

**Rights.** Only use models you made or have the rights to use privately. Do not distribute mods
with other people's characters (for example VTubers, game or anime characters) without permission,
and do not put them in public repositories.

## 4b. HTML panels (`panels`)

A panel is an HTML page that opens full screen over the app, from **Options → Mods**, with the
**Open** button next to the panel of a mod that is on. It is declared like this:

```json
"panels": [ { "id": "hello", "name": "Hello", "file": "panel.html" } ]
```

- The page runs in an **isolated frame** (sandbox): it has its own scripts and CSS, but it cannot
  touch the app, Spinback's files or the settings. It can use other files of its folder (images,
  CSS, scripts): paths are relative to the page.
- The **turntable works in the panel**: arrows, platter, green (Enter), blue, euphoria, start and
  select arrive at the page as messages; **red** (or Esc) closes the panel.
- The panel can only **close itself**. There is no other API: it cannot read the profile or the
  plays. Note that the frame does not block the network, so a page can still load resources from the
  internet. Do not put external scripts or links in a mod you distribute.
- The file is at most 512 KB. It must be `.html`: other file types are refused.

The messages (see `core/mods/panel.ts`):

| Direction | Message | Meaning |
| --- | --- | --- |
| app → panel | `{ type: 'spinback:key', key }` | a key: `ArrowUp`, `ArrowDown`, `ArrowLeft`, `ArrowRight`, `Enter`, `NavBlue`, `NavEuphoria`, `NavStart`, `NavSelect` |
| panel → app | `{ type: 'spinback:close' }` | closes the panel |

A minimal example, from [panel-hello](esempi/pannello-ciao/):

```js
window.addEventListener('message', (e) => {
  if (e.data && e.data.type === 'spinback:key') console.log(e.data.key);
});
// to close:
window.parent.postMessage({ type: 'spinback:close' }, '*');
```

With a panel open the menus underneath do not move: every key of the turntable goes to the page.

## 5. Safety and limits

- A mod runs no code outside its panel: CSS and 3D models are data; a panel is a page isolated in its frame.
- Size limits: 512 KB for CSS and for a panel page, 30 MB for `.glb`, 80 MB for `.pmx`.
- A mod's files are read only while the mod is on.

## 6. For people making mods

1. Copy an example from [examples/](esempi/), rename it and change its `id`.
2. Change the model (or the CSS). Keep the special names: `cap` for pads, and the first mesh for
   notes.
3. Put the folder in `%APPDATA%\Spinback\mods\`, press **Reload** in Mod management and switch it on.
4. If nothing shows, check the error on the mod's card, then try safe mode to see whether the mod
   is the cause.

The example models are generated by `node docs/mods/esempi/genera-glb.mjs`: the script writes the
`.glb` of all examples, and you can read it to see how they are built.
