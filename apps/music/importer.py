"""Validate an uploaded audio file, read its metadata with Mutagen and create DB rows."""
import base64
import colorsys
import hashlib
import io
import logging
import re
from pathlib import Path

import mutagen
from django.conf import settings
from django.core.files.base import ContentFile
from django.db import transaction
from mutagen.flac import FLAC, Picture
from mutagen.mp4 import MP4
from PIL import Image, ImageOps

from .lyrics import decode_lyrics, parse_lrc
from .models import DEFAULT_COLOR, UNKNOWN_ALBUM, UNKNOWN_ARTIST, Album, Artist, Track

log = logging.getLogger(__name__)

ALLOWED = {
    ".mp3": {"MP3"},
    ".wav": {"WAVE"},
    ".flac": {"FLAC"},
    ".m4a": {"MP4"},
    ".ogg": {"OggVorbis", "OggOpus", "OggFlac", "OggSpeex"},
}
MAX_LYRICS_BYTES = 512 * 1024


class AudioUploadError(ValueError):
    """A problem with the uploaded file that is safe to show to the user."""


def _source(f):
    """Large uploads sit in a temp file; give mutagen a path, small ones the file object."""
    if hasattr(f, "temporary_file_path"):
        return f.temporary_file_path()
    f.seek(0)
    return f


def validate_audio(f):
    ext = Path(f.name or "").suffix.lower()
    if ext not in ALLOWED:
        raise AudioUploadError(f"Unsupported file type '{ext or 'unknown'}'. Use MP3, WAV, FLAC, M4A or OGG.")
    if not f.size:
        raise AudioUploadError("The file is empty.")
    limit = settings.MAX_AUDIO_UPLOAD_MB * 1024 * 1024
    if f.size > limit:
        raise AudioUploadError(f"File is larger than the {settings.MAX_AUDIO_UPLOAD_MB} MB limit.")
    try:
        mf = mutagen.File(_source(f))
    except Exception:
        mf = None
    if mf is None or type(mf).__name__ not in ALLOWED[ext]:
        raise AudioUploadError("This does not look like a valid audio file of that type.")
    return ext, mf


def sha256_of(f):
    h = hashlib.sha256()
    f.seek(0)
    for chunk in iter(lambda: f.read(1024 * 1024), b""):
        h.update(chunk)
    f.seek(0)
    return h.hexdigest()


def _int(value):
    m = re.match(r"\s*(\d+)", str(value or ""))
    return int(m.group(1)) if m else None


def read_tags(mf):
    out = {"title": "", "artist": "", "album": "", "albumartist": "", "genre": "",
           "track": None, "year": None}
    t = mf.tags
    if not t:
        return out
    if hasattr(t, "getall"):  # ID3 (MP3, WAV)
        def txt(fid):
            fr = t.getall(fid)
            return str(fr[0].text[0]).strip() if fr and fr[0].text else ""
        out.update(title=txt("TIT2"), artist=txt("TPE1"), album=txt("TALB"), albumartist=txt("TPE2"),
                   genre=txt("TCON"), track=_int(txt("TRCK")), year=_int(txt("TDRC") or txt("TYER")))
    elif isinstance(mf, MP4):
        def m(k):
            v = t.get(k)
            return str(v[0]).strip() if v else ""
        trkn = t.get("trkn")
        out.update(title=m("\xa9nam"), artist=m("\xa9ART"), album=m("\xa9alb"), albumartist=m("aART"),
                   genre=m("\xa9gen"), track=trkn[0][0] if trkn and trkn[0] else None,
                   year=_int(m("\xa9day")))
    else:  # Vorbis comments (FLAC, Ogg)
        def v(k):
            vals = t.get(k)
            return str(vals[0]).strip() if vals else ""
        out.update(title=v("title"), artist=v("artist") or v("performer"), album=v("album"), albumartist=v("albumartist") or v("album artist"),
                   genre=v("genre"), track=_int(v("tracknumber")), year=_int(v("date")))
    return out


