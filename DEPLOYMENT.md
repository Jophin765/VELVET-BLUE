# Deploying VELVET BLUE

> You said we would deploy later, together. This is the full guide so you can read it first.
> Nothing here has been run against a real server yet — we will do that step by step.

## 0. Decide where your music lives (this is the important part)
Uploaded music is **not** part of the code. Most "free" hosts wipe the disk on every redeploy, so:

| Option | Music storage | Typical cost | Notes |
|---|---|---|---|
| **A. Small VPS** (Hetzner, DigitalOcean, Linode, Oracle free tier…) | Server disk (`MEDIA_ROOT`) | ~€4–6 / month | Simplest, fastest streaming. You must back up the disk. **Recommended.** |
| **B. PaaS with persistent disk** (Render disk, Railway volume, Fly volume) | Mounted volume | ~$7+ / month + disk | No server admin. Disk is one machine only. |
| **C. Object storage** (Cloudflare R2, Backblaze B2, AWS S3) | Bucket | pennies per GB | Scales and survives redeploys. Needs CORS (below). |

Sizing: FLAC ≈ 20–40 MB/song, MP3 ≈ 3–10 MB/song. 1,000 FLAC songs ≈ 30 GB. Pick disk/bucket accordingly.
Per-file upload limit is `MAX_AUDIO_UPLOAD_MB` (default 100) — your reverse proxy must allow it too.

## 1. Option A — Ubuntu 24.04 VPS (PostgreSQL + Gunicorn + Caddy HTTPS)
Point a domain's A record at the server first (e.g. `music.example.com`).

```bash
# --- system ---
sudo apt update && sudo apt install -y python3-venv python3-dev libpq-dev postgresql caddy git ufw
sudo ufw allow OpenSSH && sudo ufw allow 80,443/tcp && sudo ufw enable
sudo adduser --system --group --home /srv/velvet velvet

# --- database ---
sudo -u postgres psql -c "CREATE USER velvet WITH PASSWORD 'CHOOSE-A-STRONG-PASSWORD';"
sudo -u postgres psql -c "CREATE DATABASE velvet_blue OWNER velvet;"

# --- app (upload the project zip first: scp velvet_blue.zip you@server:/tmp) ---
sudo -u velvet unzip /tmp/velvet_blue.zip -d /srv/velvet && cd /srv/velvet/velvet_blue
sudo -u velvet python3 -m venv .venv && sudo -u velvet .venv/bin/pip install -r requirements.txt
sudo mkdir -p /srv/velvet/media && sudo chown velvet:velvet /srv/velvet/media
```

Create `/srv/velvet/velvet_blue/.env` (owned by `velvet`, `chmod 600`):
```ini
DJANGO_DEBUG=False
DJANGO_SECRET_KEY=<python -c "import secrets;print(secrets.token_urlsafe(64))">
DJANGO_ALLOWED_HOSTS=music.example.com
DJANGO_CSRF_TRUSTED_ORIGINS=https://music.example.com
DATABASE_URL=postgres://velvet:CHOOSE-A-STRONG-PASSWORD@localhost:5432/velvet_blue
MEDIA_ROOT=/srv/velvet/media
MAX_AUDIO_UPLOAD_MB=100
ALLOW_REGISTRATION=False        # after you have created your account(s)
```
```bash
cd /srv/velvet/velvet_blue
sudo -u velvet .venv/bin/python manage.py migrate
sudo -u velvet .venv/bin/python manage.py collectstatic --noinput
sudo -u velvet .venv/bin/python manage.py createsuperuser
sudo -u velvet .venv/bin/python manage.py check --deploy      # should report no issues
```
Tip: leave `ALLOW_REGISTRATION=True` for the first start, register in the browser, then set it to False and restart.

`/etc/systemd/system/velvet.service`
```ini
[Unit]
Description=VELVET BLUE
After=network.target postgresql.service

[Service]
User=velvet
Group=velvet
WorkingDirectory=/srv/velvet/velvet_blue
Environment=PORT=8000
ExecStart=/srv/velvet/velvet_blue/.venv/bin/gunicorn config.wsgi:application --config gunicorn.conf.py --bind 127.0.0.1:8000
Restart=on-failure

[Install]
WantedBy=multi-user.target
```
`/etc/caddy/Caddyfile` (Caddy fetches and renews the HTTPS certificate automatically)
```
music.example.com {
    request_body {
        max_size 120MB
    }
    reverse_proxy 127.0.0.1:8000
}
```
```bash
sudo systemctl daemon-reload && sudo systemctl enable --now velvet && sudo systemctl reload caddy
curl https://music.example.com/healthz/        # {"status": "ok"}
```
Gunicorn runs behind Caddy, which sends `X-Forwarded-Proto: https`; Django is already configured to trust it.

