import shutil
import tempfile

from django.contrib.auth import get_user_model
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase, override_settings
from django.urls import reverse

from .lyrics import parse_lrc
from .models import Album, Artist, Track
from .testutils import LRC, make_wav

User = get_user_model()
TMP = tempfile.mkdtemp(prefix="vb-test-")


def tearDownModule():
    shutil.rmtree(TMP, ignore_errors=True)


@override_settings(MEDIA_ROOT=TMP, LRCLIB_ENABLED=False)
class Base(TestCase):
    def setUp(self):
        self.user = User.objects.create_user("aki", password="pw-12345-xyz")
        self.other = User.objects.create_user("jun", password="pw-12345-xyz")
        self.client.login(username="aki", password="pw-12345-xyz")

    def upload(self, f, lyrics=None, client=None):
        data = {"audio": f}
        if lyrics:
            data["lyrics"] = lyrics
        return (client or self.client).post(reverse("music:api_upload"), data)

    def add(self, **kw):
        r = self.upload(make_wav(**kw))
        self.assertEqual(r.status_code, 200, r.content)
        return Track.objects.get(pk=r.json()["track"]["id"])


class UploadTests(Base):
    def test_upload_extracts_metadata_and_artwork(self):
        t = self.add(title="Mass Destruction", artist="Lotus Juice", album="Reload", track="3/12")
        self.assertEqual((t.title, t.artist.name, t.album.title, t.track_number), ("Mass Destruction", "Lotus Juice", "Reload", 3))
        self.assertEqual(t.year, 2007)
        self.assertEqual(t.genre, "Pop")
        self.assertAlmostEqual(t.duration, 1.0, delta=0.1)
        self.assertEqual(t.format, "wav")
        self.assertTrue(t.artwork and t.thumb and t.album.artwork)
        self.assertRegex(t.color, r"^#[0-9a-f]{6}$")
        self.assertTrue(t.file.name.startswith(f"music/{self.user.pk}/"))
        self.assertTrue(t.file.storage.exists(t.file.name))
        self.assertEqual(t.owner, self.user)

    def test_missing_tags_fall_back(self):
        f = make_wav(title="", artist="", album="", cover=False, name="my_cool_song.wav")
        t = Track.objects.get(pk=self.upload(f).json()["track"]["id"])
        self.assertEqual(t.title, "my cool song")
        self.assertEqual(t.artist.name, "Unknown Artist")
        self.assertEqual(t.album.title, "Unknown Album")
        self.assertIn("static", t.art_url)  # placeholder cover

    def test_album_artist_groups_compilations(self):
        a = self.add(title="A", artist="X", album="Comp", albumartist="Various")
        b = self.add(title="B", artist="Y", album="Comp", albumartist="Various")
        self.assertEqual(a.album_id, b.album_id)
        self.assertEqual(a.album.artist.name, "Various")

    def test_rejects_bad_uploads(self):
        for name, content in [("evil.exe", b"MZ" + b"0" * 100), ("fake.mp3", b"this is not audio at all" * 20),
                              ("x.wav", b"RIFF" + b"\x00" * 50), ("empty.mp3", b"")]:
            r = self.upload(SimpleUploadedFile(name, content))
            self.assertEqual(r.status_code, 400, name)
            self.assertFalse(r.json()["ok"])
        self.assertEqual(Track.objects.count(), 0)

    def test_extension_must_match_content(self):
        f = make_wav(title="Sneaky")
        r = self.upload(SimpleUploadedFile("Sneaky.mp3", f.read()))
        self.assertEqual(r.status_code, 400)

    @override_settings(MAX_AUDIO_UPLOAD_MB=0)
    def test_size_limit(self):
        r = self.upload(make_wav(title="Big"))
        self.assertEqual(r.status_code, 400)
        self.assertIn("limit", r.json()["error"])

    def test_duplicate_rejected(self):
        f = make_wav(title="Dup")
        data = f.read()
        self.assertEqual(self.upload(SimpleUploadedFile("a.wav", data)).status_code, 200)
        r = self.upload(SimpleUploadedFile("b.wav", data))
        self.assertEqual(r.status_code, 400)
        self.assertIn("Already in your library", r.json()["error"])
        self.assertEqual(Track.objects.count(), 1)

    @override_settings(FILE_UPLOAD_MAX_MEMORY_SIZE=0)
    def test_large_upload_uses_temp_file_path(self):
        self.add(title="TempFile")

    def test_anonymous_cannot_upload(self):
        self.client.logout()
        r = self.upload(make_wav(title="Anon"))
        self.assertEqual(r.status_code, 302)

    def test_get_not_allowed_on_api(self):
        self.assertEqual(self.client.get(reverse("music:api_upload")).status_code, 405)

    def test_upload_with_lyrics(self):
        r = self.upload(make_wav(title="Lyr"), SimpleUploadedFile("Lyr.lrc", LRC.encode()))
        t = Track.objects.get(pk=r.json()["track"]["id"])
        self.assertTrue(t.lyrics)
        data = self.client.get(reverse("music:api_lyrics", args=[t.pk])).json()
        self.assertTrue(data["synced"] and data["exists"])
        self.assertEqual(data["lines"][0], {"t": 0.5, "text": "First line"})

    def test_bad_lyrics_rejected_and_nothing_saved(self):
        r = self.upload(make_wav(title="BadLyr"), SimpleUploadedFile("x.exe", b"hi"))
        self.assertEqual(r.status_code, 400)
        self.assertEqual(Track.objects.count(), 0)

    def test_lyrics_endpoint_without_lyrics(self):
        t = self.add(title="NoLyr")
        d = self.client.get(reverse("music:api_lyrics", args=[t.pk])).json()
        self.assertEqual((d["exists"], d["lines"]), (False, []))


