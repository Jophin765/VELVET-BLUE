"""Inspect and validate an uploaded personal music video (MP4 / WebM) WITHOUT trusting its name or MIME type.

Preferred probe: `ffprobe` when it is installed (reads the real container + codec). Fallback: a small built-in reader of
the MP4 (ISO-BMFF) and WebM (EBML) headers, so validation still works on a PC without FFmpeg. VIDEO_PROBE in settings
can force "python" or "ffprobe". Nothing here ever writes to the uploaded file.
"""
import json
import math
import os
import shutil
import struct
import subprocess
import tempfile
from dataclasses import dataclass

from django.conf import settings

ALLOWED_EXT = {".mp4": "mp4", ".webm": "webm"}
MIME = {"mp4": "video/mp4", "webm": "video/webm"}
OK_CODECS = {"h264", "vp8", "vp9", "av1", "hevc"}          # hevc is accepted but may not play in every browser


class VideoError(ValueError):
    """Message is safe to show to the user."""


@dataclass
class VideoInfo:
    container: str          # "mp4" | "webm"
    duration: float
    width: int              # DISPLAY size (rotation already applied)
    height: int
    codec: str = ""

    @property
    def mime(self):
        return MIME[self.container]


# ------------------------------------------------------------------ MP4 (ISO base media)
def _boxes(buf, start=0, end=None):
    end = len(buf) if end is None else end
    pos = start
    while pos + 8 <= end:
        size, typ = struct.unpack(">I4s", buf[pos:pos + 8])
        hdr = 8
        if size == 1:
            if pos + 16 > end:
                return
            size = struct.unpack(">Q", buf[pos + 8:pos + 16])[0]; hdr = 16
        elif size == 0:
            size = end - pos
        if size < hdr or pos + size > end:
            return
        yield typ, pos + hdr, pos + size
        pos += size


def _top_level_moov(fh):
    """Walk top-level boxes with seek() so a 200 MB file is never read into memory; return (has_ftyp, moov_bytes)."""
    fh.seek(0, os.SEEK_END); total = fh.tell(); pos, ftyp, moov = 0, None, None
    while pos + 8 <= total:
        fh.seek(pos); head = fh.read(16)
        size, typ = struct.unpack(">I4s", head[:8]); hdr = 8
        if size == 1:
            size = struct.unpack(">Q", head[8:16])[0]; hdr = 16
        elif size == 0:
            size = total - pos
        if size < hdr:
            break
        if typ == b"ftyp":
            fh.seek(pos + hdr); ftyp = fh.read(min(size - hdr, 64))
        elif typ == b"moov":
            if size > 64 * 1024 * 1024:
                raise VideoError("The video's header is unreasonably large; the file looks damaged.")
            fh.seek(pos + hdr); moov = fh.read(size - hdr)
            break
        pos += size
    return ftyp, moov


def _parse_mp4(fh):
    ftyp, moov = _top_level_moov(fh)
    if ftyp is None:
        raise VideoError("This is not an MP4 file (no 'ftyp' header).")
    if moov is None:
        raise VideoError("The MP4 has no movie header (it may be incomplete or still uploading). Re-export it and try again.")
    duration, vid = 0.0, None
    for typ, s, e in _boxes(moov):
        if typ == b"mvhd":
            v = moov[s]
            if v == 1:
                ts, dur = struct.unpack(">IQ", moov[s + 20:s + 32])
            else:
                ts, dur = struct.unpack(">II", moov[s + 12:s + 20])
            duration = dur / ts if ts else 0.0
        elif typ == b"trak" and vid is None:
            handler, tk = None, None
            for t2, s2, e2 in _boxes(moov, s, e):
                if t2 == b"tkhd":
                    tk = (s2, e2)
                elif t2 == b"mdia":
                    for t3, s3, e3 in _boxes(moov, s2, e2):
                        if t3 == b"hdlr":
                            handler = moov[s3 + 8:s3 + 12]
            if handler == b"vide" and tk:
                s2 = tk[0]; v = moov[s2]
                m = s2 + (52 if v == 1 else 40)
                a, b = struct.unpack(">ii", moov[m:m + 8])
                w, h = struct.unpack(">II", moov[m + 36:m + 44])
                w, h = w / 65536, h / 65536
                rot = round(math.degrees(math.atan2(b, a))) % 360
                if rot in (90, 270):
                    w, h = h, w
                vid = (int(round(w)), int(round(h)))
    if not vid:
        raise VideoError("No video track was found in this MP4.")
    return VideoInfo("mp4", duration, vid[0], vid[1])