### Backups (do not skip)
```bash
# nightly: database + music
sudo -u postgres pg_dump velvet_blue | gzip > /srv/backups/db-$(date +%F).sql.gz
rsync -a /srv/velvet/media/ /srv/backups/media/          # or rclone to R2/B2/another machine
```
Keep at least one copy **off the server**. Test a restore once (`gunzip -c db.sql.gz | psql velvet_blue`).

### Updating
```bash
cd /srv/velvet/velvet_blue && sudo -u velvet unzip -o /tmp/new.zip -d /srv/velvet   # or git pull
sudo -u velvet .venv/bin/pip install -r requirements.txt
sudo -u velvet .venv/bin/python manage.py migrate && sudo -u velvet .venv/bin/python manage.py collectstatic --noinput
sudo systemctl restart velvet
```

## 2. Option B — PaaS (Render / Railway / Fly)
1. Push the project to a private Git repo. Build: `pip install -r requirements.txt`; start: the `Procfile` (`release` runs migrations, `web` runs Gunicorn).
2. Add a managed PostgreSQL → set `DATABASE_URL` from it.
3. **Attach a persistent disk/volume** (e.g. mounted at `/var/data`) and set `MEDIA_ROOT=/var/data/media`. Without it, uploads vanish on redeploy.
4. Set env vars: `DJANGO_DEBUG=False`, `DJANGO_SECRET_KEY`, `DJANGO_ALLOWED_HOSTS=<your-host>`, `DJANGO_CSRF_TRUSTED_ORIGINS=https://<your-host>`.
5. Run `collectstatic` in the build step: `python manage.py collectstatic --noinput`.
6. A disk attaches to a single instance — do not scale to several instances.

## 3. Option C — S3-compatible object storage
```bash
pip install -r requirements-s3.txt
```
Set `AWS_STORAGE_BUCKET_NAME`, `AWS_S3_ENDPOINT_URL` (R2/B2 URL), `AWS_S3_REGION_NAME`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`.
The bucket stays **private**; the app redirects the player to short-lived (1 h) signed URLs after checking you own the track.
**The bucket needs a CORS rule** (the visualiser reads audio through Web Audio):
```json
[{"AllowedOrigins": ["https://music.example.com"], "AllowedMethods": ["GET", "HEAD"], "AllowedHeaders": ["*"], "ExposeHeaders": ["Content-Length", "Content-Range", "Accept-Ranges"], "MaxAgeSeconds": 3600}]
```
Artwork is still served through Django (small images, cached). Back up the bucket with the provider's versioning/replication.

## 4. Security checklist before going live
- [ ] `DJANGO_DEBUG=False`, a fresh random `DJANGO_SECRET_KEY`, `.env` not in Git, `chmod 600`
- [ ] `python manage.py check --deploy` is clean (HTTPS redirect/HSTS/secure cookies are on by default when debug is off)
- [ ] `ALLOWED_HOSTS` and `CSRF_TRUSTED_ORIGINS` contain only your domain
- [ ] Registration closed (`ALLOW_REGISTRATION=False`) unless you want public sign-ups
- [ ] Only you own the content you upload; this app is for **your own** music
- [ ] Backups configured and a restore tested

## 5. Manual QA checklist (≈10 min, in a real browser — the part automated tests cannot see)
Desktop Chrome/Edge (Windows):
1. The short opening plays once per session and can be skipped or switched off in Settings; reduced-motion skips it.
2. Upload 3+ songs (one with cover art, one with an `.lrc`); artwork, titles, durations look right.
3. Play a song: **sound comes out**, seek bar drags, volume works, next/prev change song and artwork.
4. Navigate between pages while playing — music must **not** stop.
5. Open Now Playing (`N`): visualiser moves with the music in all 3 styles; lyrics highlight in time and scroll; queue tab works.
6. Shuffle / repeat one / repeat all behave; reload the page: same track and position are restored (paused).
7. Playlists: create, add, drag-reorder, remove, play. Favourites toggle from any heart.
8. The Velvet Room video plays and loops behind the interface; the sidebar appears at the left edge and with **B**.
9. Browser console shows no red errors.