class LyricsParserTests(TestCase):
    def test_multi_timestamp_offset_and_meta(self):
        d = parse_lrc(LRC)
        self.assertTrue(d["synced"])
        self.assertEqual([l["text"] for l in d["lines"]], ["First line", "Second line", "Chorus", "Chorus"])
        self.assertEqual([l["t"] for l in d["lines"]], [0.5, 3.0, 4.5, 8.5])

    def test_unsynced(self):
        d = parse_lrc("line one\n\nline two")
        self.assertFalse(d["synced"])
        self.assertEqual([l["text"] for l in d["lines"]], ["line one", "line two"])

    def test_word_tags_stripped_and_sorted(self):
        d = parse_lrc("[00:10.00]<00:10.00>Hello <00:11.00>world\n[00:02.5]Early")
        self.assertEqual(d["lines"][0]["text"], "Early")
        self.assertEqual(d["lines"][1]["text"], "Hello world")

    def test_empty(self):
        self.assertEqual(parse_lrc("")["lines"], [])


class StreamingTests(Base):
    def setUp(self):
        super().setUp()
        self.t = self.add(title="Stream")
        self.size = self.t.file_size
        self.url = reverse("music:stream", args=[self.t.pk])

    def body(self, r):
        return b"".join(r.streaming_content)

    def test_full(self):
        r = self.client.get(self.url)
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r["Content-Type"], "audio/wav")
        self.assertEqual(r["Accept-Ranges"], "bytes")
        self.assertEqual(len(self.body(r)), self.size)

    def test_range(self):
        r = self.client.get(self.url, HTTP_RANGE="bytes=10-109")
        self.assertEqual(r.status_code, 206)
        self.assertEqual(r["Content-Range"], f"bytes 10-109/{self.size}")
        self.assertEqual(len(self.body(r)), 100)
        full = self.body(self.client.get(self.url))
        self.assertEqual(self.body(self.client.get(self.url, HTTP_RANGE="bytes=10-109")), full[10:110])

    def test_open_ended_and_suffix_ranges(self):
        r = self.client.get(self.url, HTTP_RANGE=f"bytes={self.size - 50}-")
        self.assertEqual((r.status_code, len(self.body(r))), (206, 50))
        r = self.client.get(self.url, HTTP_RANGE="bytes=-20")
        self.assertEqual((r.status_code, len(self.body(r))), (206, 20))

    def test_unsatisfiable(self):
        for h in (f"bytes={self.size + 5}-", "bytes=abc", "bytes=-"):
            self.assertEqual(self.client.get(self.url, HTTP_RANGE=h).status_code, 416, h)

    def test_private_to_owner(self):
        self.client.logout()
        self.assertEqual(self.client.get(self.url).status_code, 302)
        self.client.login(username="jun", password="pw-12345-xyz")
        self.assertEqual(self.client.get(self.url).status_code, 404)

    def test_artwork_access(self):
        url = reverse("music:artwork", args=["track", self.t.pk, "thumb"])
        r = self.client.get(url)
        self.assertEqual((r.status_code, r["Content-Type"]), (200, "image/jpeg"))
        r.close()
        self.assertEqual(self.client.get(reverse("music:artwork", args=["track", self.t.pk, "huge"])).status_code, 404)
        self.assertEqual(self.client.get(reverse("music:artwork", args=["x", self.t.pk, "full"])).status_code, 404)
        self.client.login(username="jun", password="pw-12345-xyz")
        self.assertEqual(self.client.get(url).status_code, 404)

    def test_media_not_publicly_served(self):
        self.assertEqual(self.client.get("/media/" + self.t.file.name).status_code, 404)


