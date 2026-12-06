from django.db.models.signals import post_delete
from django.dispatch import receiver

from .models import Album, Artist, Track


def _drop(*files):
    for f in files:
        if f:
            try:
                f.delete(save=False)
            except Exception:  # a missing file must never block a DB delete
                pass


def _unshared(instance, field):
    """The file of `field`, unless another track still points at the same stored file (then it is left alone)."""
    ff = getattr(instance, field)
    if not ff or not ff.name:
        return None
    return None if Track.objects.filter(**{field: ff.name}).exclude(pk=instance.pk).exists() else ff


@receiver(post_delete, sender=Track)
def track_deleted(sender, instance, **kwargs):
    # "Remove from library" sets _keep_files: nothing on disk is touched. A permanent delete removes the song's own files; the
    # personal VIDEO is never deleted here (it lives on as an asset of the visuals library until the user deletes it there).
    if not getattr(instance, "_keep_files", False):
        _drop(*[f for f in (_unshared(instance, n) for n in ("file", "artwork", "thumb", "lyrics")) if f])
    if instance.album_id:
        Album.objects.filter(pk=instance.album_id, tracks__isnull=True).delete()
    Artist.objects.filter(pk=instance.artist_id, tracks__isnull=True, albums__isnull=True).delete()


@receiver(post_delete, sender=Album)
def album_deleted(sender, instance, **kwargs):
    _drop(instance.artwork, instance.thumb)
