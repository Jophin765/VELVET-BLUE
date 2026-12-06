
import json
import os
import sys
import time
import socket
import threading
from pathlib import Path

BASE_DIR = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(BASE_DIR))

# Persistent application data location
APP_DATA_DIR = (
    Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local")
    / "VELVET BLUE"
)

APP_DATA_DIR.mkdir(parents=True, exist_ok=True)

# Persistent WebView2 browser profile
WEBVIEW_DATA_DIR = APP_DATA_DIR / "WebView2"
WEBVIEW_DATA_DIR.mkdir(parents=True, exist_ok=True)

# The official Windows icon, shipped next to the bundled app (see desktop/VELVET_BLUE.spec). One application
# identity for the process and its shortcuts (see desktop/VELVET_BLUE_Setup.iss), so the taskbar keeps the icon.
ICON_FILE = "velvet_blue_elizabeth_icon_max.ico"
APP_USER_MODEL_ID = "Jophin765.VELVETBLUE"


def window_icon():
    """Path to the supplied icon inside the bundle, or None when it is not present (the exe resource still
    carries the same icon, so the window is never left without one)."""
    base = Path(getattr(sys, "_MEIPASS", BASE_DIR))
    path = base / ICON_FILE
    return str(path) if path.is_file() else None


def claim_windows_identity():
    """Give the process the same AppUserModelID as its Start Menu/Desktop shortcuts, so Windows treats it as
    one application with one icon instead of an anonymous process. Cosmetic only: never fatal."""
    if sys.platform != "win32":
        return
    try:
        import ctypes

        ctypes.windll.shell32.SetCurrentProcessExplicitAppUserModelID(APP_USER_MODEL_ID)
    except Exception:                      # noqa: BLE001 - the window icon must never stop the app starting
        pass


def register_windows_identity():
    """Give the AppUserModelID a display name and an icon.

    A process that declares an explicit AppUserModelID is drawn by the taskbar from that identity, not from
    its window icon: without this registration Windows substitutes the generic document glyph on the taskbar
    button even though the window itself (WM_GETICON) already carries the supplied artwork. The entry is
    rewritten on every start, so it survives updates, a moved installation and a portable copy."""
    if sys.platform != "win32":
        return
    try:
        import winreg

        icon = Path(getattr(sys, "_MEIPASS", BASE_DIR)) / ICON_FILE
        key_path = rf"Software\Classes\AppUserModelId\{APP_USER_MODEL_ID}"
        with winreg.CreateKeyEx(winreg.HKEY_CURRENT_USER, key_path, 0, winreg.KEY_WRITE) as key:
            winreg.SetValueEx(key, "DisplayName", 0, winreg.REG_SZ, "VELVET BLUE")
            if icon.is_file():
                winreg.SetValueEx(key, "IconUri", 0, winreg.REG_SZ, str(icon))
    except Exception:                      # noqa: BLE001 - identity registration must never stop the app starting
        pass

os.environ["DJANGO_SETTINGS_MODULE"] = "config.desktop_settings"

import django
django.setup()

from django.core.management import call_command
from django.core.wsgi import get_wsgi_application
from waitress import create_server
import webview

HOST = "127.0.0.1"


def pick_port(preferred=8765, tries=12):
    """Use 8765 when it is free, otherwise the next free local port (a second copy of the app, or a leftover
    process, must not make the window fail to open with no explanation)."""
    for port in range(preferred, preferred + tries):
        with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as probe:
            try:
                probe.bind((HOST, port))
                return port
            except OSError:
                continue
    raise RuntimeError("VELVET BLUE could not find a free local port to start its server.")


PORT = pick_port()
URL = f"http://{HOST}:{PORT}/"


def wait_for_server(timeout=15):
    deadline = time.monotonic() + timeout

    while time.monotonic() < deadline:
        try:
            with socket.create_connection((HOST, PORT), timeout=0.5):
                return True
        except OSError:
            time.sleep(0.2)

    return False


def selftest():
    """Headless release check: proves the packaged app resolves its templates, static manifest and writable
    data paths without opening a window. Used by scripts/build_release.py; the result is written next to the
    app data so it can be read even though the packaged app has no console."""
    from django.conf import settings
    from django.core.management import call_command
    from django.templatetags.static import static

    report = {"frozen": bool(getattr(sys, "frozen", False)), "ok": False, "checks": {}}
    checks = report["checks"]
    try:
        call_command("check", verbosity=0)
        checks["django_check"] = True
        root = Path(settings.STATIC_ROOT)
        url = static("js/pure.js")
        rel = url.split("/static/", 1)[-1].split("?", 1)[0]
        checks["static_url"] = url
        checks["static_file_exists"] = (root / rel).is_file()
        static_root_source = Path(settings.STATICFILES_DIRS[0])
        checks["static_source_exists"] = (static_root_source / "js" / "pure.js").is_file()
        templates = Path(settings.TEMPLATES[0]["DIRS"][0])
        checks["templates"] = str(templates)
        checks["templates_found"] = (templates / "base.html").is_file()
        checks["static_root"] = str(root)
        checks["database"] = str(settings.DATABASES["default"]["NAME"])
        checks["media_root"] = str(settings.MEDIA_ROOT)
        checks["egg_files"] = len([p for p in list(root.rglob("*velvet-easter-egg*"))
                                  + list(static_root_source.rglob("*velvet-easter-egg*")) if p.is_file()])
        checks["background_4k"] = (root / "video" / "persona-3-reload-dark-hour-silence-3840x2160.mp4").is_file()
        checks["background_1080p"] = (root / "video" / "persona-3-reload-dark-hour-silence-1080p.mp4").is_file()
        checks["poster"] = (root / "video" / "persona3-poster.jpg").is_file()
        report["ok"] = all(checks[k] for k in ("django_check", "static_file_exists", "static_source_exists",
                                               "templates_found", "background_4k", "background_1080p", "poster"))
    except Exception as exc:                      # noqa: BLE001 - the report is the point
        report["error"] = repr(exc)
    out = APP_DATA_DIR / "selftest.json"
    try:
        out.write_text(json.dumps(report, indent=2), encoding="utf-8")
    except OSError:
        pass
    print(json.dumps(report, indent=2))
    return 0 if report["ok"] else 1


def main():
    if "--selftest" in sys.argv:
        sys.exit(selftest())

    claim_windows_identity()
    register_windows_identity()
    print("Starting VELVET BLUE...")

    call_command("migrate", interactive=False, verbosity=0)

    application = get_wsgi_application()
    server = create_server(application, host=HOST, port=PORT)

    server_thread = threading.Thread(target=server.run, daemon=True)
    server_thread.start()

    try:
        if not wait_for_server():
            raise RuntimeError("VELVET BLUE server failed to start.")

        print("VELVET BLUE is ready!")

        webview.create_window(
            "VELVET BLUE",
            URL,
            width=1440,
            height=900,
            min_size=(1100, 700),
            background_color="#080b18"
        )

        webview.start(
            private_mode=False,
            storage_path=str(WEBVIEW_DATA_DIR),
            icon=window_icon()
        )

    finally:
        server.close()
        server_thread.join(timeout=3)

    print("VELVET BLUE closed.")


if __name__ == "__main__":
    main()
