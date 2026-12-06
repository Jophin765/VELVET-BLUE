"""LRCLIB integration tests. The network is ALWAYS mocked: these tests never contact lrclib.net."""
from unittest import mock

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from django.urls import reverse

from mutagen.id3 import ID3, SYLT, USLT, Encoding

from . import embedded, lrclib
from .models import LyricsCache
from .tests import TMP, Base
from .testutils import LRC

SYNCED = "[00:01.00]Hello there\n[00:04.00]Second line\n"
REC = {"id": 77, "trackName": "Sun Showers", "artistName": "JISOO", "albumName": "Sun Showers", "duration": 171.0,
       "syncedLyrics": SYNCED, "plainLyrics": "Hello there\nSecond line"}
M = {"title": "Sun Showers (From \"The Angry Birds Movie 3\")", "artist": "JISOO", "album": "", "duration": 171.0}


class ValidationTests(Base):
    def test_title_suffix_and_case_ignored(self):
        self.assertTrue(lrclib.validate(M, REC))

    def test_wrong_artist_rejected(self):
        self.assertFalse(lrclib.validate(M, dict(REC, artistName="Someone Else")))

    def test_wrong_title_rejected(self):
        self.assertFalse(lrclib.validate(M, dict(REC, trackName="Completely Different")))

    def test_duration_mismatch_rejected(self):
        self.assertFalse(lrclib.validate(M, dict(REC, duration=240.0)))

    def test_unknown_artist_without_duration_rejected(self):
        self.assertFalse(lrclib.validate(dict(M, artist="", duration=0), REC))


@override_settings(LRCLIB_ENABLED=True)
class LookupAndCacheTests(Base):
    def track(self, **kw):
        kw.setdefault("title", "Sun Showers"); kw.setdefault("artist", "JISOO"); kw.setdefault("album", "Sun Showers")
        t = self.add(**kw); t.duration = 171.0; t.save(update_fields=["duration"]); return t

    def url(self, t):
        return reverse("music:api_lyrics", args=[t.pk])

    def test_fetch_validate_store_then_never_ask_again(self):
        t = self.track()
        with mock.patch.object(lrclib, "_get_json", return_value=REC) as g:
            d = self.client.get(self.url(t)).json()
            self.assertEqual((d["state"], d["synced"], d["source"]), ("ok", True, "lrclib"))
            self.assertEqual([l["text"] for l in d["lines"]], ["Hello there", "Second line"])
            self.assertEqual(g.call_count, 1)
        row = LyricsCache.objects.get(track=t)
        self.assertEqual((row.status, row.lrclib_id, row.matched_artist, row.synced), ("found", 77, "JISOO", True))
        with mock.patch.object(lrclib, "_get_json", side_effect=AssertionError("must come from the database")):
            self.assertEqual(self.client.get(self.url(t)).json()["state"], "ok")     # survives "restart": DB only

    def test_unrelated_result_is_never_shown(self):
        t = self.track()
        wrong = dict(REC, trackName="Other Song", artistName="Other Artist")
        with mock.patch.object(lrclib, "_get_json", side_effect=[None, [wrong], [wrong]]):
            d = self.client.get(self.url(t)).json()
        self.assertEqual((d["state"], d["exists"]), ("none", False))
        self.assertEqual(LyricsCache.objects.get(track=t).status, "not_found")

    def test_search_fallback_picks_validated_candidate(self):
        t = self.track()
        junk = dict(REC, id=1, trackName="Nope", artistName="Nobody")
        with mock.patch.object(lrclib, "_get_json", side_effect=[None, [junk, REC]]):
            self.assertEqual(self.client.get(self.url(t)).json()["state"], "ok")

    def test_not_found_is_remembered_for_a_week(self):
        t = self.track()
        with mock.patch.object(lrclib, "_get_json", return_value=None):
            self.assertEqual(self.client.get(self.url(t)).json()["state"], "none")
        with mock.patch.object(lrclib, "_get_json", side_effect=AssertionError("no repeat request")):
            self.assertEqual(self.client.get(self.url(t)).json()["state"], "none")

    def test_offline_gives_error_state_and_is_not_cached(self):
        t = self.track()
        with mock.patch.object(lrclib, "_get_json", side_effect=lrclib.LrclibUnavailable("timeout")):
            d = self.client.get(self.url(t)).json()
        self.assertEqual((d["state"], d["exists"]), ("error", False))
        self.assertFalse(LyricsCache.objects.filter(track=t).exists())

    @override_settings(LRCLIB_ENABLED=False)
    def test_disabled_makes_no_requests(self):
        t = self.track()
        with mock.patch.object(lrclib, "_get_json", side_effect=AssertionError("offline mode")):
            self.assertEqual(self.client.get(self.url(t)).json()["state"], "none")

    def test_other_users_track_is_404(self):
        t = self.track()
        self.client.logout(); self.client.login(username="jun", password="pw-12345-xyz")
        self.assertEqual(self.client.get(self.url(t)).status_code, 404)


PLAIN_REC = dict(REC, syncedLyrics=None)


