# Spinback

**English** · [Italiano](README.it.md)

[![Latest version](https://img.shields.io/github/v/release/DjTome1/spinback?label=version)](https://github.com/DjTome1/spinback/releases/latest)
[![Downloads](https://img.shields.io/github/downloads/DjTome1/spinback/total?label=downloads)](https://github.com/DjTome1/spinback/releases)
[![Checks](https://github.com/DjTome1/spinback/actions/workflows/ci.yml/badge.svg)](https://github.com/DjTome1/spinback/actions/workflows/ci.yml)
[![MIT](https://img.shields.io/badge/licence-MIT-blue)](LICENSE)
![Windows 10 | 11](https://img.shields.io/badge/Windows-10%20%7C%2011-0078D4)

Spinback is a Windows desktop rhythm game. It takes your **osu!mania** maps, converts them to
**3 lanes** and lets you play them with the **DJ Hero turntable for PS3**: buttons, scratches (with
sound) and crossfader. No turntable? The keyboard works too.

You can also play it in **[virtual reality](#virtual-reality)**, line songs up in
**[setlists](#setlists)**, and change it with **[mods](#mods)**: characters, turntables, venues, buttons,
notes and colours.

**[Download the installer for Windows](https://github.com/DjTome1/spinback/releases/latest)** · [What's new](CHANGELOG.md)

![The track during a song: three lanes, scratches, and the green lane moved out by the crossfader](docs/gameplay.png)

## Why it exists

DJ Hero is one of the games I grew up with. I wanted to play it again, and to give its turntable
something to do: without the game, it is just a nice piece of plastic. Instead of copying the original I
went for something that can keep growing: osu!mania players have made thousands of maps, and here they
become new songs for an old controller.

If you still have that turntable in a drawer, this is for you too.

## Read this first: it is 100% vibe coded

I had the idea, tried every version with the real turntable and said what I liked and what I didn't.
**All the code was written by an AI** (Claude, through Claude Code). I did not write it, and
**I have no idea how it works inside**.

So:

- if you ask me a technical question about the code, I probably can't answer it;
- there are automated tests, but nobody has reviewed the code line by line: expect odd choices;
- if you know what you are doing, your help is worth a lot here.

## Contributions are very welcome

I would love people to **create and add parts to the game**. You don't need to ask first: fork it, try
something, open a pull request. Bug reports and ideas in the issues are just as useful.

Some places to start:

| Idea                                                  | Where to look                                                                        |
| ----------------------------------------------------- | ------------------------------------------------------------------------------------ |
| A mod, without touching the code                      | [Mod manual](docs/mods/manual.md) and [examples](docs/mods/esempi/)                   |
| New DJs, turntables, places, buttons, themes          | `src/core/progress/cosmetics.ts`, then `src/scene/` (3D models) or `src/game/pads.ts` |
| New achievements                                      | `src/core/progress/achievements.ts`                                                  |
| Better 3-lane conversion                              | `src/core/convert/`                                                                  |
| Better generated scratches and crossfader             | `src/core/generate/`                                                                 |
| Other controllers (Xbox or Wii turntables, MIDI, ...) | `src-tauri/src/hid/`, `src/core/controller/`, `src/input/`                           |
| Translations, new or to be corrected                  | `src/locales/`, see [below](#translate-it)                                           |

Before a pull request, run `npm run check`: it must pass. Please don't add maps, songs, or anything
taken from DJ Hero, osu! or other games. Everything in the repository has to be original or freely
licensed.

[`CLAUDE.md`](CLAUDE.md) is the map of the code and lists every decision taken so far;
[`SPEC.md`](SPEC.md) is the original specification. Both are in Italian. Using an AI to contribute is
fine, of course: just try your change before sending it.

### Translate it

The app speaks Italian, English, Japanese, Korean and Simplified Chinese. The last three were translated
by an AI and no native speaker has checked them yet: if a sentence sounds odd, please correct it.

Every text of the app is in one file per language, `src/locales/<language>.json`. To add one:

1. copy `en.json` to the code of your language, for example `fr.json`, and translate the values on the
   right. Leave the keys, the `{names}`, the `<tags>` and the `**` as they are;
2. import it and add its line to `LANGUAGES` in `src/core/i18n/index.ts`.

Missing texts appear in English, so even half a translation is useful. `npm test` tells you if a
placeholder got lost.

## What's in the game

- Converts 4K to 8K+ maps to three lanes, in four profiles (easy, medium, hard, expert), and
  generates scratches and crossfader moves from the patterns and the audio.
- Song selection as a crate of records or a grid, with search, filters and sorting.
- Crossfader that moves the lanes, euphoria (while it runs the crossfader plays by itself), combos,
  multiplier, results and records.
- The video of the map (mp4) plays on the venue's big screen, behind the DJ.
- Virtual reality: the whole app in the headset, from the menus to the results, with the crowd all around.
  See [below](#virtual-reality).
- Mods: your own characters, turntables, venues, buttons, notes, colours and panels. See [below](#mods).
- Setlists: up to 10 songs one after another. See [below](#setlists).
- Two players on one PC, side by side: two turntables, a turntable and a keyboard, two keyboards, or
  one keyboard split in half. Each picks their own profile.
- Two players on two PCs, on the same network or over the internet. See
  [below](#two-players-over-the-network).
- Interactive tutorial and calibration of the turntable, audio and video delay.
- Career with levels, achievements and things to unlock: DJs, turntables, places, buttons.
- Map downloads from the public osu! mirrors (osu.direct, catboy.best), with search, filters and
  previews. The app goes on the internet only here and in the games over the network, never by itself.
- Maps from scratch: pick a song, the app finds its tempo and drafts the notes, you finish them in
  the editor.
- Editor to adjust the generated charts.
- Menus that work with the turntable alone, apart from a few things listed [below](#turntable-in-the-menus).
- Interface in English, Italian, Japanese, Korean and Simplified Chinese.

Your osu! files are only read, never changed.

## What you need

- Windows 10 or 11.
- Some osu!mania maps: folders with `.osu` files and their audio, or `.osz` files. **No maps or songs
  are included.**
- Optional: the PS3 DJ Hero turntable with its USB dongle. It is the only controller tested.
- Optional: a VR headset connected to the PC.

## Download

1. Open the [latest release](https://github.com/DjTome1/spinback/releases/latest) and download `Spinback_<version>_x64-setup.exe`.
2. Run it. The installer is not signed, so Windows may show "Windows protected your PC": press
   **More info → Run anyway**.
3. Open **Spinback** from the Start menu, then go on with the [first run](#first-run).

To update, install the new version over the old one: settings, records and charts stay. What changes in
each version is in the [changelog](CHANGELOG.md).

## Install from source

To work on the code, or to try what is not in a release yet.


1. Install the tools. In PowerShell:

   ```powershell
   winget install Git.Git
   winget install OpenJS.NodeJS.LTS
   winget install Rustlang.Rustup
   winget install Microsoft.VisualStudio.2022.BuildTools --override "--wait --passive --add Microsoft.VisualStudio.Workload.VCTools --includeRecommended"
   ```

   You need Node.js 22.13 or later in the 22 line, or 24. Windows 11 already has WebView2; on Windows 10
   it may have to be [installed](https://developer.microsoft.com/microsoft-edge/webview2/).

2. Close and reopen PowerShell, then use the green **Code** button on GitHub to copy the address of
   the repository:

   ```powershell
   git clone <repository address> spinback
   cd spinback
   npm install
   ```

## Start it

**To try it or work on it:**

```powershell
npm run tauri dev
```

The first start compiles everything and takes a few minutes; the next ones are quick.

**To build the installer yourself:**

```powershell
npm run tauri build
```

The installer ends up in `src-tauri/target/release/bundle/nsis/`. Run it, then open **Spinback** from
the Start menu. It is not signed, so Windows may show a "Windows protected your PC" warning.

## First run

The app follows the language of Windows, or uses English if yours is missing. You can change it in
**Options → Settings → General**.

1. **Options → Settings → General**: add the folder with your maps, then wait for the scan. A large
   library takes a few minutes the first time.
2. Turntable: plug in the dongle and open **Options → Calibration**. The guided setup asks you to
   press and move each control, because nothing about the controller is assumed.
3. **Play → Tutorial**, then **Play → Choose a song**.

### Turntable in the menus

While a turntable is connected, the bottom of each screen says what its buttons do.

| Control       | Action                                                                |
| ------------- | --------------------------------------------------------------------- |
| D-pad         | Move in that direction, change a slider; hold it to keep going        |
| Platter       | Scroll                                                                |
| Green / red   | Choose / back                                                         |
| Blue          | Next tab; song selection: profile; main menu: go to the song playing  |
| Euphoria      | Song preview; in the main menu, play and pause                        |
| Start         | In the song selection: filters, sorting, editor and game options      |
| Select        | Main menu                                                             |

Green on a text opens an on-screen keyboard. Mouse and keyboard are still needed to pick files and
folders, to write charts in the editor and to map the turntable.

### Keyboard

| Key                | Action               |
| ------------------ | -------------------- |
| S D F or J K L     | The three lanes      |
| ↑ ↓                | Scratch              |
| ← →                | Crossfader           |
| Space              | Euphoria             |
| Q E                | Effects knob         |
| F1 F2, mouse wheel | Volume               |
| F3 F4              | Scroll speed         |
| Esc                | Pause                |

Two players sharing one keyboard (positions of a US keyboard, the app shows the keys of yours):

| Action       | Left player | Right player |
| ------------ | ----------- | ------------ |
| Lanes        | F G H       | K L ;        |
| Scratch      | W S         | ↑ ↓          |
| Crossfader   | A D         | ← →          |
| Euphoria     | Space       | Enter        |
| Effects knob | Q E         | O P          |

Many keyboards miss some keys when several are held at once. With two keyboards each player has a
whole one, with the keys of the first table.

## Setlists

**Play → Setlists**: line up to 10 songs, each with its own profile, and play them one after another.
Between one song and the next there are 15 seconds, in which you hear a preview and see the title and the
score to beat. Green starts at once, red stops the countdown. At the end there is a summary of the night.
Each song counts as a normal game, for records and levels.

## Virtual reality

![The view from the headset: the decks under your hands, the track in the middle and the crowd in front](docs/vr.png)

With the headset on, you stand where the DJ does: the decks, the track and the crowd are in front of you,
you see your character's hands playing, and the video of the map is behind the crowd. The menus are in the
headset too.

1. Connect the headset to the PC and start its program. The game has been tried with Virtual Desktop.
2. Press **Play → Enter VR** with the mouse or Enter: the turntable's green button is not enough here. You
   can also enter from the pause menu of a song.
3. Play as usual, with the turntable or the keyboard. The headset's controllers are not needed or used.

To leave: **Play → Leave VR**. Taking the headset off during a song pauses it. The tutorial, two player
games and the editor's test stay flat, on a panel in front of you.

## Mods

A mod is a folder with a `mod.json` file and its own files. It can bring:

- the colours and style of the interface (CSS);
- turntables, venues, buttons and note shapes, as `.glb` models;
- MMD characters in `.pmx` format, who dance to the beat in place of the DJ;
- HTML panels that open full screen, isolated from the rest of the app.

To use one: **Options → Mods → Open the mods folder**, copy its folder there, press **Reload** and turn it
on. Characters and models are then chosen in **Career → Customize**. If a mod stops the app, start
`Spinback.exe --safe-mode`: it runs without any mod.

To make your own there are the [manual](docs/mods/manual.md) and an [example](docs/mods/esempi/) of each
kind. If you use models made by others, respect their licence.

## Two players over the network

Each plays on their own PC, with their own track and audio, and sees the other's points. Both need the
same version of Spinback.

1. One opens **Play → Two players → Over the network → Open a room**. The first time Windows asks whether to
   let Spinback through the firewall: say yes.
2. The other goes to the same screen. On the same network the room shows up by itself; otherwise type
   the address. Whoever opened the room decides who comes in.
3. The host picks the song. A map the guest does not have can be downloaded from there, when the
   mirrors have it. The guest says they are ready, the host starts.

Over the internet, the host has to open port **TCP 24872** on the router towards their PC and give the
other player their public IP address. Scores travel unencrypted: play with people you know, and close
the port when you are done. If you both use a VPN that puts your PCs on one network, its address works
without opening anything.

The host's timing, euphoria and effect options count for both. Charts changed in the editor are not
used.

## Stop it

- **During a song:** Esc, then **Quit** goes back to the menu.
- **The app:** **Quit** in the main menu, or close the window. Nothing stays running in the background.
- **Started with `npm run tauri dev`:** close the window, or press Ctrl+C in the terminal.

To remove it, uninstall Spinback from the Windows settings. Settings, records and edited charts are in
`%APPDATA%\Spinback`: delete that folder too if you want to start from scratch.

## Development

| What                                | Command                              |
| ----------------------------------- | ------------------------------------ |
| Every check (lint and tests)        | `npm run check`                      |
| TypeScript tests / Rust tests       | `npm test` / `npm run test:rust`     |
| Format the code                     | `npm run format`                     |
| Convert a map from the command line | `npm run convert -- "<map>" --summary` |

It is built with Tauri 2 (Rust), TypeScript, Preact, Three.js and Web Audio.

Every push and pull request runs `npm run check` on GitHub. To publish a version, raise the version in
`package.json`, `src-tauri/Cargo.toml` and `src-tauri/tauri.conf.json`, write its section in
[CHANGELOG.md](CHANGELOG.md), then push a tag like `v0.2.0`: GitHub builds the installer and puts it in a
new release.

## Licence and legal notes

The code is released under the [MIT licence](LICENSE). Parts by others are listed in
[THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

Spinback is an unofficial, non-commercial fan project. It is not affiliated with, sponsored by or
approved by Activision, Sony, ppy Pty Ltd (osu!) or Anthropic. DJ Hero, PlayStation, osu! and the other
names belong to their owners and are used only to say what the project works with. Maps and songs belong
to their authors: use only the ones you have the right to use.
