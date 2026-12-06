"""Automatic lyrics from LRCLIB (https://lrclib.net/docs). Standard library only (no extra dependency).

Flow: ask LRCLIB for an exact match (/api/get, needs title + artist (+ album + duration)); if that 404s, search
(/api/search) and keep only a candidate that PASSES VALIDATION. We would rather show "no lyrics" than the wrong song.
"""
import json
import logging
import re
import unicodedata
import urllib.error
import urllib.parse
import urllib.request
from datetime import timedelta

from django.conf import settings
from django.utils import timezone

from .models import UNKNOWN_ALBUM, UNKNOWN_ARTIST, LyricsCache

log = logging.getLogger(__name__)
USER_AGENT = "VelvetBlue/1.0 (local music player; https://github.com/)"
DURATION_TOLERANCE = 3.0          # seconds; LRCLIB itself matches within 2 s
RETRY_NOT_FOUND = timedelta(days=7)


class LrclibUnavailable(Exception):
    """Network error, timeout, rate limit or server error. NOT cached, so the next play tries again."""


def norm(text: str) -> str:
    """Lower-case, strip accents, drop bracketed extras like '(From "Movie")' / '[Remastered]' and punctuation."""
    text = unicodedata.normalize("NFKD", text or "")
    text = "".join(c for c in text if not unicodedata.combining(c)).lower()
    text = re.sub(r"[\(\[\{][^\)\]\}]*[\)\]\}]", " ", text)
    text = re.sub(r"\b(feat|ft|featuring)\b.*$", " ", text)
    text = re.sub(r"[^a-z0-9\u0080-\uffff]+", " ", text)
    return " ".join(text.split())


def track_meta(track) -> dict:
    artist = "" if track.artist.name == UNKNOWN_ARTIST else track.artist.name
    album = "" if (not track.album_id or track.album.title == UNKNOWN_ALBUM) else track.album.title
    return {"title": track.title, "artist": artist, "album": album, "duration": float(track.duration or 0)}


def validate(meta: dict, cand: dict) -> bool:
    """True only when the candidate is clearly the same recording."""
    t_want, t_got = norm(meta["title"]), norm(cand.get("trackName") or cand.get("name") or "")
    if not t_want or not t_got:
        return False
    title_ok = t_want == t_got or (min(len(t_want), len(t_got)) >= 4 and (t_want in t_got or t_got in t_want))
    if not title_ok:
        return False
    if meta["artist"]:
        a_want, a_got = norm(meta["artist"]), norm(cand.get("artistName") or "")
        if not a_got or not (a_want == a_got or a_want in a_got or a_got in a_want):
            return False
    dur, cdur = meta["duration"], cand.get("duration")
    if dur > 0 and cdur:
        if abs(dur - float(cdur)) > DURATION_TOLERANCE:
            return False
    elif not meta["artist"]:
        return False                  # no artist AND no duration to compare: too uncertain
    return True


def _get_json(path: str, params: dict):
    url = f"{settings.LRCLIB_BASE_URL.rstrip('/')}/{path}?{urllib.parse.urlencode(params)}"
    req = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=settings.LRCLIB_TIMEOUT) as r:
            return json.loads(r.read().decode("utf-8"))
    except urllib.error.HTTPError as e:
        if e.code == 404:
            return None
        raise LrclibUnavailable(f"HTTP {e.code}") from e
    except (urllib.error.URLError, TimeoutError, OSError, ValueError) as e:
        raise LrclibUnavailable(str(e)) from e


def _pick(meta: dict, cands) -> dict | None:
    good = [c for c in (cands or []) if isinstance(c, dict) and validate(meta, c)]
    good.sort(key=lambda c: (not c.get("syncedLyrics"), abs((c.get("duration") or 0) - meta["duration"])))
    return good[0] if good else None


def lookup(meta: dict) -> dict | None:
    """Return a validated LRCLIB record, None when LRCLIB has nothing trustworthy; raise LrclibUnavailable on failure."""
    if not meta["title"]:
        return None
    if meta["artist"]:
        params = {"track_name": meta["title"], "artist_name": meta["artist"]}
        if meta["album"]:
            params["album_name"] = meta["album"]
        if meta["duration"] > 0:
            params["duration"] = int(round(meta["duration"]))
            exact = _get_json("get", params)
            if isinstance(exact, dict) and validate(meta, exact) and (exact.get("syncedLyrics") or exact.get("plainLyrics")):
                return exact
    q = {"track_name": meta["title"]}
    if meta["artist"]:
        q["artist_name"] = meta["artist"]
    best = _pick(meta, _get_json("search", q))
    if not best and meta["artist"]:      # titles with "(From ...)" suffixes often only match the short form
        short = re.sub(r"\s*[\(\[].*$", "", meta["title"]).strip()
        if short and short != meta["title"]:
            best = _pick(meta, _get_json("search", {"track_name": short, "artist_name": meta["artist"]}))
    return best if best and (best.get("syncedLyrics") or best.get("plainLyrics")) else None


def get_cached_or_fetch(track):
    """Return a LyricsCache row with status FOUND, or None (nothing found). Raises LrclibUnavailable if the lookup
    could not be completed AND nothing usable is stored. Stored lyrics are never re-requested."""
    if not settings.LRCLIB_ENABLED:
        return None
    row = LyricsCache.objects.filter(track=track).first()
    if row and row.status == LyricsCache.FOUND:
        return row
    if row and timezone.now() - row.fetched_at < RETRY_NOT_FOUND:
        return None
    meta = track_meta(track)
    rec = lookup(meta)                       # may raise LrclibUnavailable (not cached)
    defaults = {"fetched_at": timezone.now(), "source": "lrclib"}
    if rec:
        synced = bool(rec.get("syncedLyrics"))
        defaults.update(status=LyricsCache.FOUND, synced=synced, content=rec.get("syncedLyrics") or rec.get("plainLyrics") or "",
                        lrclib_id=rec.get("id"), matched_title=rec.get("trackName") or "", matched_artist=rec.get("artistName") or "",
                        matched_album=rec.get("albumName") or "", matched_duration=rec.get("duration"))
    else:
        defaults.update(status=LyricsCache.NOT_FOUND, content="", synced=False)
    row, _ = LyricsCache.objects.update_or_create(track=track, defaults=defaults)
    return row if row.status == LyricsCache.FOUND else None
