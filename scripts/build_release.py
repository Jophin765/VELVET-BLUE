"""Reproducible release build for VELVET BLUE.

    python scripts/build_release.py --target public
    python scripts/build_release.py --target private

Every run starts with a REAL `collectstatic --clear`, which removes obsolete hashed files and rewrites
staticfiles.json from the current sources. The manifest is then checked against the source files before
PyInstaller runs, the packaged folder is inspected, and only then is Inno Setup called.

The public target never contains the optional Easter egg clip: collectstatic ignores it, the manifest is
checked for it, the spec excludes it and the installer excludes it again. The private target keeps it and
writes to its own folder and installer name, so the two can never overwrite or be mistaken for each other.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import re
import struct
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
PY = sys.executable
EGG = "velvet-easter-egg"
ISCC_CANDIDATES = [
    Path(r"C:\Program Files\Inno Setup 7\ISCC.exe"),
    Path(r"C:\Program Files\Inno Setup 6\ISCC.exe"),
    Path(r"C:\Program Files (x86)\Inno Setup 6\ISCC.exe"),
]
# Assets whose collected copy must be byte-identical to the source file: these are the ones the last release shipped stale.
CHECKED_SOURCES = [
    "js/pure.js",
    "js/player.js",
    "js/ui.js",
    "js/soundlab.js",
    "js/egg.js",
    "css/main.css",
]
HASHED_REF = re.compile(rb"\.[0-9a-f]{12}\.")
# The hidden clip has exactly one source. Any of these strings in a packaged UI means an older picker was shipped.
PICKER_MARKERS = ("velvet-egg-pick", "velvet-egg-file", "egg__pick")
# The official Windows identity. Every shipped EXE must carry these exact images, not a stand-in.
ICON = ROOT / "velvet_blue_elizabeth_icon_max.ico"


def verify_no_picker(dist: Path):
    internal = dist / "_internal"
    targets = [internal / "templates" / "base.html"]
    for folder in (internal / "static" / "js", internal / "staticfiles" / "js"):
        targets += sorted(folder.glob("egg*.js"))
    hits = []
    for path in targets:
        if not path.is_file():
            continue
        text = path.read_text(encoding="utf-8", errors="replace")
        hits += [f"{path.relative_to(dist)}: {marker}" for marker in PICKER_MARKERS if marker in text]
    if hits:
        raise SystemExit("The packaged UI still contains the removed local-video picker:\n  - " + "\n  - ".join(hits))
    print("OK  packaged UI has no local-video picker")


def same_content(source: bytes, collected: bytes, name: str) -> bool:
    """Collected CSS is rewritten by the manifest storage (every url() points at a hashed file); undo that
    rewriting before comparing, so a genuinely stale copy is still caught while the rewrite is not."""
    if name.endswith(".css"):
        return HASHED_REF.sub(b".", collected) == HASHED_REF.sub(b".", source)
    return collected == source


def build_env(target: str) -> dict:
    env = dict(os.environ)
    env["DJANGO_DEBUG"] = "False"          # required for CompressedManifestStaticFilesStorage
    env["DJANGO_SSL_REDIRECT"] = "False"
    env["DJANGO_HSTS_SECONDS"] = "0"
    env.setdefault("DJANGO_SECRET_KEY", "release-build-only-key-not-used-at-runtime")
    if target == "public":
        env["VELVET_PUBLIC_BUILD"] = "1"
    else:
        env.pop("VELVET_PUBLIC_BUILD", None)
    return env


def run(cmd, env, **kwargs):
    print("\n$", " ".join(str(c) for c in cmd))
    subprocess.run([str(c) for c in cmd], cwd=ROOT, env=env, check=True, **kwargs)


def collectstatic(env, target: str):
    cmd = [PY, "manage.py", "collectstatic", "--noinput", "--clear", "-v", "1"]
    if target == "public":
        cmd += ["--ignore", f"*{EGG}*"]
    run(cmd, env)


def verify_manifest(target: str):
    root = ROOT / "staticfiles"
    manifest_path = root / "staticfiles.json"
    if not manifest_path.is_file():
        raise SystemExit("staticfiles.json was not written — collectstatic did not use the manifest storage.")
    data = json.loads(manifest_path.read_text(encoding="utf-8"))
    paths = data.get("paths", {})
    problems = []
    if target == "public" and EGG in manifest_path.read_text(encoding="utf-8"):
        problems.append("the public manifest still references the Easter egg clip")
    for source, hashed in paths.items():
        target_file = root / hashed
        if not target_file.is_file():
            problems.append(f"manifest entry has no file: {hashed}")
            continue
        digest = hashlib.md5(target_file.read_bytes()).hexdigest()[:12]
        if digest not in Path(hashed).name:
            problems.append(f"content hash does not match its name: {hashed}")
    for source in CHECKED_SOURCES:
        hashed = paths.get(source)
        if not hashed:
            problems.append(f"not in the manifest: {source}")
            continue
        collected = (root / hashed).read_bytes()
        if not same_content((ROOT / "static" / source).read_bytes(), collected, source):
            problems.append(f"collected copy is older than the source: {source}")
    for rel in ("video/persona-3-reload-dark-hour-silence-3840x2160.mp4",
                "video/persona-3-reload-dark-hour-silence-1080p.mp4",
                "video/persona3-poster.jpg"):
        if rel not in paths:
            problems.append(f"home background asset missing from the manifest: {rel}")
    if problems:
        raise SystemExit("Static verification failed:\n  - " + "\n  - ".join(problems))
    print(f"OK  manifest: {len(paths)} entries, hashes and source copies match"
          + ("; no Easter egg reference" if target == "public" else "; Easter egg present (private)"))


def ico_frames(path: Path) -> set[str]:
    """SHA-256 of every image inside an .ico file, so two icons can be compared image by image."""
    data = path.read_bytes()
    count = struct.unpack_from("<HHH", data, 0)[2]
    frames = set()
    for i in range(count):
        size, offset = struct.unpack_from("<BBBBHHII", data, 6 + i * 16)[6:8]
        frames.add(hashlib.sha256(data[offset:offset + size]).hexdigest())
    return frames


def exe_frames(exe: Path) -> set[str]:
    """SHA-256 of every RT_ICON image embedded in a PE file. The resource tree is read directly so the build
    needs no extra dependency, and a generic PyInstaller icon shows up as a set that does not match the ICO."""
    data = exe.read_bytes()
    pe = struct.unpack_from("<I", data, 0x3C)[0]
    if data[pe:pe + 4] != b"PE\0\0":
        raise SystemExit(f"{exe.name} is not a PE executable")
    coff = pe + 4
    sections_count = struct.unpack_from("<H", data, coff + 2)[0]
    optional_size = struct.unpack_from("<H", data, coff + 16)[0]
    optional = coff + 20
    directories = optional + (96 if struct.unpack_from("<H", data, optional)[0] == 0x10B else 112)
    resource_rva = struct.unpack_from("<I", data, directories + 2 * 8)[0]
    if not resource_rva:
        return set()
    sections = []
    for i in range(sections_count):
        header = optional + optional_size + i * 40
        virtual_size, virtual_address, raw_size, raw_pointer = struct.unpack_from("<IIII", data, header + 8)
        sections.append((virtual_address, max(virtual_size, raw_size), raw_pointer))

    def offset(rva: int) -> int:
        for address, size, pointer in sections:
            if address <= rva < address + size:
                return pointer + (rva - address)
        raise SystemExit(f"{exe.name} has a resource that is not inside any section")

    base = offset(resource_rva)

    def children(directory: int):
        directory += base
        named, ids = struct.unpack_from("<HH", data, directory + 12)
        for i in range(named + ids):
            name, child = struct.unpack_from("<II", data, directory + 16 + i * 8)
            yield name & 0x7FFFFFFF, child

    frames = set()
    for resource_type, type_offset in children(0):
        if resource_type != 3 or not type_offset & 0x80000000:      # RT_ICON only
            continue
        for _name, name_offset in children(type_offset & 0x7FFFFFFF):
            for _language, entry_offset in children(name_offset & 0x7FFFFFFF):
                if entry_offset & 0x80000000:
                    continue
                rva, size = struct.unpack_from("<II", data, base + entry_offset)
                start = offset(rva)
                frames.add(hashlib.sha256(data[start:start + size]).hexdigest())
    return frames


def verify_icon(exe: Path):
    """Fail the build if the shipped binary does not carry exactly the supplied artwork: this is what makes the
    official identity survive future rebuilds instead of silently falling back to the generic icon."""
    if not ICON.is_file():
        raise SystemExit(f"The official icon is missing: {ICON}")
    expected = ico_frames(ICON)
    actual = exe_frames(exe)
    if actual != expected:
        raise SystemExit(f"{exe.name} does not carry the official icon: {len(actual)} embedded image(s), "
                         f"{len(actual & expected)} of {len(expected)} match {ICON.name}")
    print(f"OK  {exe.name}: {len(actual)} icon image(s), all identical to {ICON.name}")


def pyinstaller(env, target: str):
    run([PY, "-m", "PyInstaller", "--noconfirm", "--distpath", str(ROOT / "dist"),
         "--workpath", str(ROOT / "build"), str(ROOT / "desktop" / "VELVET_BLUE.spec")], env=env)
    dist = ROOT / "dist" / f"VELVET_BLUE_{target}"
    exe = dist / "VELVET_BLUE.exe"
    internal = dist / "_internal"
    if not exe.is_file():
        raise SystemExit(f"PyInstaller produced no executable at {exe}")
    manifest = internal / "staticfiles" / "staticfiles.json"
    if not manifest.is_file():
        raise SystemExit("The packaged app has no staticfiles manifest.")
    egg_files = [p for p in dist.rglob("*") if EGG in p.name]
    if target == "public" and egg_files:
        raise SystemExit("The public distribution contains Easter egg files: "
                         + ", ".join(str(p.relative_to(dist)) for p in egg_files))
    if target == "private" and not egg_files:
        print("NOTE private build has no local Easter egg clip (it was not in static/video).")
    packaged_manifest = json.loads(manifest.read_text(encoding="utf-8")).get("paths", {})
    for source in CHECKED_SOURCES:
        hashed = packaged_manifest.get(source)
        if not hashed or not (internal / "staticfiles" / hashed).is_file():
            raise SystemExit(f"The packaged app does not contain the current build of {source}")
        if not same_content((ROOT / "static" / source).read_bytes(),
                             (internal / "staticfiles" / hashed).read_bytes(), source):
            raise SystemExit(f"The packaged {source} is not the current source file")
    verify_no_picker(dist)
    verify_icon(exe)
    print(f"OK  dist/{dist.name}: current JS/CSS, {len(egg_files)} Easter egg file(s)")
    return dist


def installer(env, target: str):
    iscc = next((p for p in ISCC_CANDIDATES if p.is_file()), None)
    if iscc is None:
        raise SystemExit("Inno Setup compiler (ISCC.exe) was not found.")
    run([iscc, str(ROOT / "desktop" / "VELVET_BLUE_Setup.iss")], env=env)
    out = ROOT / "desktop" / "Output" / f"VELVET_BLUE_Setup_{target}.exe"
    if not out.is_file():
        raise SystemExit(f"The installer was not written to {out}")
    verify_icon(out)
    print(f"OK  installer: {out.relative_to(ROOT)}  {out.stat().st_size:,} bytes")
    return out


def main() -> int:
    parser = argparse.ArgumentParser(description="Build the public or private VELVET BLUE release.")
    parser.add_argument("--target", choices=("public", "private"), required=True)
    parser.add_argument("--skip-installer", action="store_true", help="stop after the packaged folder")
    args = parser.parse_args()

    env = build_env(args.target)
    print(f"VELVET BLUE — {args.target} build")
    collectstatic(env, args.target)
    verify_manifest(args.target)
    pyinstaller(env, args.target)
    if not args.skip_installer:
        installer(env, args.target)
    return 0


if __name__ == "__main__":
    sys.exit(main())
