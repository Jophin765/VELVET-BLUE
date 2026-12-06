"""Assigning, detaching and deleting personal visuals (videos) without ever deleting a file by accident.

REMOVE FROM SONG  -> detach(): the track stops using the video; the file and its VisualAsset stay in the visuals library.
PERMANENT DELETE  -> delete_asset(): needs explicit confirmation from the view, refuses while other songs still use the file
                    (unless the caller explicitly allows detaching them), and tolerates a file that is already missing."""
from .models import Track, VisualAsset


class SharedVisual(Exception):
    def __init__(self, tracks):
        super().__init__("This visual is used by other songs.")
        self.tracks = list(tracks)


def users_of(asset):
    return Track.objects.filter(owner=asset.owner, video=asset.file.name)


def ensure_asset(track):
    """The VisualAsset for the track's current video (created for videos that pre-date the library)."""
    if not track.video:
        return None
    asset, _ = VisualAsset.objects.get_or_create(
        owner=track.owner, file=track.video.name,
        defaults=dict(original_name=track.video.name.rsplit("/", 1)[-1], size=track.video_size, duration=track.video_duration,
                      width=track.video_width, height=track.video_height))
    return asset


def _clear(track):
    track.video = None
    track.video_duration = 0
    track.video_width = track.video_height = track.video_size = 0


def detach(track):
    asset = ensure_asset(track)
    if asset:
        _clear(track)
        track.save(update_fields=["video", "video_duration", "video_width", "video_height", "video_size"])
    return asset


def assign(track, asset):
    if asset.owner_id != track.owner_id:
        raise PermissionError("not your visual")
    if track.video and track.video.name != asset.file.name:
        ensure_asset(track)                                  # the previous visual is kept, never discarded
    track.video = asset.file.name
    track.video_duration, track.video_width, track.video_height, track.video_size = asset.duration, asset.width, asset.height, asset.size
    track.save(update_fields=["video", "video_duration", "video_width", "video_height", "video_size"])


def delete_asset(asset, detach_others=False, own=None):
    """`own` = the track whose row the user clicked: that song is expected to lose the video, so it alone never counts as "shared"."""
    users = list(users_of(asset))
    others = [t for t in users if t.pk != own]
    if (others if own else users) and not detach_others:
        raise SharedVisual(users)
    for t in users:
        _clear(t)
        t.save(update_fields=["video", "video_duration", "video_width", "video_height", "video_size"])
    name, storage = asset.file.name, asset.file.storage
    asset.delete()                                           # database first: a failed file delete can never leave a dangling reference
    try:
        if name and storage.exists(name):
            storage.delete(name)
    except Exception:
        pass
    return [t.title for t in users]
