"""Scan a folder (e.g. D:\\Music) and import every supported audio file into one user's library.

    python manage.py import_folder "D:\\Music" --user demo

A .lrc file with the same name next to a song is attached as its lyrics. Files already in the
library (same content) are skipped, so the command is safe to run again.
"""
from pathlib import Path

from django.contrib.auth import get_user_model
from django.core.files import File
from django.core.management.base import BaseCommand, CommandError

from apps.music.importer import ALLOWED, AudioUploadError, import_audio


class Command(BaseCommand):
    help = "Import all MP3/WAV/FLAC/M4A/OGG files from a folder into a user's library."

    def add_arguments(self, parser):
        parser.add_argument("folder")
        parser.add_argument("--user", required=True, help="username that will own the tracks")
        parser.add_argument("--no-recursive", action="store_true", help="do not descend into sub-folders")

    def handle(self, *args, **opts):
        root = Path(opts["folder"]).expanduser()
        if not root.is_dir():
            raise CommandError(f"Folder not found: {root}")
        User = get_user_model()
        try:
            user = User.objects.get(username=opts["user"])
        except User.DoesNotExist:
            raise CommandError(f"No such user: {opts['user']} (create it first, e.g. on the Register page)")
        files = root.glob("*") if opts["no_recursive"] else root.rglob("*")
        added = skipped = failed = 0
        for path in sorted(p for p in files if p.is_file() and p.suffix.lower() in ALLOWED):
            lrc = path.with_suffix(".lrc")
            with open(path, "rb") as fh:
                lyr = open(lrc, "rb") if lrc.exists() else None
                try:
                    import_audio(user, File(fh, name=path.name), File(lyr, name=lrc.name) if lyr else None)
                    added += 1
                    self.stdout.write(f"  + {path.name}")
                except AudioUploadError as exc:
                    if str(exc).startswith("Already in your library"):
                        skipped += 1
                    else:
                        failed += 1
                        self.stderr.write(f"  ! {path.name}: {exc}")
                finally:
                    if lyr:
                        lyr.close()
        self.stdout.write(self.style.SUCCESS(f"Done: {added} added, {skipped} already in library, {failed} failed."))
