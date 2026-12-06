import shutil
import tempfile

from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from django.urls import reverse

from apps.accounts.models import UserSettings
from apps.music.models import Album, Artist, Track
from apps.music.testutils import make_wav
from apps.playlists.models import PlaybackHistory

User = get_user_model()
TMP = tempfile.mkdtemp(prefix="vb-test-pl2-")


def tearDownModule():
    shutil.rmtree(TMP, ignore_errors=True)


class ScaffoldTests(TestCase):
    def test_welcome_is_public(self):
        r = self.client.get(reverse("player:welcome"))
        self.assertContains(r, "data-welcome")

    def test_healthz(self):
        self.assertEqual(self.client.get(reverse("player:healthz")).json(), {"status": "ok"})

    def test_protected_pages_redirect_to_login(self):
        for name in ("player:home", "player:settings", "music:library", "music:albums", "music:artists",
                     "music:favourites", "music:upload", "playlists:list"):
            r = self.client.get(reverse(name))
            self.assertEqual(r.status_code, 302, name)
            self.assertIn(reverse("accounts:login"), r["Location"], name)

    def test_login_and_register_pages(self):
        self.assertEqual(self.client.get(reverse("accounts:login")).status_code, 200)
        r = self.client.post(reverse("accounts:register"), {"username": "newbie", "password1": "Tr1cky-pass-77", "password2": "Tr1cky-pass-77"})
        self.assertRedirects(r, reverse("player:home"))
        self.assertTrue(User.objects.filter(username="newbie").exists())

    @override_settings(ALLOW_REGISTRATION=False)
    def test_registration_can_be_disabled(self):
        self.assertEqual(self.client.get(reverse("accounts:register")).status_code, 404)

    def test_logout_requires_post_and_works(self):
        User.objects.create_user("x", password="pw-12345-xyz")
        self.client.login(username="x", password="pw-12345-xyz")
        self.assertEqual(self.client.get(reverse("accounts:logout")).status_code, 405)
        self.client.post(reverse("accounts:logout"))
        self.assertEqual(self.client.get(reverse("player:home")).status_code, 302)


@override_settings(MEDIA_ROOT=TMP)
class AppTests(TestCase):
    def setUp(self):
        self.u = User.objects.create_user("aki", password="pw-12345-xyz")
        self.client.login(username="aki", password="pw-12345-xyz")

    def add(self, title, **kw):
        return self.client.post(reverse("music:api_upload"), {"audio": make_wav(title=title, **kw)}).json()["track"]["id"]

    def test_home_empty_and_filled(self):
        self.assertContains(self.client.get(reverse("player:home")), "Your library is empty")
        a, b = self.add("One"), self.add("Two", artist="B", album="Other")
        PlaybackHistory.objects.create(user=self.u, track_id=a)
        PlaybackHistory.objects.create(user=self.u, track_id=a)
        r = self.client.get(reverse("player:home"))
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.context["stats"]["tracks"], 2)
        self.assertEqual([t.pk for t in r.context["recently_played"]], [a])
        self.assertTrue(r.context["featured"])
        ids = {t["id"] for t in r.context["tracks_json"]}
        self.assertEqual(ids, {a, b})

    def test_boot_payload_and_settings_defaults(self):
        r = self.client.get(reverse("player:home"))
        boot = r.context["boot"]
        self.assertEqual(boot["user"]["name"], "aki")
        self.assertEqual(boot["settings"]["theme"], "velvet")
        self.assertIn("{id}", boot["urls"]["favourite"])
        self.assertContains(r, 'id="vb-boot"')

    def test_settings_save_and_apply(self):
        r = self.client.post(reverse("player:settings"), {"theme": "turquoise", "animation_intensity": "low",
                             "reduced_motion": "on", "default_volume": 35, "visualizer_style": "wave"})
        self.assertEqual(r.status_code, 302)
        s = UserSettings.objects.get(user=self.u)
        self.assertEqual((s.theme, s.animation_intensity, s.reduced_motion, s.default_volume, s.visualizer_style),
                         ("turquoise", "low", "on", 35, "wave"))
        page = self.client.get(reverse("player:home"))
        self.assertContains(page, 'data-theme="turquoise"')
        self.assertContains(page, 'data-motion="on"')

    def test_settings_validation(self):
        r = self.client.post(reverse("player:settings"), {"theme": "neon", "animation_intensity": "low",
                             "reduced_motion": "on", "default_volume": 500, "visualizer_style": "wave"})
        self.assertEqual(r.status_code, 200)
        self.assertTrue(r.context["form"].errors)

    def test_cleanup_removes_missing_files(self):
        a, b = self.add("Keep"), self.add("Lost", artist="Q", album="W")
        Track.objects.get(pk=b).file.storage.delete(Track.objects.get(pk=b).file.name)
        self.client.post(reverse("player:cleanup"))
        self.assertEqual(list(Track.objects.values_list("pk", flat=True)), [a])
        self.assertFalse(Artist.objects.filter(name="Q").exists())

    def test_purge_needs_confirmation(self):
        self.add("X")
        self.client.post(reverse("player:purge"), {"confirm": "nope"})
        self.assertEqual(Track.objects.count(), 1)
        self.client.post(reverse("player:purge"), {"confirm": "DELETE"})
        self.assertEqual((Track.objects.count(), Album.objects.count(), Artist.objects.count()), (0, 0, 0))

    def test_settings_page_shows_audio_info(self):
        self.add("Info")
        r = self.client.get(reverse("player:settings"))
        self.assertContains(r, "WAV")
        self.assertEqual(r.context["stats"]["n"], 1)

    def test_all_pages_render_shell_assets(self):
        self.add("Shell")
        for name in ("player:home", "music:library", "music:albums", "music:artists", "playlists:list", "player:settings"):
            r = self.client.get(reverse(name))
            self.assertContains(r, 'id="vb-audio"')
            self.assertContains(r, 'id="page"')


