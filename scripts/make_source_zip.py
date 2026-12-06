"""Build the public source ZIP from an explicit allowlist, then inspect what was written.

    python scripts/make_source_zip.py

Exclusions never depend on .gitignore: only the files and folders listed below are added. The archive is
written to release/, is extracted into a temporary folder, and `manage.py check` is run against the
extracted copy to prove it is usable on its own.
"""
from __future__ import annotations

import hashlib
import os
import shutil
import subprocess
import sys
import tempfile
import zipfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
VERSION = "1.0.0"
PREFIX = f"VELVET_BLUE-{VERSION}"
OUT_DIR = ROOT / "release"
OUT = OUT_DIR / f"VELVET_BLUE_source_v{VERSION}.zip"

FILES = [
    ".env.example",
    ".gitignore",
    "DEPLOYMENT.md",
    "velvet_blue_elizabeth_icon_max.ico",
    "Procfile",
    "QUEUE_REORDERING.md",
    "README.md",
    "gunicorn.conf.py",
    "manage.py",
    "package.json",
    "requirements-s3.txt",
    "requirements.txt",
    "start_velvet_blue.bat",
]
DIRS = ["apps", "config", "templates", "static", "desktop", "scripts", "tests"]

SKIP_DIRS = {"__pycache__", "node_modules", ".pytest_cache", ".mypy_cache", "Output", "output"}
SKIP_FILES = {"settings.py.backup"}
SKIP_SUFFIXES = {".pyc", ".pyo", ".log", ".tmp", ".bak"}
# Never redistributed, whatever folder they are found in.
BLOCKED_PARTS = {"velvet-easter-egg", "persona 3 reload opening"}

REQUIRED = [
    "manage.py",
    "README.md",
    ".env.example",
    "requirements.txt",
    "config/settings.py",
    "config/desktop_settings.py",
    "templates/base.html",
    "static/js/pure.js",
    "static/js/player.js",
    "static/js/egg.js",
    "static/css/main.css",
    "static/video/persona-3-reload-dark-hour-silence-1080p.mp4",
    "static/video/persona-3-reload-dark-hour-silence-3840x2160.mp4",
    "static/video/persona3-poster.jpg",
    "velvet_blue_elizabeth_icon_max.ico",
    "desktop/launcher.py",
    "desktop/VELVET_BLUE.spec",
    "desktop/VELVET_BLUE_Setup.iss",
    "scripts/setup_env.py",
    "apps/music/models.py",
]
FORBIDDEN_NAMES = {"db.sqlite3", "settings.py.backup"}
FORBIDDEN_DIRS = {"media", ".venv", "build", "dist", "staticfiles", "__pycache__", "node_modules", "output"}
FORBIDDEN_FRAGMENTS = ["velvet-easter-egg", "persona 3 reload opening"]


def blocked(rel: Path) -> bool:
    text = f"/{rel.as_posix()}".lower()
    if rel.suffix.lower() in SKIP_SUFFIXES or rel.name in SKIP_FILES:
        return True
    if any(part in SKIP_DIRS for part in rel.parts):
        return True
    return any(name in text for name in BLOCKED_PARTS)


def selected():
    rels = []
    for name in FILES:
        path = ROOT / name
        if not path.is_file():
            raise SystemExit(f"required source file is missing: {name}")
        rels.append(Path(name))
    for name in DIRS:
        base = ROOT / name
        if not base.is_dir():
            raise SystemExit(f"required source folder is missing: {name}")
        for path in sorted(base.rglob("*")):
            if not path.is_file():
                continue
            rel = path.relative_to(ROOT)
            if blocked(rel):
                continue
            rels.append(rel)
    return rels


def build(rels):
    OUT_DIR.mkdir(exist_ok=True)
    if OUT.exists():
        OUT.unlink()
    with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for rel in rels:
            zf.write(ROOT / rel, f"{PREFIX}/{rel.as_posix()}")
    return OUT


def inspect(rels):
    with zipfile.ZipFile(OUT) as zf:
        names = zf.namelist()
        bad = [n for n in names if n.endswith("/")]
        if bad:
            raise SystemExit("archive contains directory entries: " + ", ".join(bad))
        problems = []
        for entry in names:
            low = entry.lower()
            parts = low.split("/")
            if not entry.startswith(PREFIX + "/"):
                problems.append(f"entry outside {PREFIX}/: {entry}")
            if any(part in FORBIDDEN_DIRS for part in parts):
                problems.append(f"private folder in the archive: {entry}")
            if any(part in FORBIDDEN_NAMES for part in parts):
                problems.append(f"private file in the archive: {entry}")
            name = parts[-1]
            if name == ".env" or (name.startswith(".env.") and name != ".env.example"):
                problems.append(f"environment file in the archive: {entry}")
            for fragment in FORBIDDEN_FRAGMENTS:
                if fragment in low:
                    problems.append(f"private media in the archive: {entry}")
        for rel in REQUIRED:
            if f"{PREFIX}/{rel}" not in names:
                problems.append(f"required file missing from the archive: {rel}")
        # The overlay plays one designated clip; the removed file picker must not reappear in the sources.
        for rel in ("static/js/egg.js", "templates/base.html"):
            if f"{PREFIX}/{rel}" in names:
                text = zf.read(f"{PREFIX}/{rel}").decode("utf-8", "replace")
                for marker in ("velvet-egg-pick", "velvet-egg-file", "egg__pick"):
                    if marker in text:
                        problems.append(f"removed local-video picker still present in {rel}")
        # The official icon must travel exactly as supplied: the spec and the installer script both reference it.
        icon = "velvet_blue_elizabeth_icon_max.ico"
        if f"{PREFIX}/{icon}" in names and zf.read(f"{PREFIX}/{icon}") != (ROOT / icon).read_bytes():
            problems.append(f"{icon} in the archive is not byte-identical to the project icon")
        total = sum(info.file_size for info in zf.infolist())
        if problems:
            raise SystemExit("Source ZIP verification failed:\n  - " + "\n  - ".join(problems))
        print(f"OK  {len(names)} files, {total:,} bytes uncompressed")
        for rel in REQUIRED:
            info = zf.getinfo(f"{PREFIX}/{rel}")
            print(f"    {info.file_size:>12,}  {rel}")


def usable():
    """Extract and run the project's own checks with a throwaway environment (no .env, no database)."""
    tmp = Path(tempfile.mkdtemp(prefix="velvet-source-"))
    try:
        with zipfile.ZipFile(OUT) as zf:
            zf.extractall(tmp)
        root = tmp / PREFIX
        env = dict(os.environ, DJANGO_DEBUG="True", DJANGO_SECRET_KEY="source-archive-check-only",
                   DJANGO_SSL_REDIRECT="False")
        env.pop("VELVET_PUBLIC_BUILD", None)
        subprocess.run([sys.executable, "manage.py", "check"], cwd=root, env=env, check=True)
        subprocess.run([sys.executable, "-m", "compileall", "-q", "apps", "config"], cwd=root, env=env, check=True)
        print("OK  extracted copy passes `manage.py check` and compiles")
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def main() -> int:
    rels = selected()
    build(rels)
    inspect(rels)
    usable()
    print(f"\nSource archive: {OUT}\nSize: {OUT.stat().st_size:,} bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
