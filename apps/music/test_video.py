"""VELVET VISUALS backend tests: validation, storage lifecycle, private streaming with Range, payload."""
import os
import unittest
from unittest import mock

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from django.urls import reverse

from . import videoinfo
from . import visuals
from .models import Track, VisualAsset
from .testutils import LRC, fake_mp4, fake_webm, ffmpeg_ok, make_wav, real_video
from .tests import Base


def edit_url(t):
    return reverse("music:track_edit", args=[t.pk])


def post_edit(client, t, **extra):
    data = {"title": t.title, "artist": t.artist.name, "album": t.album.title if t.album_id else ""}
    data.update(extra)
    return client.post(edit_url(t), data)


@override_settings(VIDEO_PROBE="python")
class ValidationTests(Base):
    def test_mp4_and_webm_metadata_read_without_ffprobe(self):
        i = videoinfo.inspect(fake_mp4(1080, 1920, 15))
        self.assertEqual((i.container, i.width, i.height, round(i.duration)), ("mp4", 1080, 1920, 15))
        i = videoinfo.inspect(fake_webm(720, 1280, 10))
        self.assertEqual((i.container, i.width, i.height, round(i.duration)), ("webm", 720, 1280, 10))

    def test_rotation_metadata_is_applied(self):
        i = videoinfo.inspect(fake_mp4(1920, 1080, 5, rotate=90))      # phone video stored landscape, displayed portrait
        self.assertEqual((i.width, i.height), (1080, 1920))

    def test_odd_portrait_ratios_are_accepted(self):
        self.assertEqual(videoinfo.inspect(fake_mp4(720, 960)).height, 960)     # 3:4, not 9:16

    def test_landscape_and_square_rejected_with_a_useful_message(self):
        for w, h in ((1920, 1080), (1000, 1000)):
            with self.assertRaisesRegex(videoinfo.VideoError, "portrait"):
                videoinfo.inspect(fake_mp4(w, h))

    def test_wrong_extension_and_fake_contents_rejected(self):
        with self.assertRaisesRegex(videoinfo.VideoError, "MP4 or WebM"):
            videoinfo.inspect(SimpleUploadedFile("a.avi", b"x" * 100))
        with self.assertRaisesRegex(videoinfo.VideoError, "not MP4"):            # text renamed to .mp4
            videoinfo.inspect(SimpleUploadedFile("a.mp4", b"hello world, not a video at all", content_type="video/mp4"))
        with self.assertRaisesRegex(videoinfo.VideoError, "not WebM"):
            videoinfo.inspect(SimpleUploadedFile("a.webm", fake_mp4().read()))   # mp4 bytes named .webm

    def test_truncated_and_empty_files(self):
        data = fake_mp4().read()
        with self.assertRaises(videoinfo.VideoError):
            videoinfo.inspect(SimpleUploadedFile("t.mp4", data[:40]))
        with self.assertRaises(videoinfo.VideoError):
            videoinfo.inspect(SimpleUploadedFile("e.mp4", b""))
        with self.assertRaises(videoinfo.VideoError):                              # interrupted upload: no moov yet
            videoinfo.inspect(SimpleUploadedFile("t.mp4", data[:24] + data[-0:0] + b"\0" * 8 + b"mdat" + b"\0" * 40))

    @override_settings(MAX_VIDEO_UPLOAD_MB=1)
    def test_size_limit_is_configurable_in_one_place(self):
        with self.assertRaisesRegex(videoinfo.VideoError, "limit is 1 MB"):
            videoinfo.inspect(fake_mp4(extra=b"\0" * (1024 * 1024 + 10)))

    @override_settings(MAX_VIDEO_DURATION_SECONDS=10)
    def test_duration_limit(self):
        with self.assertRaisesRegex(videoinfo.VideoError, "limit"):
            videoinfo.inspect(fake_mp4(seconds=60))


