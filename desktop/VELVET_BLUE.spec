import os
from pathlib import Path
from PyInstaller.utils.hooks import collect_all, collect_submodules

ROOT = Path(SPECPATH).parent

# Public vs private build.
#   VELVET_PUBLIC_BUILD=1  -> the optional Easter egg clip is left out of the bundle (safe to redistribute).
#   unset                  -> a local/private build, which may include static/video/velvet-easter-egg.mp4.
# The clip is copyrighted footage: it must never be part of a public build or a public source archive. The app
# works either way — when the file is absent the hidden Home clip just reports that it is missing.
PUBLIC_BUILD = os.environ.get("VELVET_PUBLIC_BUILD") == "1"
EGG_NAME = "velvet-easter-egg"
# Public and private builds never share an output folder, so one can never be mistaken for (or overwrite) the other.
BUILD_NAME = "VELVET_BLUE_public" if PUBLIC_BUILD else "VELVET_BLUE_private"
# The official Windows icon: the supplied .ico is embedded in the exe unchanged and also shipped next to the
# app, so the window and taskbar can load the very same artwork at runtime.
ICON = ROOT / "velvet_blue_elizabeth_icon_max.ico"
if not ICON.is_file():
    raise SystemExit("VELVET BLUE build icon is missing: " + ICON.name)


def tree(src, prefix):
    """(file, destination folder) for every file under `src`, minus the optional clip in a public build.
    Hashed copies in staticfiles are matched by name too, so nothing stale slips through."""
    out = []
    for path in sorted(src.rglob("*")):
        if not path.is_file():
            continue
        if PUBLIC_BUILD and EGG_NAME in path.name:
            continue
        rel = path.relative_to(src)
        parent = rel.parent.as_posix()
        out.append((str(path), prefix if parent == "." else prefix + "/" + parent))
    return out

# Build guard: refuse to package an app with missing or stale assets instead of shipping a silent installer.
REQUIRED = [ROOT / "templates", ROOT / "static", ROOT / "staticfiles" / "staticfiles.json"] + [
    ROOT / "staticfiles" / rel for rel in ("js/player.js", "js/soundlab.js", "js/ui.js", "css/main.css")
]
MISSING = [str(p.relative_to(ROOT)) for p in REQUIRED if not p.exists()]
if MISSING:
    raise SystemExit(
        "VELVET BLUE build inputs are missing: " + ", ".join(MISSING)
        + "\nRun `python manage.py collectstatic --noinput` before PyInstaller."
    )

# A stale/incorrect manifest is exactly what shipped an old build once. A public build must also never inherit a
# manifest that still lists the optional clip.
MANIFEST = (ROOT / "staticfiles" / "staticfiles.json").read_text(encoding="utf-8")
if PUBLIC_BUILD and EGG_NAME in MANIFEST:
    raise SystemExit(
        "VELVET BLUE public build: staticfiles.json still references the optional Easter egg clip.\n"
        "Run `python manage.py collectstatic --noinput --clear --ignore \"*velvet-easter-egg*\"` first."
    )

datas = (
    [(str(ROOT / "templates"), "templates"), (str(ICON), ".")]
    + tree(ROOT / "static", "static")
    + tree(ROOT / "staticfiles", "staticfiles")
)

if PUBLIC_BUILD:
    print("VELVET BLUE: public build — the optional Easter egg clip is excluded.")
    if any((ROOT / "static" / "video").glob(EGG_NAME + "*")):
        print("VELVET BLUE: note — the local clip exists but is not packaged in a public build.")

binaries = []
hiddenimports = []

for package in ["django", "waitress", "webview", "bottle", "clr_loader", "pythonnet", "whitenoise"]:
    package_datas, package_binaries, package_hidden = collect_all(package)
    datas += package_datas
    binaries += package_binaries
    hiddenimports += package_hidden

hiddenimports += collect_submodules("apps")
hiddenimports += collect_submodules("config")

a = Analysis(
    [str(ROOT / "desktop" / "launcher.py")],
    pathex=[str(ROOT)],
    binaries=binaries,
    datas=datas,
    hiddenimports=hiddenimports,
    hookspath=[],
    hooksconfig={},
    runtime_hooks=[],
    excludes=["pytest", "tests", "tkinter"],
    noarchive=False,
)

pyz = PYZ(a.pure)

exe = EXE(
    pyz,
    a.scripts,
    [],
    exclude_binaries=True,
    name="VELVET_BLUE",
    icon=str(ICON),
    debug=False,
    strip=False,
    upx=False,
    console=False,
)

coll = COLLECT(
    exe,
    a.binaries,
    a.datas,
    strip=False,
    upx=False,
    name=BUILD_NAME,
)