# ------------------------------------------------------------------ WebM (EBML)
_MASTER = {0x1A45DFA3, 0x18538067, 0x1549A966, 0x1654AE6B, 0xAE, 0xE0}


def _vint(buf, pos, keep_marker):
    first = buf[pos]; length = 1; mask = 0x80
    while length <= 8 and not first & mask:
        length += 1; mask >>= 1
    if length > 8 or pos + length > len(buf):
        raise ValueError
    val = first if keep_marker else first & (mask - 1)
    for b in buf[pos + 1:pos + length]:
        val = (val << 8) | b
    unknown = (not keep_marker) and val == (1 << (7 * length)) - 1
    return val, length, unknown


def _walk_ebml(buf, start, end, out, state):
    pos = start
    while pos < end and not state.get("stop"):
        try:
            eid, l1, _ = _vint(buf, pos, True)
            size, l2, unknown = _vint(buf, pos + l1, False)
        except (ValueError, IndexError):
            return
        body = pos + l1 + l2
        stop = end if unknown else min(body + size, end)
        if eid == 0x1F43B675:                       # Cluster: all headers are before the first one
            state["stop"] = True; return
        if eid in _MASTER:
            if eid == 0xAE:
                state["entry"] = {}
            _walk_ebml(buf, body, stop, out, state)
            if eid == 0xAE and state.get("entry", {}).get("type") == 1 and "video" not in out:
                out["video"] = state["entry"]
        else:
            data = buf[body:stop]
            if eid == 0x4282:
                out["doctype"] = data.decode("ascii", "ignore")
            elif eid == 0x2AD7B1:
                state["scale"] = int.from_bytes(data, "big")
            elif eid == 0x4489:
                out["dur_raw"] = struct.unpack(">f" if len(data) == 4 else ">d", data)[0]
            elif "entry" in state:
                en = state["entry"]
                if eid == 0x83: en["type"] = int.from_bytes(data, "big")
                elif eid == 0xB0: en["pw"] = int.from_bytes(data, "big")
                elif eid == 0xBA: en["ph"] = int.from_bytes(data, "big")
                elif eid == 0x54B0: en["dw"] = int.from_bytes(data, "big")
                elif eid == 0x54BA: en["dh"] = int.from_bytes(data, "big")
                elif eid == 0x86: en["codec"] = data.decode("ascii", "ignore")
        pos = stop


def _parse_webm(fh):
    fh.seek(0); buf = fh.read(4 * 1024 * 1024)
    if buf[:4] != b"\x1a\x45\xdf\xa3":
        raise VideoError("This is not a WebM file (missing EBML header).")
    out, state = {}, {}
    _walk_ebml(buf, 0, len(buf), out, state)
    if out.get("doctype") not in ("webm", "matroska"):
        raise VideoError("This file is not a WebM video.")
    v = out.get("video")
    if not v:
        raise VideoError("No video track was found in this WebM.")
    w, h = v.get("dw") or v.get("pw") or 0, v.get("dh") or v.get("ph") or 0
    scale = state.get("scale", 1_000_000)
    dur = out.get("dur_raw", 0) * scale / 1e9
    return VideoInfo("webm", float(dur), int(w), int(h), (v.get("codec") or "").replace("V_", "").lower().replace("vp9", "vp9"))


# ------------------------------------------------------------------ ffprobe
def ffprobe_path():
    return shutil.which("ffprobe")