@unittest.skipUnless(ffmpeg_ok() and videoinfo.ffprobe_path(), "needs ffmpeg + ffprobe")
class RealProbeTests(Base):
    def test_real_mp4_and_webm_via_ffprobe(self):
        i = videoinfo.inspect(real_video(360, 640, 2, "mp4"))
        self.assertEqual((i.container, i.width, i.height, i.codec), ("mp4", 360, 640, "h264"))
        self.assertAlmostEqual(i.duration, 2, delta=0.3)
        w = videoinfo.inspect(real_video(360, 640, 2, "webm"))
        self.assertEqual((w.container, w.width, w.height), ("webm", 360, 640))

    def test_ffprobe_and_builtin_reader_agree(self):
        v = real_video(270, 480, 2, "mp4")
        with override_settings(VIDEO_PROBE="python"):
            a = videoinfo.inspect(v)
        with override_settings(VIDEO_PROBE="ffprobe"):
            b = videoinfo.inspect(v)
        self.assertEqual((a.width, a.height), (b.width, b.height))
        self.assertAlmostEqual(a.duration, b.duration, delta=0.3)

    def test_corrupt_real_file_rejected(self):
        v = real_video(270, 480, 2, "mp4").read()
        bad = SimpleUploadedFile("c.mp4", v[:40] + b"\xff" * 3000)
        with self.assertRaises(videoinfo.VideoError):
            videoinfo.inspect(bad)