@override_settings(MEDIA_ROOT=TMP)
class HomeAndIntroTests(TestCase):
    def setUp(self):
        self.u = User.objects.create_user("aki", password="pw-12345-xyz")
        self.client.login(username="aki", password="pw-12345-xyz")

    def test_home_headline_is_the_dark_hour_awaits(self):
        r = self.client.get(reverse("player:home"))
        self.assertContains(r, 'aria-label="The dark hour awaits."')
        self.assertContains(r, "Awaits.")
        self.assertNotContains(r, "Welcome")
        self.assertNotContains(r, "back</em>")

    def test_signed_in_users_skip_the_entry_screen(self):
        self.assertRedirects(self.client.get(reverse("player:welcome")), reverse("player:home"))

    def test_intro_plays_once_per_session_on_home_only(self):
        self.assertNotContains(self.client.get(reverse("music:library")), 'data-intro="1"')
        first = self.client.get(reverse("player:home"))
        self.assertContains(first, 'data-intro="1"')
        self.assertContains(first, 'id="intro"')
        self.assertNotContains(self.client.get(reverse("player:home")), 'data-intro="1"')

    def test_intro_can_be_disabled(self):
        self.client.post(reverse("player:settings"), {"theme": "velvet", "animation_intensity": "normal",
                         "reduced_motion": "system", "default_volume": 70, "visualizer_style": "bars"})  # show_intro unchecked
        self.assertFalse(UserSettings.objects.get(user=self.u).show_intro)
        self.assertNotContains(self.client.get(reverse("player:home")), 'data-intro="1"')

    def test_retag_endpoint_runs(self):
        r = self.client.post(reverse("player:retag"))
        self.assertEqual(r.status_code, 302)

    def test_nav_markup_has_toggle_edge_and_all_links(self):
        r = self.client.get(reverse("player:home"))
        for needle in ('id="nav-toggle"', 'id="edge"', 'id="navscrim"', 'aria-controls="nav"',
                       reverse("music:library"), reverse("music:albums"), reverse("music:artists"),
                       reverse("playlists:list"), reverse("music:favourites"), reverse("music:upload"),
                       reverse("player:settings"), reverse("accounts:logout")):
            self.assertContains(r, needle)


@override_settings(MEDIA_ROOT=TMP)
class VideoBackgroundAndHudTests(TestCase):
    def setUp(self):
        self.u = User.objects.create_user("aki", password="pw-12345-xyz")

    def test_background_video_markup_uses_only_local_assets(self):
        self.client.login(username="aki", password="pw-12345-xyz")
        r = self.client.get(reverse("player:home"))
        self.assertContains(r, 'id="bgvideo"')
        for attr in ("muted", "loop", "playsinline", "autoplay", 'preload="none"'):
            self.assertContains(r, attr)
        self.assertContains(r, "/static/video/persona-3-reload-dark-hour-silence-3840x2160.mp4")
        self.assertContains(r, "/static/video/persona3-poster.jpg")
        self.assertNotContains(r, "http://")
        self.assertNotContains(r, "https://")

    def test_video_and_poster_files_exist_and_are_the_supplied_video(self):
        from pathlib import Path
        d = Path(__file__).resolve().parents[2] / "static" / "video"
        video = (d / "persona-3-reload-dark-hour-silence-3840x2160.mp4").read_bytes()
        self.assertEqual(video[4:8], b"ftyp")                  # MP4 container
        self.assertGreater(len(video), 15_000_000)             # the supplied 4K file, not the lite copy
        self.assertEqual((d / "persona3-poster.jpg").read_bytes()[:3], b"\xff\xd8\xff")
        self.assertTrue((d / "persona-3-reload-dark-hour-silence-1080p.mp4").exists())
        self.assertFalse((d / "velvet-room.webm").exists())

    def test_login_page_has_the_background_too(self):
        r = self.client.get(reverse("accounts:login"))
        self.assertContains(r, 'id="bgvideo"')
        self.assertContains(r, "bg.js")

    def test_hud_and_library_count_box(self):
        self.client.login(username="aki", password="pw-12345-xyz")
        r = self.client.get(reverse("player:home"))
        self.assertContains(r, 'class="walletbox"')
        self.assertEqual(r.context["lib_count"], 0)
        self.assertContains(r, 'id="hud-page"')
        self.assertContains(r, "Now Playing")
        self.client.post(reverse("music:api_upload"), {"audio": make_wav(title="One", cover=False)})
        self.assertEqual(self.client.get(reverse("player:home")).context["lib_count"], 1)

    def test_library_count_is_per_user(self):
        other = User.objects.create_user("jun", password="pw-12345-xyz")
        self.client.login(username="jun", password="pw-12345-xyz")
        self.client.post(reverse("music:api_upload"), {"audio": make_wav(title="Theirs", cover=False)})
        self.client.login(username="aki", password="pw-12345-xyz")
        self.assertEqual(self.client.get(reverse("player:home")).context["lib_count"], 0)

    def test_no_pointer_events_none_on_player_controls(self):
        """Regression: an empty queue must never make controls unclickable."""
        from pathlib import Path
        css = (Path(__file__).resolve().parents[2] / "static" / "css" / "main.css").read_text()
        for line in css.splitlines():
            if "pointer-events:none" in line.replace(" ", ""):
                self.assertNotRegex(line, r"data-ctl|\.bar\b|\.playbtn|\.iconbtn", line)
