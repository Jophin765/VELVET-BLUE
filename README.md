# VELVET BLUE

A personal desktop music player for Windows, built around the mood of **Persona 3 Reload** — the Velvet Room, the
deep blue, the sharp angular type, the quiet between songs. It runs entirely on your own PC: your music, your
library, your listening history. Nothing is uploaded anywhere.

**Made by [Jophin765](https://github.com/Jophin765).**

---

## Why I made it

I fell in love with Persona 3 Reload. Not just the game — the atmosphere. The Velvet Room's impossible blue, the
music that stays with you after you close the game, the way the whole thing feels like a place rather than a menu.

I wanted a little piece of that for myself. Not a mock-up or a theme, but a player I would actually use every day for
my own music, with that same blue-lit feeling around it. VELVET BLUE started as a small Flask-sized idea and grew into
my first real project: a full Django application, a desktop build, and a lot of evenings spent on spacing, playback
rate and why a queue should behave the way you expect it to.

It is a fan project made with affection, and it is not trying to be anything official.

---

## What it is

VELVET BLUE is a local-first music player. It reads the music already on your computer, keeps its own library
database, and plays through a normal `<audio>` element — no streaming service, no account on a server, no telemetry.

- **Windows desktop app** (Django + Waitress + PyWebView) with its data in `%LOCALAPPDATA%\VELVET BLUE`
- **Or run it from source** in any browser on Windows, macOS or Linux
- **Your files stay yours**: audio, artwork, lyrics and videos live on disk, never inside the database

---

## Main features

**Library**
- Upload files, or scan a whole folder with `python manage.py import_folder "D:\Music" --user you`
- MP3, WAV, FLAC, M4A (AAC) and OGG (Vorbis/Opus); tags, cover art and lyrics read from the files
- Artists, albums, genres, search, "not tagged" labels instead of invented metadata

**Playing**
- One shared player across the whole app, with a mini player and an expanded Now Playing screen
- Queue with **Play Next** (moves an already-queued song to the front of the upcoming list), **Add to queue**
  (never duplicates), drag-and-drop reordering and keyboard reordering
- The queue survives restarts, and is validated on load so deleted songs or missing files never break playback
- Shuffle and repeat, Media Session keys, keyboard shortcuts

**Lyrics**
- Synced lyrics from an attached `.lrc` file, lyrics embedded in the file, or a lookup on
  [LRCLIB](https://lrclib.net) that is cached locally (set `LRCLIB_ENABLED=0` to stay fully offline)
- Click a lyric line to jump to that moment

**Sound Lab**
- Optional effects chain: low shelf, convolution reverb, damping and stereo width, with a real bypass
- Slowed playback at 0.85× with pitch preserved, re-applied on every track change
- Per-user settings that persist across reloads and logins

**Atmosphere**
- Live Velvet Room-style background video on the Home and entry screens: the 4K clip by default, an automatic
  1080p fallback on machines that drop frames, and the poster frame if even that is too much
- Three visualiser styles driven by the real audio signal, three colour palettes, reduced-motion support
- Personal portrait music videos per track, muted and synced to the song

**Your space**
- Local accounts with per-user libraries, settings and data
- Listening history and statistics (daily, weekly, monthly, hour-of-day, genres, streaks)
- Profile with a display name, bio and an avatar cropped and stored locally

---

## Install (Windows 10 / 11)

1. Download **`VELVET_BLUE_Setup_public.exe`** from the **Releases** page of this repository
   ([github.com/Jophin765](https://github.com/Jophin765)).
2. Run it and follow the wizard. It installs for all users into `Program Files\VELVET BLUE` and adds a Start Menu
   entry (a desktop shortcut is optional).
3. Launch **VELVET BLUE** and create your account on the entry screen.

The installer is not code-signed, so Windows SmartScreen may ask you to confirm the publisher. That is expected for a
personal project — choose **More info → Run anyway** if you trust the file you downloaded.

Your library, settings and account live in `%LOCALAPPDATA%\VELVET BLUE` and are kept when you uninstall the app.
The app needs Microsoft Edge WebView2, which is already present on Windows 10 and 11.

> **Note:** the public installer does not include any Persona footage beyond the Home background clips described
> below. See [Credits and third-party media](#credits-and-third-party-media).

---

## Run from source

You need **Python 3.10 – 3.13**. On Windows, tick *Add python.exe to PATH* when installing Python.

### One double-click

1. Unzip the source archive anywhere, for example `C:\VelvetBlue`.
2. Double-click **`start_velvet_blue.bat`**.

The first run creates `.venv`, installs the requirements, writes a `.env` with a fresh secret key, applies the
database migrations and opens <http://127.0.0.1:8000>. Later runs start in a few seconds. Close the black window (or
press `Ctrl+C` in it) to stop.

### Manual setup

```powershell
cd C:\VelvetBlue
py -3 -m venv .venv
.venv\Scripts\activate
python -m pip install -r requirements.txt
python scripts\setup_env.py          # creates .env with a random secret key (safe to re-run)
python manage.py migrate             # creates db.sqlite3
python manage.py runserver 127.0.0.1:8000
```

On macOS or Linux use `python3 -m venv .venv` and `source .venv/bin/activate`.

### Adding music

- **Upload page** (sidebar → Upload): drag files in, or choose them. A `.lrc` file with the same name is attached
  automatically.
- **Scan a folder** — best for a large collection:
  ```powershell
  python manage.py import_folder "D:\Music" --user yourusername
  ```
  It walks sub-folders, reads every supported file, pairs matching `.lrc` files and skips songs you already have, so
  you can run it again whenever you add music.

### Tests and checks (development)

```powershell
python manage.py check
python manage.py makemigrations --check --dry-run
python manage.py test
bun test tests/js/pure.test.js      # or: node --test tests/js/pure.test.js
```

The browser regression suites in `tests/e2e` need Node.js, `npm install` and a running server with demo data; they
are development tools and are not needed to use the app.

---

## Using it

The sidebar is hidden by default: move the mouse to the glowing strip on the left edge, or press **B**. Everything
else is one click away — play a song, open **Now Playing** with **N**, or use the **⋯** menu on any row for
*Play now*, *Play next*, *Add to queue*, playlists and favourites.

| Key | Action | Key | Action |
|---|---|---|---|
| `Space` | play / pause | `S` | shuffle |
| `←` `→` | seek 5 s | `R` | repeat |
| `Shift`+`←`/`→` | previous / next | `F` | favourite |
| `↑` `↓` | volume | `N` | Now Playing |
| `M` | mute | `B` | sidebar |
| `/` | search the library | `Esc` | close |

Queue rows can be dragged by the handle, or moved with the arrow buttons on each row. **Play next** on a song that is
already queued moves that entry instead of adding a second copy.

---

## Project layout

```
config/            settings, URLs, WSGI, desktop settings
apps/accounts/     login, registration, profile, per-user settings
apps/music/        tracks, artists, albums, importer, lyrics, streaming, personal videos
apps/playlists/    playlists, favourites, history
apps/insights/     listening sessions and statistics
apps/player/       home and settings pages
templates/         Django templates
static/            css, js, fonts, vendor, images, video
media/             your uploaded music, artwork, lyrics and videos (never committed)
desktop/           PyInstaller spec, Inno Setup script and the desktop launcher
scripts/           environment setup, release build, source archive
tests/             backend tests, JS unit tests, browser regression suites
```

The database holds metadata only. Audio and artwork are served by authenticated views that check ownership.

---

## Credits and third-party media

VELVET BLUE is built with a lot of excellent free software:

| Project | Used for | Licence |
|---|---|---|
| [Django](https://www.djangoproject.com/) | the web framework | BSD-3-Clause |
| [Waitress](https://docs.pylonsproject.org/projects/waitress/) | the local WSGI server in the desktop build | ZPL-2.1 |
| [pywebview](https://pywebview.flowrl.com/) | the desktop window | BSD-3-Clause |
| [Pillow](https://python-pillow.org/) | artwork and avatar processing | HPND |
| [mutagen](https://mutagen.readthedocs.io/) | reading audio tags | GPL-2.0-or-later |
| [WhiteNoise](https://whitenoise.readthedocs.io/) | static file serving | MIT |
| [python-dotenv](https://github.com/theskumar/python-dotenv), [dj-database-url](https://github.com/jazzband/dj-database-url) | configuration | BSD-3-Clause |
| [Gunicorn](https://gunicorn.org/), [psycopg](https://www.psycopg.org/) | optional server deployment | MIT / LGPL-3.0 |
| [GSAP](https://gsap.com/) + ScrollTrigger | interface animation | GreenSock licence (see gsap.com/licensing) |
| Anton, Barlow, Bebas Neue | typefaces | SIL Open Font License 1.1 |

Synced and plain lyrics can be fetched from [LRCLIB](https://lrclib.net), which is optional and can be disabled.

### Persona 3 Reload footage

The Home and entry screens play a short, silent **Persona 3 Reload** background clip (`static/video/`), with a poster
frame and a 1080p fallback copy. That footage is the property of **Atlus / SEGA**. It is used here inside a personal,
non-commercial fan project. No licence or permission from Atlus or SEGA has been obtained, so its presence in this
repository or in a release build should not be read as a grant of any rights to it. If you are a rights holder and
would like it removed, please open an issue.

Persona 3 Reload, the Velvet Room and all related names and imagery belong to Atlus and SEGA.

---

## A fan project

VELVET BLUE is an independent, fan-inspired project. It is **not affiliated with, sponsored by or endorsed by Atlus or
SEGA**. All Persona names, footage and references remain the property of their owners. Everything else — the code, the
interface, the layout and the writing — was made by me.

**Licence:** no software licence has been chosen for this project yet, so the source is shared for reference and
personal use only. Please don't redistribute it as your own work. If you would like to reuse part of it, ask me first.
