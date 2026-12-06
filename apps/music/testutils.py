"""Helpers that build real audio files (WAV + ID3 tags + cover art) for tests."""
import hashlib
import struct
import io
import os
import tempfile
import wave

from django.core.files.uploadedfile import SimpleUploadedFile
from mutagen.id3 import APIC, TALB, TCON, TIT2, TPE1, TPE2, TRCK, TDRC
from mutagen.wave import WAVE
from PIL import Image


def make_cover(color=(220, 40, 90)):
    img = Image.new("RGB", (300, 300), color)
    for x in range(0, 300, 20):
        for y in range(300):
            img.putpixel((x, y), (255, 255, 255))
    buf = io.BytesIO()
    img.save(buf, "JPEG")
    return buf.getvalue()


def make_wav(title="Song", artist="Artist", album="Album", seconds=1, cover=True, track="1/10",
             albumartist=None, genre="Pop", year="2007", name=None, cover_color=None, tone=None):
    seed = hashlib.sha256(f"{title}{artist}{album}".encode()).digest()
    frames = (seed * 2 + b"\x00\x00" * 8000 * seconds)[: 2 * 8000 * seconds]
    if tone:                                                       # audible, analyser-visible signal (the default is near-silence)
        import math
        frames = b"".join(struct.pack("<h", int(11000 * math.sin(2 * math.pi * tone * i / 8000) * (0.65 + 0.35 * math.sin(i / 900)))) for i in range(8000 * seconds))
    raw = io.BytesIO()
    with wave.open(raw, "wb") as w:
        w.setnchannels(1); w.setsampwidth(2); w.setframerate(8000)
        w.writeframes(frames)
    fd, path = tempfile.mkstemp(suffix=".wav")
    try:
        with os.fdopen(fd, "wb") as fh:
            fh.write(raw.getvalue())
        a = WAVE(path)
        a.add_tags()
        t = a.tags
        t.add(TIT2(encoding=3, text=title)); t.add(TPE1(encoding=3, text=artist)); t.add(TALB(encoding=3, text=album))
        t.add(TRCK(encoding=3, text=track)); t.add(TCON(encoding=3, text=genre)); t.add(TDRC(encoding=3, text=year))
        if albumartist:
            t.add(TPE2(encoding=3, text=albumartist))
        if cover:
            t.add(APIC(encoding=3, mime="image/jpeg", type=3, desc="c", data=make_cover(cover_color) if cover_color else make_cover()))
        a.save()
        with open(path, "rb") as fh:
            data = fh.read()
    finally:
        os.unlink(path)
    return SimpleUploadedFile(name or f"{title}.wav", data, content_type="audio/wav")


LRC = "[ti:Test]\n[offset:+500]\n[00:01.00]First line\n[00:03.50]Second line\n[00:05.00][00:09.00]Chorus\n"


# ---- VELVET VISUALS test media -------------------------------------------------------------------------------
import shutil as _shutil
import struct as _struct
import subprocess as _sp
import tempfile as _tmp

from django.core.files.uploadedfile import SimpleUploadedFile as _Up


def _box(t, payload):
    return _struct.pack(">I4s", 8 + len(payload), t) + payload


def fake_mp4(w=1080, h=1920, seconds=15, rotate=0, name="clip.mp4", extra=b""):
    """A structurally valid MP4 header (not playable) so the built-in reader can be tested anywhere."""
    mvhd = _box(b"mvhd", _struct.pack(">BxxxIIII", 0, 0, 0, 1000, seconds * 1000) + b"\0" * 80)
    a, b = {0: (1, 0), 90: (0, 1), 270: (0, -1), 180: (-1, 0)}[rotate]
    matrix = _struct.pack(">9i", a << 16, b << 16, 0, -b << 16, a << 16, 0, 0, 0, 0x40000000)
    tkhd = _box(b"tkhd", _struct.pack(">BxxxIIIII", 0, 0, 0, 1, 0, seconds * 1000) + b"\0" * 8 + b"\0" * 8 + matrix + _struct.pack(">II", w << 16, h << 16))
    hdlr = _box(b"hdlr", b"\0" * 4 + b"\0" * 4 + b"vide" + b"\0" * 12 + b"v\0")
    trak = _box(b"trak", tkhd + _box(b"mdia", hdlr))
    data = _box(b"ftyp", b"isom\0\0\2\0isomiso2mp41") + _box(b"mdat", b"\0" * 64) + _box(b"moov", mvhd + trak) + extra
    return _Up(name, data, content_type="video/mp4")


def _ebml(eid, payload):
    n = len(payload)
    return eid + (bytes([0x80 | n]) if n < 127 else bytes([0x40 | (n >> 8), n & 255])) + payload


def fake_webm(w=720, h=1280, seconds=10, name="clip.webm"):
    uint = lambda v: v.to_bytes(max(1, (v.bit_length() + 7) // 8), "big")
    header = _ebml(b"\x1a\x45\xdf\xa3", _ebml(b"\x42\x82", b"webm"))
    info = _ebml(b"\x15\x49\xa9\x66", _ebml(b"\x2a\xd7\xb1", uint(1000000)) + _ebml(b"\x44\x89", _struct.pack(">f", seconds * 1000.0)))
    video = _ebml(b"\xe0", _ebml(b"\xb0", uint(w)) + _ebml(b"\xba", uint(h)))
    entry = _ebml(b"\xae", _ebml(b"\x83", b"\x01") + _ebml(b"\x86", b"V_VP9") + video)
    tracks = _ebml(b"\x16\x54\xae\x6b", entry)
    seg = _ebml(b"\x18\x53\x80\x67", info + tracks + _ebml(b"\x1f\x43\xb6\x75", b"\0\0"))
    return _Up(name, header + seg, content_type="video/webm")


def ffmpeg_ok():
    return bool(_shutil.which("ffmpeg"))


def real_video(w=360, h=640, seconds=2, fmt="mp4", name=None, fps=10):
    """A genuinely encoded, playable test clip (needs ffmpeg). A moving gradient with a frame counter so seeking is visible."""
    name = name or f"real.{fmt}"
    with _tmp.TemporaryDirectory() as d:
        out = f"{d}/o.{fmt}"
        codec = ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-movflags", "+faststart"] if fmt == "mp4" else ["-c:v", "libvpx", "-b:v", "300k", "-pix_fmt", "yuv420p"]
        _sp.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", f"testsrc2=size={w}x{h}:rate={fps}:duration={seconds}", "-an", *codec, out], check=True)
        data = open(out, "rb").read()
    return _Up(name, data, content_type=f"video/{fmt}")