def extract_cover(mf):
    """Return raw image bytes embedded in the file, or None."""
    try:
        t = mf.tags
        if isinstance(mf, FLAC) and mf.pictures:
            return mf.pictures[0].data
        if t is None:
            return None
        if hasattr(t, "getall"):
            apics = t.getall("APIC")
            return apics[0].data if apics else None
        if isinstance(mf, MP4):
            covr = t.get("covr")
            return bytes(covr[0]) if covr else None
        blocks = t.get("metadata_block_picture")
        if blocks:
            return Picture(base64.b64decode(blocks[0])).data
    except Exception:
        log.debug("cover extraction failed", exc_info=True)
    return None


def _accent(img):
    """Pick a vivid, readable-on-navy colour from the artwork."""
    small = img.resize((48, 48))
    best, best_score = None, -1.0
    for count, rgb in small.getcolors(48 * 48) or []:
        h, s, v = colorsys.rgb_to_hsv(*(c / 255 for c in rgb))
        if v < 0.25:
            continue
        score = (s ** 1.2) * (0.4 + v) * (count ** 0.35)
        if score > best_score:
            best, best_score = (h, s, v), score
    if not best:
        return DEFAULT_COLOR
    h, s, v = best
    r, g, b = colorsys.hsv_to_rgb(h, max(s, 0.45), max(v, 0.75))
    return "#{:02x}{:02x}{:02x}".format(int(r * 255), int(g * 255), int(b * 255))


def process_cover(data):
    """-> (full_jpeg_bytes, thumb_jpeg_bytes, accent_hex) or None if the image is unusable."""
    try:
        img = Image.open(io.BytesIO(data))
        img = ImageOps.exif_transpose(img).convert("RGB")
        color = _accent(img)
        full = img.copy()
        full.thumbnail((900, 900))
        thumb = img.copy()
        thumb.thumbnail((260, 260))
        out = []
        for im, q in ((full, 86), (thumb, 80)):
            buf = io.BytesIO()
            im.save(buf, "JPEG", quality=q, optimize=True, progressive=True)
            out.append(buf.getvalue())
        return out[0], out[1], color
    except Exception:
        log.debug("cover processing failed", exc_info=True)
        return None


def clean_lyrics(f):
    """Validate an uploaded .lrc/.txt and return normalised UTF-8 text."""
    ext = Path(f.name or "").suffix.lower()
    if ext not in {".lrc", ".txt"}:
        raise AudioUploadError("Lyrics must be an .lrc or .txt file.")
    raw = f.read(MAX_LYRICS_BYTES + 1)
    if len(raw) > MAX_LYRICS_BYTES:
        raise AudioUploadError("Lyrics file is too large (512 KB max).")
    text = decode_lyrics(raw)
    if not parse_lrc(text)["lines"]:
        raise AudioUploadError("The lyrics file has no readable lines.")
    return text


def _get_artist(owner, name):
    name = (name or UNKNOWN_ARTIST).strip()[:200] or UNKNOWN_ARTIST
    obj = Artist.objects.filter(owner=owner, name__iexact=name).first()
    return obj or Artist.objects.create(owner=owner, name=name)


def get_album(owner, artist, title, year=None):
    title = (title or UNKNOWN_ALBUM).strip()[:200] or UNKNOWN_ALBUM
    obj = Album.objects.filter(owner=owner, artist=artist, title__iexact=title).first()
    return obj or Album.objects.create(owner=owner, artist=artist, title=title, year=year)


