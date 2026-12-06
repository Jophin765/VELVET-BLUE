"""Database holds METADATA only. The audio / artwork / lyrics BYTES live on the storage backend
(MEDIA_ROOT on disk, or S3) and are referenced by the FileFields below."""
import uuid
from pathlib import PurePosixPath

from django.conf import settings
from django.db import models
from django.utils import timezone
from django.templatetags.static import static
from django.urls import reverse

DEFAULT_COLOR = "#19d3ff"
# Rows with these names mean "the file had no tag". They are shown to the user as "not tagged".
UNKNOWN_ARTIST = "Unknown Artist"
UNKNOWN_ALBUM = "Unknown Album"


def audio_path(instance, filename):
    return f"music/{instance.owner_id}/{uuid.uuid4().hex}{PurePosixPath(filename).suffix.lower()}"


def artwork_path(instance, filename):
    return f"artwork/{instance.owner_id}/{uuid.uuid4().hex}.jpg"


def lyrics_path(instance, filename):
    return f"lyrics/{instance.owner_id}/{uuid.uuid4().hex}.lrc"


def video_path(instance, filename):
    ext = PurePosixPath(filename).suffix.lower()
    return f"videos/{instance.owner_id}/{uuid.uuid4().hex}{ext if ext in ('.mp4', '.webm') else '.mp4'}"


class Artist(models.Model):
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="artists")
    name = models.CharField(max_length=200)

    class Meta:
        ordering = ["name"]
        constraints = [models.UniqueConstraint(fields=["owner", "name"], name="uniq_artist_per_owner")]

    def __str__(self):
        return self.name

    @property
    def is_unknown(self):
        return self.name == UNKNOWN_ARTIST

    @property
    def label(self):
        return "Artist not tagged" if self.is_unknown else self.name


class Album(models.Model):
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="albums")
    artist = models.ForeignKey(Artist, on_delete=models.CASCADE, related_name="albums")
    title = models.CharField(max_length=200)
    year = models.PositiveSmallIntegerField(null=True, blank=True)
    artwork = models.FileField(upload_to=artwork_path, blank=True)
    thumb = models.FileField(upload_to=artwork_path, blank=True)
    color = models.CharField(max_length=7, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["title"]
        constraints = [models.UniqueConstraint(fields=["owner", "artist", "title"],
                                               name="uniq_album_per_artist")]

    def __str__(self):
        return f"{self.title} — {self.artist}"

    @property
    def is_unknown(self):
        return self.title == UNKNOWN_ALBUM

    @property
    def label(self):
        return "Album not tagged" if self.is_unknown else self.title

    def _art(self, size):
        f = self.thumb if size == "thumb" else self.artwork
        if f:
            return reverse("music:artwork", args=["album", self.pk, size])
        return static("images/cover.svg")

    @property
    def art_url(self):
        return self._art("full")

    @property
    def thumb_url(self):
        return self._art("thumb")


class Track(models.Model):
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="tracks")
    title = models.CharField(max_length=300)
    artist = models.ForeignKey(Artist, on_delete=models.CASCADE, related_name="tracks")
    album = models.ForeignKey(Album, on_delete=models.SET_NULL, null=True, blank=True,
                              related_name="tracks")
    track_number = models.PositiveSmallIntegerField(null=True, blank=True)
    year = models.PositiveSmallIntegerField(null=True, blank=True)
    genre = models.CharField(max_length=100, blank=True)
    duration = models.FloatField(default=0)
    bitrate = models.PositiveIntegerField(default=0, help_text="kbps")
    sample_rate = models.PositiveIntegerField(default=0)
    format = models.CharField(max_length=8)
    file = models.FileField(upload_to=audio_path)
    file_size = models.PositiveBigIntegerField(default=0)
    sha256 = models.CharField(max_length=64)
    artwork = models.FileField(upload_to=artwork_path, blank=True)
    thumb = models.FileField(upload_to=artwork_path, blank=True)
    color = models.CharField(max_length=7, blank=True)
    lyrics = models.FileField(upload_to=lyrics_path, blank=True)
    # VELVET VISUALS: optional personal portrait video, independent of audio / artwork / lyrics. Bytes live on the storage
    # backend (never in the database); the numbers below are read once at upload time so the editor can show them.
    video = models.FileField(upload_to=video_path, blank=True)
    video_duration = models.FloatField(default=0)
    video_width = models.PositiveIntegerField(default=0)
    video_height = models.PositiveIntegerField(default=0)
    video_size = models.PositiveBigIntegerField(default=0)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ["-created_at"]
        constraints = [models.UniqueConstraint(fields=["owner", "sha256"], name="uniq_track_hash")]

    def __str__(self):
        return f"{self.title} — {self.artist}"

    def _art(self, size):
        own = self.thumb if size == "thumb" else self.artwork
        if own:
            return reverse("music:artwork", args=["track", self.pk, size])
        if self.album_id and self.album.artwork:
            return reverse("music:artwork", args=["album", self.album_id, size])
        return static("images/cover.svg")

    @property
    def art_url(self):
        return self._art("full")

    @property
    def thumb_url(self):
        return self._art("thumb")

    @property
    def accent(self):
        return self.color or (self.album.color if self.album_id and self.album.color else "") or DEFAULT_COLOR

    @property
    def video_url(self):
        """Owner-only streaming route (never a MEDIA_ROOT path). ?v= changes when the video is replaced so browsers
        do not keep serving the old cached file."""
        if not self.video:
            return None
        return reverse("music:video", args=[self.pk]) + "?v=" + PurePosixPath(self.video.name).stem[:12]

    @property
    def video_summary(self):
        if not self.video:
            return ""
        d = int(round(self.video_duration)); mb = self.video_size / 1048576
        return f"{d // 60}:{d % 60:02d} · {self.video_width}×{self.video_height} · {mb:.1f} MB"

    def payload(self):
        """JSON shape consumed by the JavaScript playback engine."""
        return {
            "id": self.pk, "title": self.title, "artist": self.artist.label, "artistId": self.artist_id,
            "artistMissing": self.artist.is_unknown,
            "album": self.album.label if self.album_id else "", "albumId": self.album_id,
            "duration": round(self.duration, 2), "src": reverse("music:stream", args=[self.pk]),
            "art": self.art_url, "thumb": self.thumb_url, "color": self.accent,
            "fav": bool(getattr(self, "is_fav", False)), "lyrics": bool(self.lyrics),
            "format": self.format.upper(), "bitrate": self.bitrate,
            "video": self.video_url,
            "videoMeta": {"duration": round(self.video_duration, 2), "w": self.video_width, "h": self.video_height} if self.video else None,
        }


