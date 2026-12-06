"""Chooses which lyrics to show. EXACT priority order (tier numbers are reported to the client as `tier`):

 1  cached, verified lyrics already stored in the database (synced)         source "cache"
 2  accurate synchronised lyrics from LRCLIB (looked up now, then stored)    source "lrclib"
 3  lyrics embedded in the audio file (synchronised)                         source "embedded"
 4  a manually attached .lrc file (synchronised)                             source "file"
 5  plain text, first available of: stored LRCLIB text, embedded text, a manual file without timestamps
"""
import logging

from . import embedded, lrclib
from .lyrics import decode_lyrics, parse_lrc
from .models import LyricsCache

log = logging.getLogger(__name__)


def _result(parsed, source, tier, kind):
    return {**parsed, "exists": True, "state": "ok", "source": source, "tier": tier, "kind": kind}


def resolve(track) -> dict:
    row = LyricsCache.objects.filter(track=track).first()
    cached = row.status == LyricsCache.FOUND and row.content.strip() if row else False
    if cached and row.synced:
        p = parse_lrc(row.content)
        if p["synced"]:
            return _result(p, "cache", 1, "synced")

    error = False
    fresh_plain = None
    if not cached:                                   # never ask LRCLIB again once something is stored
        try:
            got = lrclib.get_cached_or_fetch(track)
        except lrclib.LrclibUnavailable as exc:
            log.info("LRCLIB unavailable for track %s: %s", track.pk, exc)
            got, error = None, True
        if got:
            p = parse_lrc(got.content)
            if got.synced and p["synced"]:
                return _result(p, "lrclib", 2, "synced")
            fresh_plain = p if p["lines"] else None

    try:
        emb = embedded.extract(track.file.path) if track.file else None
    except (NotImplementedError, ValueError):      # remote storage (S3) has no local path: embedded lyrics are skipped
        emb = None
    emb_parsed = parse_lrc(emb["text"]) if emb else None
    if emb_parsed and emb_parsed["synced"]:
        return _result(emb_parsed, "embedded", 3, "synced")

    manual = None
    if track.lyrics:
        try:
            with track.lyrics.open("rb") as fh:
                manual = parse_lrc(decode_lyrics(fh.read()))
        except OSError:
            manual = None
    if manual and manual["synced"]:
        return _result(manual, "file", 4, "synced")

    stored_plain = parse_lrc(row.content) if cached else None      # a plain LRCLIB result stored earlier
    for parsed, source in ((stored_plain, "cache"), (fresh_plain, "lrclib"), (emb_parsed, "embedded"), (manual, "file")):
        if parsed and parsed["lines"]:
            return _result(parsed, source, 5, "plain")
    return {"synced": False, "lines": [], "exists": False, "state": "error" if error else "none", "source": None, "tier": None}