@override_settings(LRCLIB_ENABLED=True)
class PriorityTests(Base):
    """Conflicting sources must resolve in the exact documented order: cache > LRCLIB synced > embedded > .lrc > plain."""

    def setUp(self):
        super().setUp()
        self.t = self.add(title="Sun Showers", artist="JISOO", album="Sun Showers")
        self.t.duration = 171.0; self.t.save(update_fields=["duration"])
        self.url = reverse("music:api_lyrics", args=[self.t.pk])

    def tag(self, synced=None, plain=None):
        tags = ID3()
        if synced:
            tags.add(SYLT(encoding=Encoding.UTF8, lang="eng", format=2, type=1, desc="", text=synced))
        if plain:
            tags.add(USLT(encoding=Encoding.UTF8, lang="eng", desc="", text=plain))
        tags.save(self.t.file.path)

    def attach(self, text="[00:01.00]From the file\n"):
        self.client.post(reverse("music:track_edit", args=[self.t.pk]), {"title": "Sun Showers", "artist": "JISOO",
                         "lyrics": SimpleUploadedFile("m.lrc", text.encode())})

    def get(self, rec=None, boom=None):
        eff = {"return_value": rec} if boom is None else {"side_effect": boom}
        with mock.patch.object(lrclib, "_get_json", **eff):
            return self.client.get(self.url).json()

    def test_tier2_lrclib_beats_embedded_and_file(self):
        self.tag(synced=[("Embedded line", 1000)]); self.attach()
        d = self.get(REC)
        self.assertEqual((d["source"], d["tier"]), ("lrclib", 2))

    def test_tier1_cache_beats_everything_and_is_not_refetched(self):
        self.get(REC); self.tag(synced=[("Embedded line", 1000)]); self.attach()
        d = self.get(boom=AssertionError("cache must be used"))
        self.assertEqual((d["source"], d["tier"]), ("cache", 1))

    def test_tier3_embedded_synced_beats_file(self):
        self.tag(synced=[("Embedded line", 1500)]); self.attach()
        d = self.get(None)
        self.assertEqual((d["source"], d["tier"], d["lines"][0]), ("embedded", 3, {"t": 1.5, "text": "Embedded line"}))

    def test_tier4_manual_file_when_nothing_better(self):
        self.attach()
        d = self.get(None)
        self.assertEqual((d["source"], d["tier"], d["synced"]), ("file", 4, True))

    def test_manual_file_is_used_when_lrclib_is_offline_and_replaceable(self):
        self.attach("[00:01.00]First version\n")
        d = self.get(boom=lrclib.LrclibUnavailable("down"))
        self.assertEqual((d["source"], d["lines"][0]["text"]), ("file", "First version"))
        self.attach("[00:02.00]Second version\n")
        self.assertEqual(self.get(boom=lrclib.LrclibUnavailable("down"))["lines"][0]["text"], "Second version")

    def test_tier5_plain_text_order_lrclib_then_embedded_then_file(self):
        self.tag(plain="Embedded plain"); self.attach("just words, no stamps\n")
        d = self.get(PLAIN_REC)
        self.assertEqual((d["source"], d["tier"], d["kind"]), ("lrclib", 5, "plain"))
        # the plain LRCLIB result is now stored, and still ranks as plain: a synced file outranks it
        self.attach("[00:03.00]Synced file\n")
        d = self.get(boom=AssertionError("stored"))
        self.assertEqual((d["source"], d["tier"]), ("file", 4))

    def test_plain_embedded_then_plain_file(self):
        self.tag(plain="Embedded plain\nSecond"); self.attach("file plain\n")
        d = self.get(None)
        self.assertEqual((d["source"], d["kind"]), ("embedded", "plain"))

    def test_nothing_anywhere_is_none_and_offline_is_error(self):
        self.assertEqual(self.get(None)["state"], "none")
        t2 = self.add(title="Other Song", artist="Someone")
        with mock.patch.object(lrclib, "_get_json", side_effect=lrclib.LrclibUnavailable("x")):
            self.assertEqual(self.client.get(reverse("music:api_lyrics", args=[t2.pk])).json()["state"], "error")


class EmbeddedTests(Base):
    def test_id3_uslt_plain_and_sylt_synced(self):
        t = self.add(title="E")
        tags = ID3(); tags.add(USLT(encoding=3, lang="eng", desc="", text="line one\nline two")); tags.save(t.file.path)
        self.assertEqual(embedded.extract(t.file.path), {"text": "line one\nline two", "synced": False})
        tags.add(SYLT(encoding=3, lang="eng", format=2, type=1, desc="", text=[("hi", 65000), ("there", 70500)])); tags.save(t.file.path)
        got = embedded.extract(t.file.path)
        self.assertTrue(got["synced"]); self.assertIn("[01:05.00]hi", got["text"]); self.assertIn("[01:10.50]there", got["text"])

    def test_vorbis_comments_with_lrc_text(self):
        got = embedded.from_vorbis_tags({"LYRICS": ["[00:02.00]hello"], "TITLE": ["x"]})
        self.assertEqual(got["synced"], True)
        self.assertEqual(embedded.from_vorbis_tags({"UNSYNCEDLYRICS": ["a\nb"]})["synced"], False)
        self.assertIsNone(embedded.from_vorbis_tags({"TITLE": ["x"]}))

    def test_missing_or_untagged_file_is_none_and_file_is_not_modified(self):
        t = self.add(title="N")
        before = open(t.file.path, "rb").read()
        self.assertIsNone(embedded.extract(t.file.path))
        self.assertIsNone(embedded.extract("/nonexistent/file.flac"))
        self.assertEqual(open(t.file.path, "rb").read(), before)