class LyricsCache(models.Model):
    """Lyrics found automatically (LRCLIB). One row per track, kept in the database so they survive restarts.
    A "not found" answer is stored too (status=NOT_FOUND) so we do not hammer the API; it is retried after a week."""
    FOUND, NOT_FOUND = "found", "not_found"
    track = models.OneToOneField(Track, on_delete=models.CASCADE, related_name="lyrics_cache")
    status = models.CharField(max_length=10, choices=[(FOUND, "Found"), (NOT_FOUND, "Not found")], default=FOUND)
    content = models.TextField(blank=True, help_text="Raw LRC text (synced) or plain text")
    synced = models.BooleanField(default=False)
    source = models.CharField(max_length=20, default="lrclib")
    lrclib_id = models.PositiveIntegerField(null=True, blank=True)
    matched_title = models.CharField(max_length=300, blank=True)
    matched_artist = models.CharField(max_length=300, blank=True)
    matched_album = models.CharField(max_length=300, blank=True)
    matched_duration = models.FloatField(null=True, blank=True)
    fetched_at = models.DateTimeField(default=timezone.now)

    def __str__(self):
        return f"{self.track_id}: {self.status} ({'synced' if self.synced else 'plain'})"


class VisualAsset(models.Model):
    """A personal video that lives in the owner's visuals library. A track "uses" an asset when Track.video holds the SAME stored
    file name. REMOVE FROM SONG only clears the track's reference (the asset and its file stay); only an explicit, confirmed
    PERMANENT DELETE removes the file, and never while another song still uses it (see apps/music/visuals.py)."""
    owner = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="visual_assets")
    file = models.FileField(upload_to=video_path, max_length=255)
    kind = models.CharField(max_length=8, default="video")
    original_name = models.CharField(max_length=255, blank=True)
    size = models.PositiveBigIntegerField(default=0)
    duration = models.FloatField(default=0)
    width = models.PositiveIntegerField(default=0)
    height = models.PositiveIntegerField(default=0)
    created_at = models.DateTimeField(default=timezone.now)

    class Meta:
        ordering = ["-created_at"]
        indexes = [models.Index(fields=["owner", "-created_at"])]

    def __str__(self):
        return self.original_name or self.file.name

    @property
    def summary(self):
        d = int(round(self.duration))
        return f"{d // 60}:{d % 60:02d} · {self.width}×{self.height} · {self.size / 1048576:.1f} MB"