def _probe_ffprobe(path, container):
    try:
        r = subprocess.run([ffprobe_path(), "-v", "error", "-print_format", "json", "-show_format", "-show_streams", path],
                           capture_output=True, timeout=30)
    except (OSError, subprocess.TimeoutExpired):
        raise VideoError("The video could not be inspected (the probe timed out).")
    if r.returncode != 0:
        raise VideoError("This file is not a readable video (it may be corrupt or incomplete).")
    data = json.loads(r.stdout or b"{}")
    vs = [s for s in data.get("streams", []) if s.get("codec_type") == "video" and s.get("disposition", {}).get("attached_pic") != 1]
    if not vs:
        raise VideoError("No video track was found in this file.")
    s = vs[0]
    w, h = int(s.get("width") or 0), int(s.get("height") or 0)
    rot = 0
    for sd in s.get("side_data_list", []) or []:
        if "rotation" in sd:
            rot = int(round(float(sd["rotation"]))) % 360
    if s.get("tags", {}).get("rotate"):
        rot = int(s["tags"]["rotate"]) % 360
    if rot in (90, 270):
        w, h = h, w
    dur = float(s.get("duration") or data.get("format", {}).get("duration") or 0)
    names = (data.get("format", {}).get("format_name") or "")
    if container == "mp4" and "mp4" not in names:
        raise VideoError("The file's contents are not MP4 even though its name says .mp4.")
    if container == "webm" and "webm" not in names and "matroska" not in names:
        raise VideoError("The file's contents are not WebM even though its name says .webm.")
    return VideoInfo(container, dur, w, h, (s.get("codec_name") or "").lower())


# ------------------------------------------------------------------ public API
def inspect(uploaded, name=None):
    """Validate an UploadedFile (or any file object with .name). Returns VideoInfo or raises VideoError."""
    name = name or getattr(uploaded, "name", "") or ""
    ext = os.path.splitext(name)[1].lower()
    if ext not in ALLOWED_EXT:
        raise VideoError("Please choose an MP4 or WebM video (.mp4 / .webm).")
    container = ALLOWED_EXT[ext]
    limit = settings.MAX_VIDEO_UPLOAD_MB * 1024 * 1024
    size = getattr(uploaded, "size", None)
    if size is not None and size > limit:
        raise VideoError(f"This video is {size / 1048576:.0f} MB; the limit is {settings.MAX_VIDEO_UPLOAD_MB} MB.")
    if size == 0:
        raise VideoError("The uploaded file is empty.")
    mode = getattr(settings, "VIDEO_PROBE", "auto")
    uploaded.seek(0)
    head = uploaded.read(12); uploaded.seek(0)
    if container == "mp4" and head[4:8] != b"ftyp":
        raise VideoError("The file's contents are not MP4 even though its name says .mp4.")
    if container == "webm" and head[:4] != b"\x1a\x45\xdf\xa3":
        raise VideoError("The file's contents are not WebM even though its name says .webm.")
    try:
        if mode != "python" and ffprobe_path():
            tmp = getattr(uploaded, "temporary_file_path", None)
            if tmp:
                info = _probe_ffprobe(tmp(), container)
            else:
                with tempfile.NamedTemporaryFile(suffix=ext, delete=False) as t:
                    for chunk in uploaded.chunks():
                        t.write(chunk)
                try:
                    info = _probe_ffprobe(t.name, container)
                finally:
                    os.unlink(t.name)
        elif mode == "ffprobe":
            raise VideoError("ffprobe is not installed on the server.")
        else:
            info = _parse_mp4(uploaded) if container == "mp4" else _parse_webm(uploaded)
    except VideoError:
        raise
    except Exception:
        raise VideoError("This video could not be read; the file looks damaged or unsupported.")
    finally:
        uploaded.seek(0)
    if info.width <= 0 or info.height <= 0:
        raise VideoError("The video has no valid picture size.")
    if info.duration <= 0 or not math.isfinite(info.duration):
        raise VideoError("The video has no valid duration.")
    maxd = getattr(settings, "MAX_VIDEO_DURATION_SECONDS", 0)
    if maxd and info.duration > maxd:
        raise VideoError(f"This video is {info.duration / 60:.1f} minutes long; the limit is {maxd / 60:.0f} minutes.")
    if info.height <= info.width:
        raise VideoError(f"This video is {info.width}×{info.height} (landscape or square). VELVET VISUALS is for portrait videos "
                         "such as 9:16 reels (for example 1080×1920).")
    if info.codec and info.codec not in OK_CODECS:
        raise VideoError(f"The video codec “{info.codec}” is not supported by browsers. Re-export it as H.264 (MP4) or VP9 (WebM).")
    return info
