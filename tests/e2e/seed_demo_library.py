"""Seeds a small demo library that the older browser suites (regression_desktop / features / resolutions / layout) expect:
13 generated tracks (tones, so the visualiser has a real signal) (45 s tones, artwork + tags), 'Midnight Signal' by 'Aster Vale' with an 8-line lyric file (a line every 3 s).
Usage (inside the project):  python manage.py shell -c "exec(open('tests/e2e/seed_demo_library.py').read())"
Creates user demo / Velvet-Blue-2024! if it does not exist. Safe to re-run (duplicates are skipped)."""
from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client
from django.urls import reverse
from apps.music.testutils import make_wav

U = get_user_model()
if not U.objects.filter(username="demo").exists():
    U.objects.create_user("demo", password="Velvet-Blue-2024!")
c = Client(HTTP_HOST="127.0.0.1"); c.login(username="demo", password="Velvet-Blue-2024!")
LRC = "\n".join(f"[00:{i * 3:02d}.00]Signal line {i + 1}" for i in range(8)) + "\n"
ROWS = [("Velvet Hour", "Aster Vale", "Velvet Hour", 247), ("Night Drive", "Aster Vale", "Velvet Hour", 262),
        ("Paper Moons", "Mira Okonkwo", "Paper Moons", 294), ("Glass Garden", "Mira Okonkwo", "Paper Moons", 311), ("Low Tide", "Mira Okonkwo", "Salt", 330),
        ("Afterimage", "The Lanterns", "Salt", 349), ("Static Bloom", "The Lanterns", "Static", 370), ("Hollow Sun", "The Lanterns", "Static", 392),
        ("Cold Open", "Juno Hale", "Cold Open", 415), ("Fourth Wall", "Juno Hale", "Cold Open", 440), ("Last Train", "Juno Hale", "Night Shift", 466), ("Neon Rain", "The Lanterns", "Static", 540), ("Neon Skyline", "Juno Hale", "Night Shift", 560), ("Blue Hours", "Mira Okonkwo", "Paper Moons", 500), ("Midnight Signal", "Aster Vale", "Velvet Hour", 220)]   # uploaded LAST so it is first in the default "recently added" order
# format samples (uploaded FIRST so the demo songs stay newest in the default order) for the "audio formats in this browser" check (needs ffmpeg; silently skipped when it is missing)
import shutil, subprocess, tempfile, os
if shutil.which("ffmpeg"):
    for ext, codec in (("mp3", "libmp3lame"), ("flac", "flac"), ("ogg", "libvorbis"), ("m4a", "aac")):
        with tempfile.TemporaryDirectory() as d:
            out = os.path.join(d, f"Format Sample {ext}.{ext}")
            subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "lavfi", "-i", "sine=frequency=330:duration=12", "-c:a", codec, "-metadata", f"title=Format Sample {ext}", "-metadata", "artist=Test Tones", out], check=False)
            if os.path.exists(out):
                r = c.post(reverse("music:api_upload"), {"audio": SimpleUploadedFile(os.path.basename(out), open(out, "rb").read())})
                print("format", ext, r.status_code, r.json().get("error") or "ok")

for i, (title, artist, album, hz) in enumerate(ROWS):
    f = make_wav(title=title, artist=artist, album=album, seconds=45, track=f"{i % 4 + 1}/4", name=f"{title}.wav", tone=hz, cover_color=((40 + i * 17) % 256, (200 - i * 13) % 256, (90 + i * 29) % 256))
    data = {"audio": f}
    if title == "Midnight Signal":
        data["lyrics"] = SimpleUploadedFile("m.lrc", LRC.encode())
    if title == "Blue Hours":                                       # plain (un-timestamped) lyrics
        data["lyrics"] = SimpleUploadedFile("b.lrc", b"Blue hours in the dark\nNo timestamps here\nJust words on a page\nFor the plain-text view\n")
    r = c.post(reverse("music:api_upload"), data)
    print(title, r.status_code, r.json().get("error") or "ok")

# one UNTAGGED file: title comes from the file name (used by the edit-track / upload checks)
import io, math, struct, wave
buf = io.BytesIO()
with wave.open(buf, "wb") as w:
    w.setnchannels(1); w.setsampwidth(2); w.setframerate(8000)
    w.writeframes(b"".join(struct.pack("<h", int(9000 * math.sin(2 * math.pi * 523 * i / 8000))) for i in range(8000 * 30)))
r = c.post(reverse("music:api_upload"), {"audio": SimpleUploadedFile("Some Band - Cool Song.wav", buf.getvalue(), content_type="audio/wav")})
print("Some Band - Cool Song", r.status_code, r.json().get("error") or "ok")
