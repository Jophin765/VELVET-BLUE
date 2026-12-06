"""Safe profile-picture handling: the upload is VERIFIED as a real image, size/dimension limited, orientation fixed, centre-cropped to
a square, stripped of all metadata (EXIF/GPS) and re-encoded as a 512x512 WebP. The original bytes are never stored or served."""
import io
import os

from django.conf import settings
from django.core.files.base import ContentFile
from PIL import Image, ImageOps, UnidentifiedImageError

ALLOWED = {".jpg": "JPEG", ".jpeg": "JPEG", ".png": "PNG", ".webp": "WEBP"}
SIZE = 512


class AvatarError(ValueError):
    pass


def process(upload) -> ContentFile:
    ext = os.path.splitext(upload.name or "")[1].lower()
    if ext not in ALLOWED:
        raise AvatarError("Please choose a JPG, PNG or WebP image.")
    limit = settings.MAX_AVATAR_MB * 1024 * 1024
    if upload.size > limit:
        raise AvatarError(f"That image is {upload.size / 1048576:.1f} MB; the limit is {settings.MAX_AVATAR_MB} MB.")
    if upload.size == 0:
        raise AvatarError("The uploaded file is empty.")
    try:
        upload.seek(0)
        probe = Image.open(upload)
        fmt = probe.format
        probe.verify()                                     # detects truncated / corrupt files without decoding everything
        upload.seek(0)
        im = Image.open(upload)
        im.load()
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError, Image.DecompressionBombError):
        raise AvatarError("That file is not a valid image.")
    if fmt not in set(ALLOWED.values()):
        raise AvatarError("Please choose a JPG, PNG or WebP image.")
    w, h = im.size
    if min(w, h) < 64:
        raise AvatarError("That image is too small (minimum 64 x 64 pixels).")
    if max(w, h) > 8000:
        raise AvatarError("That image is too large (maximum 8000 pixels on a side).")
    im = ImageOps.exif_transpose(im)
    im = im.convert("RGBA" if im.mode in ("RGBA", "LA", "P") and "transparency" in im.info or im.mode == "RGBA" else "RGB")
    im = ImageOps.fit(im, (SIZE, SIZE), Image.LANCZOS, centering=(0.5, 0.5))
    buf = io.BytesIO()
    im.save(buf, "WEBP", quality=90, method=4)             # no exif / icc / text chunks are written
    return ContentFile(buf.getvalue(), name="avatar.webp")