def import_audio(owner, f, lyrics_file=None):
    ext, mf = validate_audio(f)
    digest = sha256_of(f)
    dup = Track.objects.filter(owner=owner, sha256=digest).select_related("artist").first()
    if dup:
        raise AudioUploadError(f"Already in your library: {dup.title} — {dup.artist.name}")
    lyrics_text = clean_lyrics(lyrics_file) if lyrics_file else None

    tags = read_tags(mf)
    info = mf.info
    duration = float(getattr(info, "length", 0) or 0)
    bitrate = int((getattr(info, "bitrate", 0) or 0) / 1000) or (
        int(f.size * 8 / duration / 1000) if duration else 0)
    stem = re.sub(r"[_]+", " ", Path(f.name).stem).strip()[:300] or "Untitled"

    cover = extract_cover(mf)
    processed = process_cover(cover) if cover else None

    saved = []
    try:
        with transaction.atomic():
            artist = _get_artist(owner, tags["artist"] or tags["albumartist"])
            album_artist = _get_artist(owner, tags["albumartist"]) if tags["albumartist"] else artist
            album = get_album(owner, album_artist, tags["album"], tags["year"])
            track = Track(
                owner=owner, title=(tags["title"] or stem)[:300], artist=artist, album=album,
                track_number=tags["track"], year=tags["year"], genre=tags["genre"][:100],
                duration=duration, bitrate=bitrate, sample_rate=int(getattr(info, "sample_rate", 0) or 0),
                format=ext.lstrip("."), file_size=f.size, sha256=digest)
            f.seek(0)
            track.file.save(f.name, f, save=False)
            saved.append(track.file)
            if processed:
                full, thumb, color = processed
                track.artwork.save("a.jpg", ContentFile(full), save=False)
                track.thumb.save("t.jpg", ContentFile(thumb), save=False)
                track.color = color
                saved += [track.artwork, track.thumb]
                if not album.artwork:
                    album.artwork.save("a.jpg", ContentFile(full), save=False)
                    album.thumb.save("t.jpg", ContentFile(thumb), save=False)
                    album.color = color
                    album.save()
                    saved += [album.artwork, album.thumb]
            if lyrics_text is not None:
                track.lyrics.save("l.lrc", ContentFile(lyrics_text.encode("utf-8")), save=False)
                saved.append(track.lyrics)
            track.save()
    except Exception:
        for fld in saved:
            try:
                fld.delete(save=False)
            except Exception:
                pass
        raise
    return track


def retag(track):
    """Re-read tags from the stored file and FILL IN what is missing. Never overwrites user edits.
    Returns True if anything changed."""
    try:
        path = track.file.path
    except (NotImplementedError, ValueError):       # object storage: not supported
        return False
    try:
        mf = mutagen.File(path)
    except Exception:
        return False
    if mf is None:
        return False
    tags, changed = read_tags(mf), False
    owner = track.owner
    if track.artist.is_unknown and (tags["artist"] or tags["albumartist"]):
        track.artist = _get_artist(owner, tags["artist"] or tags["albumartist"]); changed = True
    if (not track.album_id or track.album.is_unknown) and tags["album"]:
        album_artist = _get_artist(owner, tags["albumartist"]) if tags["albumartist"] else track.artist
        track.album = get_album(owner, album_artist, tags["album"], tags["year"]); changed = True
    for field, value in (("genre", tags["genre"][:100]), ("year", tags["year"]), ("track_number", tags["track"])):
        if value and not getattr(track, field):
            setattr(track, field, value); changed = True
    if not track.duration and getattr(mf.info, "length", 0):
        track.duration = float(mf.info.length); changed = True
    if not track.artwork:
        cover = extract_cover(mf)
        processed = process_cover(cover) if cover else None
        if processed:
            full, thumb, color = processed
            track.artwork.save("a.jpg", ContentFile(full), save=False)
            track.thumb.save("t.jpg", ContentFile(thumb), save=False)
            track.color = color; changed = True
            if track.album_id and not track.album.artwork:
                track.album.artwork.save("a.jpg", ContentFile(full), save=False)
                track.album.thumb.save("t.jpg", ContentFile(thumb), save=False)
                track.album.color = color; track.album.save()
    if changed:
        old_album, old_artist = track.__class__.objects.filter(pk=track.pk).values_list("album_id", "artist_id").first()
        track.save()
        if old_album and old_album != track.album_id:
            Album.objects.filter(pk=old_album, tracks__isnull=True).delete()
        if old_artist != track.artist_id:
            Artist.objects.filter(pk=old_artist, tracks__isnull=True, albums__isnull=True).delete()
    return changed
