"""Create .env on first run with a fresh random secret key (idempotent, no dependencies)."""
import re
import secrets
from pathlib import Path

root = Path(__file__).resolve().parent.parent
env, example = root / ".env", root / ".env.example"
if not env.exists():
    env.write_text(example.read_text(encoding="utf-8"), encoding="utf-8")
    print("Created .env")
text = env.read_text(encoding="utf-8")
if re.search(r"^DJANGO_SECRET_KEY=(change-me.*)?$", text, re.M):
    text = re.sub(r"^DJANGO_SECRET_KEY=.*$", "DJANGO_SECRET_KEY=" + secrets.token_urlsafe(60), text, count=1, flags=re.M)
    env.write_text(text, encoding="utf-8")
    print("Generated a secret key in .env")
