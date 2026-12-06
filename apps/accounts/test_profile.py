import io
import os

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from django.urls import reverse
from PIL import Image

from apps.music.tests import TMP, Base
from .models import Profile, get_profile


def img(fmt="PNG", size=(300, 200), color=(200, 40, 90), name=None, exif=False):
    buf = io.BytesIO(); im = Image.new("RGB", size, color)
    kw = {}
    if exif and fmt == "JPEG":
        ex = Image.Exif(); ex[0x010F] = "SecretCameraMaker"; kw["exif"] = ex
    im.save(buf, fmt, **kw)
    ext = {"PNG": "png", "JPEG": "jpg", "WEBP": "webp"}[fmt]
    return SimpleUploadedFile(name or f"me.{ext}", buf.getvalue(), content_type=f"image/{ext}")


@override_settings(MEDIA_ROOT=TMP)
class ProfileTests(Base):
    def save(self, **data):
        return self.client.post(reverse("profile:update"), data)

    def prof(self):
        return Profile.objects.get(user=self.user)

    def test_page_renders_with_real_stats_and_defaults(self):
        r = self.client.get(reverse("profile:index"))
        self.assertContains(r, "Edit profile"); self.assertContains(r, "img/avatars/velvet.svg")
        self.assertEqual(self.prof().avatar_mode, "preset")

    def test_name_and_bio_persist_and_are_escaped(self):
        self.save(display_name="Aki <b>X</b>", bio="Line one\nI like <script>alert(1)</script>")
        r = self.client.get(reverse("profile:index"))
        self.assertNotContains(r, "<script>alert(1)</script>"); self.assertContains(r, "&lt;script&gt;")
        self.assertEqual(self.prof().display_name, "Aki <b>X</b>")
        self.assertContains(self.client.get(reverse("player:home")), "Aki &lt;b&gt;X&lt;/b&gt;")        # name appears in the menu straight away

    def test_length_limits(self):
        self.save(display_name="x" * 61, bio="ok")
        self.assertEqual(self.prof().display_name, "")                       # nothing saved when validation fails
        self.save(display_name="fine", bio="y" * 281)
        self.assertEqual(self.prof().bio, "")

    def test_upload_is_reencoded_square_webp_without_metadata(self):
        self.save(avatar_file=img("JPEG", (640, 360), exif=True))
        p = self.prof()
        self.assertEqual(p.avatar_mode, "custom"); self.assertTrue(p.avatar_image.name.startswith(f"avatars/{self.user.pk}/") and p.avatar_image.name.endswith(".webp"))
        with Image.open(p.avatar_image.path) as im:
            self.assertEqual((im.format, im.size), ("WEBP", (512, 512)))
            self.assertFalse(im.getexif())
        r = self.client.get(reverse("profile:avatar"))
        self.assertEqual((r.status_code, r["Content-Type"]), (200, "image/webp")); self.assertIn("private", r["Cache-Control"])
        self.assertNotIn(p.avatar_image.path, p.avatar_url)

    def test_png_and_webp_accepted(self):
        for fmt in ("PNG", "WEBP"):
            self.save(avatar_file=img(fmt)); self.assertEqual(self.prof().avatar_mode, "custom")

    def test_invalid_uploads_are_rejected_and_change_nothing(self):
        bads = [SimpleUploadedFile("evil.png", b"<?php echo 1; ?>", content_type="image/png"),
                SimpleUploadedFile("run.exe", b"MZ" + b"\0" * 100, content_type="application/octet-stream"),
                SimpleUploadedFile("pic.svg", b"<svg xmlns='http://www.w3.org/2000/svg'><script>1</script></svg>", content_type="image/svg+xml"),
                SimpleUploadedFile("empty.png", b"", content_type="image/png"),
                SimpleUploadedFile("trunc.png", img("PNG").read()[:60], content_type="image/png"),
                img("PNG", (30, 30))]
        for f in bads:
            r = self.save(display_name="Changed", avatar_file=f, follow=False)
            self.assertEqual(r.status_code, 302)
        p = self.prof(); self.assertEqual((p.avatar_mode, bool(p.avatar_image), p.display_name), ("preset", False, ""))

    @override_settings(MAX_AVATAR_MB=0.05)
    def test_oversized_image_rejected(self):
        buf = io.BytesIO(); Image.frombytes("RGB", (300, 300), os.urandom(300 * 300 * 3)).save(buf, "PNG")     # noise: cannot compress below the limit
        self.assertGreater(len(buf.getvalue()), 60_000)
        self.save(avatar_file=SimpleUploadedFile("big.png", buf.getvalue(), content_type="image/png"))
        self.assertFalse(self.prof().avatar_image)

    def test_replace_removes_old_file_and_remove_restores_default(self):
        self.save(avatar_file=img("PNG", color=(1, 2, 3))); first = self.prof().avatar_image.path
        self.save(avatar_file=img("PNG", color=(9, 9, 9))); second = self.prof().avatar_image.path
        self.assertNotEqual(first, second); self.assertFalse(os.path.exists(first)); self.assertTrue(os.path.exists(second))
        self.save(remove_avatar="on")
        p = self.prof()
        self.assertEqual((p.avatar_mode, p.avatar_preset, bool(p.avatar_image)), ("preset", "velvet", False)); self.assertFalse(os.path.exists(second))
        self.assertEqual(self.client.get(reverse("profile:avatar")).status_code, 404)

    def test_preset_selection_and_switching_back_to_custom(self):
        self.save(avatar_choice="preset:moon"); self.assertEqual((self.prof().avatar_preset, self.prof().avatar_mode), ("moon", "preset"))
        self.save(avatar_choice="preset:../../etc/passwd"); self.assertEqual(self.prof().avatar_preset, "moon")     # unknown keys ignored
        self.save(avatar_file=img("PNG")); self.save(avatar_choice="preset:mask"); self.assertEqual(self.prof().avatar_mode, "preset")
        self.assertTrue(self.prof().avatar_image)                                   # the picture is kept so it can be re-selected
        self.save(avatar_choice="custom"); self.assertEqual(self.prof().avatar_mode, "custom")

    def test_avatar_is_private(self):
        self.save(avatar_file=img("PNG"))
        self.client.logout(); self.assertEqual(self.client.get(reverse("profile:avatar")).status_code, 302)
        self.client.login(username="jun", password="pw-12345-xyz"); self.assertEqual(self.client.get(reverse("profile:avatar")).status_code, 404)    # jun has none

    def test_profile_survives_new_session(self):
        self.save(display_name="Kept", bio="still here"); self.client.logout(); self.client.login(username="aki", password="pw-12345-xyz")
        self.assertContains(self.client.get(reverse("profile:index")), "still here")

    def test_post_only_and_login_required(self):
        self.assertEqual(self.client.get(reverse("profile:update")).status_code, 405)
        self.client.logout(); self.assertEqual(self.client.post(reverse("profile:update"), {}).status_code, 302)
