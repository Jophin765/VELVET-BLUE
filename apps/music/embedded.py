"""Lyrics stored INSIDE an audio file (read-only: files are never written to).

ID3 (MP3, also WAV/AIFF with ID3): SYLT (synchronised, converted to LRC) and USLT (plain)
Vorbis comments (FLAC, Ogg, Opus): SYNCEDLYRICS / LYRICS / UNSYNCEDLYRICS / UNSYNCED LYRICS (may hold LRC text)
MP4 / M4A: the (c)lyr atom
Anything else, or any read error, simply means "no embedded lyrics".
"""
import logging
import os

import mutagen

from .lyrics import parse_lrc

log = logging.getLogger(__name__)
_ID3_EXT = {".mp3", ".wav", ".aif", ".aiff"}
_VORBIS_KEYS = ("syncedlyrics", "lyrics", "unsyncedlyrics", "unsynced lyrics", "lyric")


def _lrc_stamp(ms: int) -> str:
    cs = int(round(ms / 10))
    return f"[{cs // 6000:02d}:{(cs // 100) % 60:02d}.{cs % 100:02d}]"


def _sylt_to_lrc(frame) -> str:
    if getattr(frame, "format", 2) != 2:          # 1 = MPEG frame numbers: cannot be converted without decoding
        return ""
    lines = []
    for text, ms in frame.text:
        text = (text or "").strip("\r\n")
        if text.strip():
            lines.append(f"{_lrc_stamp(ms)}{text.strip()}")
    return "\n".join(lines)


def _pick(texts):
    """From several candidate texts choose a synced one if any, else the first non-empty plain one."""
    plain = None
    for t in texts:
        t = (t or "").strip()
        if not t:
            continue
        parsed = parse_lrc(t)
        if not parsed["lines"]:
            continue
        if parsed["synced"]:
            return {"text": t, "synced": True}
        plain = plain or {"text": t, "synced": False}
    return plain


def from_vorbis_tags(tags) -> dict | None:
    lowered = {str(k).lower(): v for k, v in dict(tags).items()}
    texts = []
    for key in _VORBIS_KEYS:
        v = lowered.get(key)
        if v:
            texts.extend(v if isinstance(v, (list, tuple)) else [v])
    return _pick([str(t) for t in texts])


def extract(path) -> dict | None:
    """Return {"text": str, "synced": bool} or None."""
    try:
        ext = os.path.splitext(str(path))[1].lower()
        if ext in _ID3_EXT:
            from mutagen.id3 import ID3
            tags = ID3(str(path))
            texts = [_sylt_to_lrc(f) for f in tags.getall("SYLT")] + [f.text for f in tags.getall("USLT")]
            return _pick(texts)
        mf = mutagen.File(str(path))
        if mf is None or not getattr(mf, "tags", None):
            return None
        tags = mf.tags
        if tags.__class__.__module__.startswith("mutagen.id3") or hasattr(tags, "getall"):
            texts = [_sylt_to_lrc(f) for f in tags.getall("SYLT")] + [f.text for f in tags.getall("USLT")]
            return _pick(texts)
        if tags.__class__.__module__.startswith("mutagen.mp4"):
            return _pick([str(x) for x in tags.get("\xa9lyr", [])])
        return from_vorbis_tags(tags)
    except Exception as exc:                        # corrupt tags, unsupported container, missing file ...
        log.info("No embedded lyrics from %s: %s", path, exc)
        return None
