"""Visual library: REMOVE FROM SONG vs PERMANENT DELETE, replace, assign, shared files, missing files."""
import os

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from django.urls import reverse

from . import visuals
from .models import Track, VisualAsset
from .testutils import fake_mp4, fake_webm
from .tests import Base


@override_settings(VIDEO_PROBE="python")
class VisualLibraryTests(Base):
    def setUp(self):
        super().setUp()
        self.t = self.add(title="Alpha"); self.u = self.add(title="Beta")

    def up(self, track, f=None):
        r = self.client.post(reverse("music:visual_replace", args=[track.pk]), {"video": f or fake_mp4()})
        track.refresh_from_db(); return r

    def asset(self, track):
        return VisualAsset.objects.get(file=track.video.name)

    def test_upload_creates_asset_and_assigns(self):
        r = self.up(self.t).json()
        self.assertTrue(r["ok"]); a = self.asset(self.t)
        self.assertEqual((a.owner, a.kind, a.width, a.height), (self.user, "video", 1080, 1920)); self.assertTrue(self.t.video.storage.exists(a.file.name))

    def test_replace_keeps_old_file_as_unassigned_visual(self):
        self.up(self.t); old = self.asset(self.t)
        self.up(self.t, fake_webm()); new = self.asset(self.t)
        self.assertNotEqual(old.pk, new.pk)
        self.assertTrue(old.file.storage.exists(old.file.name)); self.assertEqual(visuals.users_of(old).count(), 0)
        self.assertContains(self.client.get(reverse("music:visuals")), old.original_name or "Video")

    def test_invalid_replacement_changes_nothing(self):
        self.up(self.t); before = self.t.video.name
        for f in (fake_mp4(1920, 1080), SimpleUploadedFile("x.mp4", b"nope", content_type="video/mp4")):
            r = self.up(self.t, f); self.assertEqual(r.status_code, 400); self.assertFalse(r.json()["ok"])
        self.assertEqual(self.t.video.name, before); self.assertEqual(VisualAsset.objects.count(), 1)

    def test_remove_from_song_keeps_the_file(self):
        self.up(self.t); a = self.asset(self.t); name = a.file.name
        r = self.client.post(reverse("music:visual_remove", args=[self.t.pk])); self.t.refresh_from_db()
        self.assertTrue(r.json()["ok"]); self.assertFalse(self.t.video); self.assertIsNone(self.t.payload()["video"])
        self.assertTrue(a.file.storage.exists(name)); self.assertTrue(VisualAsset.objects.filter(pk=a.pk).exists())
        self.assertEqual(self.client.post(reverse("music:visual_remove", args=[self.t.pk])).status_code, 404)    # nothing left to remove

    def test_permanent_delete_needs_confirmation(self):
        self.up(self.t); a = self.asset(self.t); self.client.post(reverse("music:visual_remove", args=[self.t.pk]))
        for data in ({}, {"confirm": "0"}):
            self.assertEqual(self.client.post(reverse("music:visual_delete", args=[a.pk]), data).status_code, 400)
        self.assertTrue(a.file.storage.exists(a.file.name))
        self.assertTrue(self.client.post(reverse("music:visual_delete", args=[a.pk]), {"confirm": "1"}).json()["ok"])
        self.assertFalse(a.file.storage.exists(a.file.name)); self.assertFalse(VisualAsset.objects.filter(pk=a.pk).exists())

    def test_shared_visual_is_never_deleted_silently(self):
        self.up(self.t); a = self.asset(self.t)
        self.client.post(reverse("music:visual_assign", args=[a.pk]), {"track_id": self.u.pk}); self.u.refresh_from_db()
        self.assertEqual(self.u.video.name, a.file.name)
        r = self.client.post(reverse("music:visual_delete", args=[a.pk]), {"confirm": "1"})
        self.assertEqual(r.status_code, 409); self.assertEqual(sorted(r.json()["songs"]), ["Alpha", "Beta"])
        self.assertTrue(a.file.storage.exists(a.file.name)); self.t.refresh_from_db(); self.assertTrue(self.t.video)       # nothing broke
        r = self.client.post(reverse("music:visual_remove", args=[self.t.pk]))                                             # removing from ONE song keeps the other
        self.u.refresh_from_db(); self.assertTrue(self.u.video and a.file.storage.exists(a.file.name))
        r = self.client.post(reverse("music:visual_delete", args=[a.pk]), {"confirm": "1", "detach": "1"})
        self.assertTrue(r.json()["ok"]); self.u.refresh_from_db()
        self.assertFalse(self.u.video); self.assertFalse(a.file.storage.exists(a.file.name))

    def test_deleting_from_the_songs_own_row_only_needs_the_one_confirmation(self):
        self.up(self.t); a = self.asset(self.t)
        r = self.client.post(reverse("music:visual_delete", args=[a.pk]), {"confirm": "1", "track_id": self.t.pk}); self.t.refresh_from_db()
        self.assertTrue(r.json()["ok"]); self.assertFalse(self.t.video); self.assertFalse(VisualAsset.objects.filter(pk=a.pk).exists())
        self.up(self.t); a = self.asset(self.t)
        self.client.post(reverse("music:visual_assign", args=[a.pk]), {"track_id": self.u.pk})                      # now shared with Beta
        self.assertEqual(self.client.post(reverse("music:visual_delete", args=[a.pk]), {"confirm": "1", "track_id": self.t.pk}).status_code, 409)

    def test_other_songs_are_unaffected_by_changes_to_one(self):
        self.up(self.t); self.up(self.u, fake_webm()); ub = self.u.video.name
        self.client.post(reverse("music:visual_remove", args=[self.t.pk])); self.u.refresh_from_db()
        self.assertEqual(self.u.video.name, ub)

    def test_missing_file_is_handled_everywhere(self):
        self.up(self.t); a = self.asset(self.t); os.remove(a.file.path)
        self.assertEqual(self.client.get(reverse("music:visuals")).status_code, 200)
        self.assertEqual(self.client.get(reverse("music:visual_file", args=[a.pk])).status_code, 404)
        self.assertEqual(self.client.get(self.t.payload()["video"]).status_code, 404)
        self.assertTrue(self.client.post(reverse("music:visual_remove", args=[self.t.pk])).json()["ok"])
        self.assertEqual(self.client.post(reverse("music:visual_assign", args=[a.pk]), {"track_id": self.u.pk}).status_code, 410)
        self.assertTrue(self.client.post(reverse("music:visual_delete", args=[a.pk]), {"confirm": "1"}).json()["ok"])      # deleting a vanished file still cleans the record

    def test_assign_unassigned_visual_to_another_song(self):
        self.up(self.t); a = self.asset(self.t); self.client.post(reverse("music:visual_remove", args=[self.t.pk]))
        self.assertTrue(self.client.post(reverse("music:visual_assign", args=[a.pk]), {"track_id": self.u.pk}).json()["ok"])
        self.u.refresh_from_db(); self.assertEqual(self.u.video.name, a.file.name); self.assertEqual(self.u.video_width, 1080)

    def test_videos_attached_before_the_library_existed_appear_in_it(self):
        self.up(self.t); name = self.t.video.name
        VisualAsset.objects.all().delete()                                  # as after upgrading from the previous release (no asset rows yet)
        self.assertContains(self.client.get(reverse("music:visuals")), "Alpha")
        self.assertEqual(VisualAsset.objects.filter(file=name).count(), 1)  # created on demand, no duplicate on the next visit
        self.client.get(reverse("music:visuals")); self.assertEqual(VisualAsset.objects.filter(file=name).count(), 1)

    def test_private_to_owner(self):
        self.up(self.t); a = self.asset(self.t)
        self.client.logout(); self.client.login(username="jun", password="pw-12345-xyz")
        self.assertEqual(self.client.get(reverse("music:visual_file", args=[a.pk])).status_code, 404)
        for name, args, data in (("music:visual_remove", [self.t.pk], {}), ("music:visual_delete", [a.pk], {"confirm": "1"}), ("music:visual_assign", [a.pk], {"track_id": 1}), ("music:visual_replace", [self.t.pk], {})):
            self.assertEqual(self.client.post(reverse(name, args=args), data).status_code, 404, name)
        self.assertNotContains(self.client.get(reverse("music:visuals")), "Alpha")
        self.client.logout(); self.assertEqual(self.client.get(reverse("music:visuals")).status_code, 302)

    def test_asset_streaming_supports_ranges(self):
        self.up(self.t); a = self.asset(self.t)
        r = self.client.get(reverse("music:visual_file", args=[a.pk]), HTTP_RANGE="bytes=0-9")
        self.assertEqual((r.status_code, r["Content-Type"]), (206, "video/mp4"))

    def test_edit_page_shows_two_distinct_destructive_actions(self):
        r = self.client.get(reverse("music:track_edit", args=[self.t.pk]))
        self.assertContains(r, reverse("music:track_delete", args=[self.t.pk])); self.assertContains(r, reverse("music:track_destroy", args=[self.t.pk]))
        self.assertContains(r, "Remove from library"); self.assertContains(r, "Permanently delete music file")

    def test_remove_from_library_keeps_visual_and_playlist_entries_go(self):
        self.up(self.t); name = self.t.video.name
        self.client.post(reverse("music:track_delete", args=[self.t.pk]))
        self.assertFalse(Track.objects.filter(pk=self.t.pk).exists()); self.assertTrue(self.u.file.storage.exists(name))
        self.assertTrue(VisualAsset.objects.filter(file=name).exists())