class LibraryTests(Base):
    def setUp(self):
        super().setUp()
        self.add(title="Alpha", artist="Zed", album="One", cover=False)
        self.add(title="Bravo", artist="Amy", album="Two", cover=False)
        self.add(title="Charlie", artist="Amy", album="Two", cover=False)
        theirs = make_wav(title="Secret", artist="Hidden")
        self.client.logout(); self.client.login(username="jun", password="pw-12345-xyz")
        self.upload(theirs); self.client.logout(); self.client.login(username="aki", password="pw-12345-xyz")

    def titles(self, **params):
        r = self.client.get(reverse("music:library"), params)
        self.assertEqual(r.status_code, 200)
        return [t.title for t in r.context["tracks"]]

    def test_listing_is_per_user(self):
        self.assertEqual(sorted(self.titles()), ["Alpha", "Bravo", "Charlie"])

    def test_search(self):
        self.assertEqual(self.titles(q="brav"), ["Bravo"])
        self.assertEqual(sorted(self.titles(q="amy")), ["Bravo", "Charlie"])
        self.assertEqual(sorted(self.titles(q="two")), ["Bravo", "Charlie"])
        self.assertEqual(self.titles(q="nothing"), [])

    def test_sorting(self):
        self.assertEqual(self.titles(sort="title"), ["Alpha", "Bravo", "Charlie"])
        self.assertEqual(self.titles(sort="artist")[0], "Bravo")
        self.assertEqual(self.titles(sort="recent")[0], "Charlie")

    def test_filters(self):
        amy = Artist.objects.get(owner=self.user, name="Amy")
        self.assertEqual(sorted(self.titles(artist=amy.pk)), ["Bravo", "Charlie"])
        two = Album.objects.get(owner=self.user, title="Two")
        self.assertEqual(sorted(self.titles(album=two.pk)), ["Bravo", "Charlie"])
        self.assertEqual(self.titles(artist="garbage"), self.titles())

    def test_detail_pages(self):
        two = Album.objects.get(owner=self.user, title="Two")
        amy = Artist.objects.get(owner=self.user, name="Amy")
        for name, args in (("album_detail", [two.pk]), ("artist_detail", [amy.pk]), ("albums", []),
                           ("artists", []), ("favourites", []), ("upload", [])):
            self.assertEqual(self.client.get(reverse(f"music:{name}", args=args)).status_code, 200, name)
        theirs = Album.objects.get(owner=self.other)
        self.assertEqual(self.client.get(reverse("music:album_detail", args=[theirs.pk])).status_code, 404)

    def test_page_embeds_track_json(self):
        r = self.client.get(reverse("music:library"))
        self.assertContains(r, 'id="page-tracks"')
        self.assertEqual(len(r.context["tracks_json"]), 3)


