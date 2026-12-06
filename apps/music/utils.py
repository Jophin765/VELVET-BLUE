from apps.playlists.models import Favourite


def attach_favs(user, tracks):
    """Set `.is_fav` on each track and return the list."""
    tracks = list(tracks)
    fav = set(Favourite.objects.filter(user=user, track__in=[t.pk for t in tracks])
              .values_list("track_id", flat=True)) if tracks else set()
    for t in tracks:
        t.is_fav = t.pk in fav
    return tracks


def to_int(value):
    try:
        return int(value)
    except (TypeError, ValueError):
        return None


def fmt_duration(seconds):
    seconds = int(seconds or 0)
    h, rem = divmod(seconds, 3600)
    m, s = divmod(rem, 60)
    return f"{h}:{m:02d}:{s:02d}" if h else f"{m}:{s:02d}"
