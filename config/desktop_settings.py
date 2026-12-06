import os
import secrets
from pathlib import Path

APP_DATA_DIR = (
    Path(os.environ.get("LOCALAPPDATA") or Path.home() / "AppData" / "Local")
    / "VELVET BLUE"
)
APP_DATA_DIR.mkdir(parents=True, exist_ok=True)

SECRET_FILE = APP_DATA_DIR / "secret_key.txt"

if not SECRET_FILE.exists():
    SECRET_FILE.write_text(secrets.token_urlsafe(60), encoding="utf-8")

os.environ["DJANGO_SECRET_KEY"] = SECRET_FILE.read_text(encoding="utf-8").strip()
os.environ["DJANGO_DEBUG"] = "False"
os.environ["DJANGO_ALLOWED_HOSTS"] = "127.0.0.1,localhost"
os.environ["DJANGO_SSL_REDIRECT"] = "False"
os.environ["DJANGO_HSTS_SECONDS"] = "0"

from .settings import *

DEBUG = False
SECRET_KEY = os.environ["DJANGO_SECRET_KEY"]
ALLOWED_HOSTS = ["127.0.0.1", "localhost"]

DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.sqlite3",
        "NAME": APP_DATA_DIR / "db.sqlite3",
    }
}

MEDIA_ROOT = APP_DATA_DIR / "media"
MEDIA_ROOT.mkdir(parents=True, exist_ok=True)

SECURE_SSL_REDIRECT = False
SESSION_COOKIE_SECURE = False
CSRF_COOKIE_SECURE = False
SECURE_HSTS_SECONDS = 0
SECURE_HSTS_INCLUDE_SUBDOMAINS = False
SECURE_HSTS_PRELOAD = False
