import json
import shutil
import tempfile

from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from django.urls import reverse

from apps.music.testutils import make_wav
from apps.music.models import Track

from .models import Favourite, PlaybackHistory, Playlist, PlaylistTrack

User = get_user_model()
TMP = tempfile.mkdtemp(prefix="vb-test-pl-")


def tearDownModule():
    shutil.rmtree(TMP, ignore_errors=True)


def post_json(client, url, data):
    return client.post(url, json.dumps(data), content_type="application/json")


@override_settings(MEDIA_ROOT=TMP)
class PlaylistTests(TestCase):
    def setUp(self):
        self.u = User.objects.create_user("aki", password="pw-12345-xyz")
        self.o = User.objects.create_user("jun", password="pw-12345-xyz")
        self.client.login(username="aki", password="pw-12345-xyz")
        self.t = []
        for i in range(4):
            r = self.client.post(reverse("music:api_upload"), {"audio": make_wav(title=f"T{i}", artist="A", album="B", cover=False)})
            self.t.append(r.json()["track"]["id"])
        self.pl = Playlist.objects.create(owner=self.u, name="Mix")

    def ids(self):
        return list(self.pl.entries.values_list("track_id", flat=True))

    def add(self, ids, pl=None):
        return post_json(self.client, reverse("playlists:add", args=[(pl or self.pl).pk]), {"track_ids": ids})

    def test_create_rename_delete(self):
        self.client.post(reverse("playlists:create"), {"name": "  New  "})
        p = Playlist.objects.get(name="New")
        self.assertEqual(self.client.get(reverse("playlists:detail", args=[p.pk])).status_code, 200)
        self.client.post(reverse("playlists:rename", args=[p.pk]), {"name": "Renamed"})
        p.refresh_from_db(); self.assertEqual(p.name, "Renamed")
        self.client.post(reverse("playlists:delete", args=[p.pk]))
        self.assertFalse(Playlist.objects.filter(pk=p.pk).exists())

    def test_empty_name_rejected(self):
        self.client.post(reverse("playlists:create"), {"name": "   "})
        self.assertEqual(Playlist.objects.count(), 1)
        r = post_json(self.client, reverse("playlists:api_create"), {"name": ""})
        self.assertEqual(r.status_code, 400)
        r = post_json(self.client, reverse("playlists:api_create"), {"name": "Via API"})
        self.assertTrue(r.json()["ok"])

    def test_add_keeps_order_skips_duplicates_and_foreign_tracks(self):
        self.client.login(username="jun", password="pw-12345-xyz")
        foreign = self.client.post(reverse("music:api_upload"), {"audio": make_wav(title="F", artist="Z", cover=False)}).json()["track"]["id"]
        self.client.login(username="aki", password="pw-12345-xyz")
        r = self.add([self.t[2], self.t[0], foreign, self.t[2]])
        self.assertEqual(r.json()["added"], 2)
        self.assertEqual(self.ids(), [self.t[2], self.t[0]])
        self.assertEqual(self.add([self.t[0], self.t[1]]).json()["added"], 1)
        self.assertEqual(self.ids(), [self.t[2], self.t[0], self.t[1]])
        positions = list(self.pl.entries.values_list("position", flat=True))
        self.assertEqual(positions, [0, 1, 2])

    def test_remove_renumbers(self):
        self.add(self.t[:3])
        post_json(self.client, reverse("playlists:remove", args=[self.pl.pk]), {"track_id": self.t[0]})
        self.assertEqual(self.ids(), self.t[1:3])
        self.assertEqual(list(self.pl.entries.values_list("position", flat=True)), [0, 1])

    def test_reorder(self):
        self.add(self.t)
        new = [self.t[3], self.t[1], self.t[0], self.t[2]]
        r = post_json(self.client, reverse("playlists:reorder", args=[self.pl.pk]), {"order": new})
        self.assertTrue(r.json()["ok"])
        self.assertEqual(self.ids(), new)
        page = self.client.get(reverse("playlists:detail", args=[self.pl.pk]))
        self.assertEqual([t.pk for t in page.context["tracks"]], new)

    def test_reorder_rejects_mismatch(self):
        self.add(self.t)
        for bad in ([self.t[0]], self.t + [999], "nope", [self.t[0]] * 4):
            r = post_json(self.client, reverse("playlists:reorder", args=[self.pl.pk]), {"order": bad})
            self.assertEqual(r.status_code, 400)
        self.assertEqual(self.ids(), self.t)

    def test_deleting_track_removes_from_playlist(self):
        self.add(self.t[:2])
        Track.objects.get(pk=self.t[0]).delete()
        self.assertEqual(self.ids(), [self.t[1]])

    def test_other_users_cannot_touch_playlist(self):
        self.client.login(username="jun", password="pw-12345-xyz")
        for name in ("detail", "rename", "delete", "add", "remove", "reorder"):
            url = reverse(f"playlists:{name}", args=[self.pl.pk])
            r = self.client.get(url) if name == "detail" else post_json(self.client, url, {})
            self.assertEqual(r.status_code, 404, name)
        self.assertEqual(self.client.get(reverse("playlists:api_list")).json()["playlists"], [])

    def test_list_api_and_page(self):
        self.add(self.t[:2])
        d = self.client.get(reverse("playlists:api_list")).json()["playlists"]
        self.assertEqual(d, [{"id": self.pl.pk, "name": "Mix", "count": 2}])
        self.assertContains(self.client.get(reverse("playlists:list")), "Mix")

    def test_favourite_toggle(self):
        url = reverse("playlists:favourite", args=[self.t[0]])
        self.assertTrue(self.client.post(url).json()["fav"])
        self.assertTrue(Favourite.objects.filter(user=self.u, track_id=self.t[0]).exists())
        page = self.client.get(reverse("music:favourites"))
        self.assertEqual([t.pk for t in page.context["tracks"]], [self.t[0]])
        self.assertFalse(self.client.post(url).json()["fav"])
        self.assertFalse(Favourite.objects.exists())

    def test_favourite_foreign_track_404(self):
        self.client.login(username="jun", password="pw-12345-xyz")
        self.assertEqual(self.client.post(reverse("playlists:favourite", args=[self.t[0]])).status_code, 404)

    def test_history(self):
        r = post_json(self.client, reverse("playlists:history"), {"track_id": self.t[1]})
        self.assertTrue(r.json()["ok"])
        self.assertEqual(PlaybackHistory.objects.filter(user=self.u, track_id=self.t[1]).count(), 1)
        self.assertEqual(post_json(self.client, reverse("playlists:history"), {"track_id": 99999}).status_code, 404)
        self.assertEqual(post_json(self.client, reverse("playlists:history"), {}).status_code, 404)