@override_settings(VIDEO_PROBE="python")
class LifecycleTests(Base):
    def attach(self, t, f):
        r = post_edit(self.client, t, video=f)
        t.refresh_from_db()
        return r

    def test_track_without_video_has_null_payload_and_404_stream(self):
        t = self.add(title="NoVid")
        p = t.payload()
        self.assertIsNone(p["video"]); self.assertIsNone(p["videoMeta"])
        self.assertEqual(self.client.get(reverse("music:video", args=[t.pk])).status_code, 404)
        for k in ("id", "title", "artist", "src", "art", "thumb", "color", "fav", "lyrics", "format", "bitrate"):
            self.assertIn(k, p)                                              # nothing existing was removed

    def test_attach_valid_mp4_and_webm(self):
        t = self.add(title="A")
        self.assertEqual(self.attach(t, fake_mp4()).status_code, 302)
        self.assertTrue(t.video and t.video.name.startswith(f"videos/{self.user.pk}/") and t.video.name.endswith(".mp4"))
        self.assertEqual((t.video_width, t.video_height, round(t.video_duration)), (1080, 1920, 15))
        self.assertTrue(t.video.storage.exists(t.video.name))
        p = t.payload()
        self.assertTrue(p["video"].startswith(reverse("music:video", args=[t.pk])))
        self.assertNotIn("/media/", p["video"])
        self.assertEqual(p["videoMeta"], {"duration": 15.0, "w": 1080, "h": 1920})
        old = t.video.name
        self.assertEqual(self.attach(t, fake_webm()).status_code, 302)
        self.assertTrue(t.video.name.endswith(".webm"))
        self.assertTrue(t.video.storage.exists(old))                         # the replaced file is KEPT (as an unassigned visual) ...
        self.assertEqual(visuals.users_of(VisualAsset.objects.get(file=old)).count(), 0)   # ... not used by any song

    def test_invalid_upload_is_rejected_and_nothing_stored(self):
        t = self.add(title="B")
        r = self.attach(t, fake_mp4(1920, 1080))
        self.assertEqual(r.status_code, 200)
        self.assertContains(r, "portrait")
        self.assertFalse(t.video)
        r = self.attach(t, SimpleUploadedFile("x.mp4", b"not a video", content_type="video/mp4"))
        self.assertContains(r, "not MP4")

    def test_failed_replacement_keeps_old_video(self):
        t = self.add(title="C")
        self.attach(t, fake_mp4(name="one.mp4"))
        old = t.video.name
        r = self.attach(t, fake_mp4(1920, 1080, name="bad.mp4"))             # validation failure
        self.assertEqual(r.status_code, 200); self.assertEqual(t.video.name, old); self.assertTrue(t.video.storage.exists(old))
        folder = os.path.dirname(t.video.path)
        before = set(os.listdir(folder))
        with mock.patch.object(Track, "save", side_effect=RuntimeError("db down")):   # storage written, DB fails
            r = post_edit(self.client, t, video=fake_mp4(name="two.mp4"))
        self.assertEqual(r.status_code, 200)
        t.refresh_from_db()
        self.assertEqual(t.video.name, old)
        self.assertTrue(t.video.storage.exists(old))
        self.assertEqual(set(os.listdir(folder)), before)                    # the new file written before the DB failure was cleaned up

    def test_remove_video_keeps_audio_artwork_lyrics(self):
        t = self.add(title="D")
        self.client.post(edit_url(t), {"title": "D", "artist": "Artist", "album": "Album", "video": fake_mp4(),
                                       "lyrics": SimpleUploadedFile("l.lrc", LRC.encode())})
        t.refresh_from_db()
        audio, art, lyr, vid = t.file.name, t.artwork.name, t.lyrics.name, t.video.name
        self.assertTrue(vid and lyr)
        post_edit(self.client, t, remove_video="on")
        t.refresh_from_db()
        self.assertFalse(t.video); self.assertEqual((t.video_width, t.video_height, t.video_size), (0, 0, 0))
        self.assertTrue(t.file.storage.exists(vid))                          # REMOVE FROM SONG never deletes the file
        self.assertTrue(VisualAsset.objects.filter(file=vid).exists())
        self.assertEqual((t.file.name, t.artwork.name, t.lyrics.name), (audio, art, lyr))
        for n in (audio, art, lyr):
            self.assertTrue(t.file.storage.exists(n))
        self.assertIsNone(t.payload()["video"])

    def test_video_does_not_touch_other_data_and_all_combinations_work(self):
        t = self.add(title="Combo", artist="Z")
        before = (t.title, t.artist_id, t.file.name, t.artwork.name, t.sha256, t.lyrics.name)
        self.attach(t, fake_mp4())
        t.refresh_from_db()
        self.assertEqual((t.title, t.artist_id, t.file.name, t.artwork.name, t.sha256, t.lyrics.name), before)
        self.assertTrue(t.artwork and t.video and not t.lyrics)              # artwork + video
        self.client.post(edit_url(t), {"title": "Combo", "artist": "Z", "album": "Album", "lyrics": SimpleUploadedFile("l.lrc", LRC.encode())})
        t.refresh_from_db()
        self.assertTrue(t.artwork and t.video and t.lyrics)                  # artwork + lyrics + video (video kept: no new file posted)

    def test_deleting_track_removes_every_file(self):
        t = self.add(title="E")
        self.client.post(edit_url(t), {"title": "E", "artist": "Artist", "album": "Album", "video": fake_mp4(),
                                       "lyrics": SimpleUploadedFile("l.lrc", LRC.encode())})
        t.refresh_from_db()
        names = [t.file.name, t.artwork.name, t.thumb.name, t.lyrics.name]
        vid = t.video.name
        storage = t.file.storage
        self.assertTrue(all(storage.exists(n) for n in names + [vid]))
        self.client.post(reverse("music:track_destroy", args=[t.pk]), {"confirm": "1"})
        self.assertFalse(any(storage.exists(n) for n in names))               # the song's own files are gone
        self.assertTrue(storage.exists(vid))                                  # the personal video is kept unless asked for
        self.assertTrue(VisualAsset.objects.filter(file=vid).exists())

    def test_permanent_delete_can_also_delete_the_video_when_asked(self):
        t = self.add(title="E2"); self.attach(t, fake_mp4()); vid = t.video.name; storage = t.video.storage
        self.client.post(reverse("music:track_destroy", args=[t.pk]), {"confirm": "1", "delete_visual": "1"})
        self.assertFalse(storage.exists(vid)); self.assertFalse(VisualAsset.objects.filter(file=vid).exists())

    def test_storage_delete_error_does_not_break_track_delete(self):
        t = self.add(title="F"); self.attach(t, fake_mp4())
        with mock.patch("django.core.files.storage.FileSystemStorage.delete", side_effect=OSError("locked")):
            self.assertEqual(self.client.post(reverse("music:track_destroy", args=[t.pk]), {"confirm": "1"}).status_code, 302)
        self.assertFalse(Track.objects.filter(pk=t.pk).exists())