class EditDeleteTests(Base):
    def test_edit_moves_track_and_cleans_orphans(self):
        t = self.add(title="Old", artist="OldArtist", album="OldAlbum")
        url = reverse("music:track_edit", args=[t.pk])
        r = self.client.post(url, {"title": "New", "artist": "NewArtist", "album": "NewAlbum", "genre": "Rock",
                                   "lyrics": SimpleUploadedFile("n.lrc", LRC.encode())})
        self.assertEqual(r.status_code, 302)
        t.refresh_from_db()
        self.assertEqual((t.title, t.artist.name, t.album.title, t.genre), ("New", "NewArtist", "NewAlbum", "Rock"))
        self.assertTrue(t.lyrics)
        self.assertFalse(Artist.objects.filter(name="OldArtist").exists())
        self.assertFalse(Album.objects.filter(title="OldAlbum").exists())
        self.client.post(url, {"title": "New", "artist": "NewArtist", "remove_lyrics": "on"})
        t.refresh_from_db()
        self.assertFalse(t.lyrics)
        self.assertIsNone(t.album)

    def test_edit_rejects_bad_lyrics(self):
        t = self.add(title="E")
        r = self.client.post(reverse("music:track_edit", args=[t.pk]), {"title": "E", "artist": "Artist", "lyrics": SimpleUploadedFile("b.exe", b"x")})
        self.assertEqual(r.status_code, 200)
        self.assertContains(r, "Lyrics must be")

    def test_edit_forbidden_for_other_user(self):
        t = self.add(title="Mine")
        self.client.login(username="jun", password="pw-12345-xyz")
        self.assertEqual(self.client.get(reverse("music:track_edit", args=[t.pk])).status_code, 404)
        self.assertEqual(self.client.post(reverse("music:track_delete", args=[t.pk])).status_code, 404)

    def test_permanent_delete_removes_files_and_rows(self):
        t = self.add(title="Bye", artist="Gone", album="Gone Album")
        storage = t.file.storage
        paths = [t.file.name, t.artwork.name, t.thumb.name]
        self.client.post(reverse("music:track_destroy", args=[t.pk]), {"confirm": "1"})
        self.assertFalse(Track.objects.exists())
        for p in paths:
            self.assertFalse(storage.exists(p), p)
        self.assertFalse(Album.objects.exists() or Artist.objects.exists())

    def test_remove_from_library_keeps_every_file_on_disk(self):
        t = self.add(title="Stay", artist="Gone", album="Gone Album")
        storage = t.file.storage
        paths = [t.file.name, t.artwork.name, t.thumb.name]
        self.client.post(reverse("music:track_delete", args=[t.pk]))
        self.assertFalse(Track.objects.exists())                      # gone from the library ...
        for p in paths:
            self.assertTrue(storage.exists(p), p)                     # ... but nothing was deleted from storage

    def test_permanent_delete_needs_explicit_confirmation(self):
        t = self.add(title="Safe")
        for data in ({}, {"confirm": "0"}, {"confirm": "yes"}):
            self.client.post(reverse("music:track_destroy", args=[t.pk]), data)
        self.assertTrue(Track.objects.filter(pk=t.pk).exists() and t.file.storage.exists(t.file.name))
        self.assertEqual(self.client.get(reverse("music:track_destroy", args=[t.pk])).status_code, 405)

    def test_permanent_delete_never_removes_a_file_another_track_uses(self):
        a = self.add(title="A1"); b = self.add(title="B1")
        Track.objects.filter(pk=b.pk).update(file=a.file.name)        # two records pointing at one stored file
        self.client.post(reverse("music:track_destroy", args=[a.pk]), {"confirm": "1"})
        self.assertTrue(a.file.storage.exists(a.file.name))

    def test_delete_requires_post(self):
        t = self.add(title="Keep")
        self.assertEqual(self.client.get(reverse("music:track_delete", args=[t.pk])).status_code, 405)


class HonestMetadataTests(Base):
    def test_untagged_file_is_labelled_not_invented(self):
        t = Track.objects.get(pk=self.upload(make_wav(title="", artist="", album="", cover=False, name="mystery.wav")).json()["track"]["id"])
        self.assertTrue(t.artist.is_unknown and t.album.is_unknown)
        self.assertEqual(t.artist.label, "Artist not tagged")
        self.assertEqual(t.album.label, "Album not tagged")
        p = t.payload()
        self.assertEqual((p["artist"], p["artistMissing"], p["album"]), ("Artist not tagged", True, "Album not tagged"))
        r = self.client.get(reverse("music:library"))
        self.assertContains(r, "Artist not tagged")
        self.assertContains(r, 'class="trow__artist missing"')

    def test_tagged_file_is_not_flagged(self):
        t = self.add(title="Real", artist="Real Artist", album="Real Album")
        self.assertFalse(t.artist.is_unknown or t.album.is_unknown)
        self.assertEqual((t.payload()["artist"], t.payload()["artistMissing"]), ("Real Artist", False))

    def test_retag_fills_missing_but_never_overwrites_edits(self):
        from .importer import retag
        t = self.add(title="Song", artist="Tagged Artist", album="Tagged Album", genre="Jazz")
        # simulate an older import that lost its tags
        unknown = importer_artist(self.user, "Unknown Artist")
        album = importer_album(self.user, unknown, "Unknown Album")
        Track.objects.filter(pk=t.pk).update(artist=unknown, album=album, genre="", year=None, track_number=None, title="My Edited Title")
        t = Track.objects.get(pk=t.pk)
        self.assertTrue(retag(t))
        t.refresh_from_db()
        self.assertEqual((t.artist.name, t.album.title, t.genre, t.year), ("Tagged Artist", "Tagged Album", "Jazz", 2007))
        self.assertEqual(t.title, "My Edited Title")           # user edit kept
        self.assertFalse(Artist.objects.filter(name="Unknown Artist").exists())  # orphan cleaned
        self.assertFalse(retag(Track.objects.get(pk=t.pk)))      # second run: nothing to do

    def test_api_tracks_lists_only_own_tracks(self):
        a = self.add(title="Mine")
        self.client.login(username="jun", password="pw-12345-xyz")
        self.upload(make_wav(title="Theirs", artist="Q"))
        self.client.login(username="aki", password="pw-12345-xyz")
        d = self.client.get(reverse("music:api_tracks")).json()
        self.assertEqual([t["id"] for t in d["tracks"]], [a.pk])
        self.assertTrue(d["tracks"][0]["src"].startswith("/library/stream/"))
        self.client.logout()
        self.assertEqual(self.client.get(reverse("music:api_tracks")).status_code, 302)


