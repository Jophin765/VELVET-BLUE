"""Real (non-mocked) LRCLIB check for first-run on your own machine.

    python manage.py check_lrclib                  # connectivity + response-format test with a well-known song
    python manage.py check_lrclib --track 12       # resolve lyrics for one of YOUR tracks (stores them in the cache)
    python manage.py check_lrclib --track 12 --offline-test    # shows the cached result with the network blocked
"""
import json
from unittest import mock

from django.core.management.base import BaseCommand, CommandError

from apps.music import lrclib, resolver
from apps.music.models import Track


class Command(BaseCommand):
    help = "Contact lrclib.net for real and report what came back."

    def add_arguments(self, parser):
        parser.add_argument("--track", type=int, help="Track id to resolve (see the id in /library/ URLs or the admin)")
        parser.add_argument("--offline-test", action="store_true", help="Resolve again with the network disabled to prove the cache works")

    def handle(self, *args, **o):
        if o["track"]:
            return self.track(o["track"], o["offline_test"])
        self.stdout.write(f"Endpoint: {lrclib.settings.LRCLIB_BASE_URL}  (timeout {lrclib.settings.LRCLIB_TIMEOUT}s)")
        try:
            hits = lrclib._get_json("search", {"track_name": "Never Gonna Give You Up", "artist_name": "Rick Astley"})
        except lrclib.LrclibUnavailable as exc:
            raise CommandError(f"FAILED: could not reach LRCLIB ({exc}). Check your internet connection / firewall.")
        self.stdout.write(self.style.SUCCESS(f"OK: LRCLIB answered with {len(hits)} result(s)."))
        if not hits:
            raise CommandError("LRCLIB answered but returned nothing for a very well-known song.")
        h = hits[0]
        self.stdout.write("Fields in a result: " + ", ".join(sorted(h.keys())))
        self.stdout.write(f"First result: id={h.get('id')} {h.get('artistName')} - {h.get('trackName')} duration={h.get('duration')}s synced={'yes' if h.get('syncedLyrics') else 'no'}")
        if h.get("syncedLyrics"):
            self.stdout.write("First synced lines:\n  " + "\n  ".join(h["syncedLyrics"].splitlines()[:3]))

    def track(self, pk, offline):
        try:
            t = Track.objects.select_related("artist", "album").get(pk=pk)
        except Track.DoesNotExist:
            raise CommandError(f"No track with id {pk}")
        self.stdout.write(f"Track: {t.artist.name} - {t.title} (album: {t.album.title if t.album_id else '-'}, {t.duration:.0f}s)")
        r = resolver.resolve(t)
        self.stdout.write(json.dumps({k: r[k] for k in ("state", "source", "tier", "synced") if k in r}) + f"  lines={len(r['lines'])}")
        for ln in r["lines"][:3]:
            self.stdout.write(f"  {ln['t']}  {ln['text']}")
        if offline:
            with mock.patch.object(lrclib, "_get_json", side_effect=lrclib.LrclibUnavailable("simulated offline")):
                r2 = resolver.resolve(t)
            self.stdout.write(f"Offline re-check: state={r2['state']} source={r2['source']} (cache should answer: source 'cache')")