@override_settings(VIDEO_PROBE="python")
class StreamTests(Base):
    def setUp(self):
        super().setUp()
        self.t = self.add(title="S")
        post_edit(self.client, self.t, video=fake_mp4(extra=b"\x07" * 5000))
        self.t.refresh_from_db()
        self.url = reverse("music:video", args=[self.t.pk])
        self.size = self.t.video.size

    def test_full_response_headers(self):
        r = self.client.get(self.url)
        body = b"".join(r.streaming_content)
        self.assertEqual((r.status_code, r["Content-Type"], r["Accept-Ranges"]), (200, "video/mp4", "bytes"))
        self.assertEqual((int(r["Content-Length"]), len(body)), (self.size, self.size))
        self.assertIn("private", r["Cache-Control"])
        self.assertNotIn("media", self.url.lower())

    def test_partial_content_206_and_suffix_range(self):
        r = self.client.get(self.url, HTTP_RANGE="bytes=10-99")
        b = b"".join(r.streaming_content)
        self.assertEqual((r.status_code, r["Content-Range"], len(b)), (206, f"bytes 10-99/{self.size}", 90))
        r = self.client.get(self.url, HTTP_RANGE="bytes=-20")
        self.assertEqual((r.status_code, len(b"".join(r.streaming_content))), (206, 20))
        r = self.client.get(self.url, HTTP_RANGE=f"bytes={self.size - 5}-")
        self.assertEqual((r.status_code, len(b"".join(r.streaming_content))), (206, 5))

    def test_invalid_range_416(self):
        for h in (f"bytes={self.size + 10}-", "bytes=50-10", "bytes=abc", "bytes=-"):
            r = self.client.get(self.url, HTTP_RANGE=h)
            self.assertEqual(r.status_code, 416, h)
            self.assertEqual(r["Content-Range"], f"bytes */{self.size}")

    def test_webm_content_type(self):
        post_edit(self.client, self.t, video=fake_webm())
        self.assertEqual(self.client.get(self.url)["Content-Type"], "video/webm")

    def test_anonymous_and_other_user_are_rejected(self):
        self.client.logout()
        r = self.client.get(self.url)
        self.assertEqual(r.status_code, 302); self.assertIn("login", r["Location"])
        self.client.login(username="jun", password="pw-12345-xyz")
        self.assertEqual(self.client.get(self.url).status_code, 404)
        self.assertEqual(self.client.get(self.url, HTTP_RANGE="bytes=0-5").status_code, 404)

    def test_other_user_cannot_edit_or_see_video_in_payload(self):
        self.client.logout(); self.client.login(username="jun", password="pw-12345-xyz")
        self.assertEqual(self.client.get(edit_url(self.t)).status_code, 404)
        self.assertEqual(self.client.post(edit_url(self.t), {"title": "x", "artist": "y", "remove_video": "on"}).status_code, 404)
        self.t.refresh_from_db(); self.assertTrue(self.t.video)

    def test_existing_audio_streaming_unaffected(self):
        r = self.client.get(reverse("music:stream", args=[self.t.pk]), HTTP_RANGE="bytes=0-99")
        self.assertEqual((r.status_code, r["Content-Type"], len(b"".join(r.streaming_content))), (206, "audio/wav", 100))
        self.assertEqual(self.client.get(self.t.payload()["src"]).status_code, 200)

    def test_edit_page_shows_attached_video_and_status(self):
        r = self.client.get(edit_url(self.t))
        self.assertContains(r, "Personal music video")
        self.assertContains(r, "data-vv-current")
        self.assertContains(r, "1080×1920")
        self.assertContains(r, 'name="remove_video"')


@unittest.skipUnless(ffmpeg_ok(), "needs ffmpeg")
class RealUploadTests(Base):
    def test_real_mp4_and_webm_uploads_and_library_payload(self):
        t = self.add(title="Real")
        for fmt in ("mp4", "webm"):
            self.assertEqual(post_edit(self.client, t, video=real_video(360, 640, 2, fmt)).status_code, 302)
            t.refresh_from_db()
            self.assertEqual((t.video_width, t.video_height), (360, 640))
            r = self.client.get(t.payload()["video"], HTTP_RANGE="bytes=0-31")
            self.assertEqual((r.status_code, r["Content-Type"]), (206, f"video/{fmt}"))