def importer_artist(owner, name):
    from .importer import _get_artist
    return _get_artist(owner, name)


def importer_album(owner, artist, title):
    from .importer import get_album
    return get_album(owner, artist, title)


class ImportFolderCommandTests(Base):
    def test_imports_recursively_pairs_lyrics_and_skips_duplicates(self):
        import os
        from io import StringIO
        from django.core.management import call_command
        d = tempfile.mkdtemp(prefix="vb-folder-")
        try:
            os.makedirs(os.path.join(d, "Album"))
            for name, sub in (("A.wav", ""), ("B.wav", "Album")):
                with open(os.path.join(d, sub, name), "wb") as fh:
                    fh.write(make_wav(title=name, artist="Folder Artist", album="Folder Album").read())
            with open(os.path.join(d, "A.lrc"), "w") as fh:
                fh.write(LRC)
            open(os.path.join(d, "notes.txt"), "w").write("ignored")
            open(os.path.join(d, "broken.mp3"), "wb").write(b"not audio" * 30)
            out = StringIO()
            call_command("import_folder", d, "--user", "aki", stdout=out, stderr=StringIO())
            self.assertIn("2 added, 0 already in library, 1 failed", out.getvalue())
            self.assertEqual(Track.objects.filter(owner=self.user).count(), 2)
            self.assertTrue(Track.objects.get(title="A.wav").lyrics)
            self.assertFalse(Track.objects.get(title="B.wav").lyrics)
            out = StringIO()
            call_command("import_folder", d, "--user", "aki", stdout=out, stderr=StringIO())
            self.assertIn("0 added, 2 already in library", out.getvalue())
            self.assertEqual(Track.objects.filter(owner=self.user).count(), 2)
        finally:
            shutil.rmtree(d, ignore_errors=True)

    def test_errors_are_clear(self):
        from django.core.management import CommandError, call_command
        with self.assertRaisesMessage(CommandError, "Folder not found"):
            call_command("import_folder", "/no/such/folder", "--user", "aki")
        with self.assertRaisesMessage(CommandError, "No such user"):
            call_command("import_folder", tempfile.gettempdir(), "--user", "ghost")


class SetupEnvScriptTests(TestCase):
    def test_creates_env_with_fresh_key_and_is_idempotent(self):
        import subprocess, sys, os
        from pathlib import Path
        root = Path(__file__).resolve().parents[2]
        d = tempfile.mkdtemp(prefix="vb-env-")
        try:
            (Path(d) / "scripts").mkdir()
            shutil.copy(root / "scripts" / "setup_env.py", Path(d) / "scripts")
            shutil.copy(root / ".env.example", Path(d) / ".env.example")
            run = lambda: subprocess.run([sys.executable, str(Path(d) / "scripts" / "setup_env.py")], capture_output=True, text=True, check=True).stdout
            self.assertIn("Created .env", run())
            text = (Path(d) / ".env").read_text()
            key = [l for l in text.splitlines() if l.startswith("DJANGO_SECRET_KEY=")][0]
            self.assertNotIn("change-me", key)
            self.assertGreater(len(key), 40)
            run()
            self.assertEqual((Path(d) / ".env").read_text(), text)   # second run changes nothing
        finally:
            shutil.rmtree(d, ignore_errors=True)
