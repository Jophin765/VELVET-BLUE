"""Restored-queue validation: which saved ids still exist and which have a readable audio file."""
import json
import shutil
import tempfile

from django.contrib.auth import get_user_model
from django.test import TestCase, override_settings
from django.urls import reverse

from .models import Track
from .testutils import make_wav

User = get_user_model()
TMP = tempfile.mkdtemp(prefix="vb-queue-")


def tearDownModule():
    shutil.rmtree(TMP, ignore_errors=True)


@override_settings(MEDIA_ROOT=TMP, LRCLIB_ENABLED=False)
class QueueCheckTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user("aki", password="pw-12345-xyz")
        self.other = User.objects.create_user("jun", password="pw-12345-xyz")
        self.client.login(username="aki", password="pw-12345-xyz")

    def add(self, title):
        r = self.client.post(reverse("music:api_upload"), {"audio": make_wav(title=title)})
        self.assertEqual(r.status_code, 200, r.content)
        return Track.objects.get(pk=r.json()["track"]["id"])

    def check(self, ids, **kw):
        return self.client.post(reverse("music:api_queue_check"), data=json.dumps({"ids": ids}),
                                content_type="application/json", **kw)

    def test_splits_valid_missing_and_unknown(self):
        a, b, c = self.add("A"), self.add("B"), self.add("C")
        b.file.storage.delete(b.file.name)                      # record kept, file gone
        r = self.check([a.pk, b.pk, 999999])
        self.assertEqual(r.status_code, 200)
        body = r.json()
        self.assertEqual((body["valid"], body["missing"], body["unknown"]), ([a.pk], [b.pk], [999999]))
        self.assertNotIn(c.pk, body["valid"])                   # not asked about, not invented

    def test_foreign_tracks_are_unknown(self):
        mine = self.add("Mine")
        self.client.logout()
        self.client.login(username="jun", password="pw-12345-xyz")
        theirs = self.add("Theirs")
        self.client.logout()
        self.client.login(username="aki", password="pw-12345-xyz")
        body = self.check([mine.pk, theirs.pk]).json()
        self.assertEqual(body["valid"], [mine.pk])
        self.assertEqual(body["unknown"], [theirs.pk])

    def test_duplicates_and_junk_are_reported_once(self):
        t = self.add("Only")
        body = self.check([t.pk, t.pk, 0, -3, "7", True, None]).json()
        self.assertEqual(body["valid"], [t.pk])
        self.assertEqual(body["missing"], [])
        self.assertEqual(body["unknown"], [])

    def test_bad_payloads(self):
        self.assertEqual(self.check("nope").status_code, 400)
        r = self.client.post(reverse("music:api_queue_check"), data="not json", content_type="application/json")
        self.assertEqual(r.status_code, 400)

    def test_requires_login_and_post(self):
        self.client.logout()
        self.assertEqual(self.check([1]).status_code, 302)
        self.client.login(username="aki", password="pw-12345-xyz")
        self.assertEqual(self.client.get(reverse("music:api_queue_check")).status_code, 405)
