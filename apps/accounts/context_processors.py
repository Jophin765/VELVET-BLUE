from django.conf import settings
from django.urls import reverse

from apps.music.models import Track

from .models import get_settings

DEFAULTS = {"theme": "velvet", "intensity": "normal", "reduced": "system", "volume": 70, "viz": "bars", "intro": False}


def _tpl(name, *args):
    return reverse(name, args=[0]).replace("/0/", "/{id}/")


def ui(request):
    """Exposes UI preferences and the JS bootstrap payload to every template."""
    user = getattr(request, "user", None)
    cfg = dict(DEFAULTS)
    boot = {"user": None, "settings": cfg}
    if user is not None and user.is_authenticated:
        s = get_settings(user)
        cfg.update(theme=s.theme, intensity=s.animation_intensity, reduced=s.reduced_motion,
                   volume=s.default_volume, viz=s.visualizer_style, intro=False)
        # The opening plays once per browser session, only on a full load of the Home screen.
        if s.show_intro and request.path == reverse("player:home") and not request.session.get("intro_seen"):
            request.session["intro_seen"] = True
            cfg["intro"] = True
        from .models import get_profile
        prof = get_profile(user)
        boot["user"] = {"id": user.pk, "name": prof.name}
        boot["me"] = {"name": prof.name, "avatar": prof.avatar_url}
        boot["urls"] = {
            "favourite": _tpl("playlists:favourite"),
            "history": reverse("playlists:history"),
            "playlists": reverse("playlists:api_list"),
            "playlistCreate": reverse("playlists:api_create"),
            "playlistAdd": _tpl("playlists:add"),
            "lyrics": _tpl("music:api_lyrics"),
            "edit": _tpl("music:track_edit"),
            "album": _tpl("music:album_detail"),
            "artist": _tpl("music:artist_detail"),
            "upload": reverse("music:api_upload"),
            "listening": {"start": reverse("insights:session_start"), "update": reverse("insights:session_update")},
            "tracks": reverse("music:api_tracks"),
            "queueCheck": reverse("music:api_queue_check"),
        }
    lib_count = Track.objects.filter(owner=user).count() if user is not None and user.is_authenticated else 0
    # Built by hand instead of static(): with ManifestStaticFilesStorage a missing easter-egg file would raise.
    # STATIC_URL may be relative ("static/"); the value is used as a video source on every page, so make it absolute.
    static_url = settings.STATIC_URL
    if not static_url.startswith(("/", "http://", "https://")):
        static_url = "/" + static_url
    egg_path = (getattr(settings, "VELVET_EGG_VIDEO", "") or "video/velvet-easter-egg.mp4").lstrip("/")
    egg_video = static_url.rstrip("/") + "/" + egg_path
    return {"ui": cfg, "boot": boot, "me": boot.get("me"), "allow_registration": settings.ALLOW_REGISTRATION,
            "lib_count": lib_count, "egg_video": egg_video}
