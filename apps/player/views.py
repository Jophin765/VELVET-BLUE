import random

from django.conf import settings as dj_settings
from django.contrib import messages
from django.contrib.auth.decorators import login_required
from django.core.files.storage import default_storage
from django.db.models import Count, Sum
from django.http import JsonResponse
from django.shortcuts import redirect, render
from django.views.decorators.http import require_POST

from apps.accounts.forms import SettingsForm
from apps.accounts.models import get_settings
from apps.music.models import Album, Artist, Track
from apps.music.utils import attach_favs, fmt_duration
from apps.playlists.models import Favourite, PlaybackHistory


def welcome(request):
    """Signed-in users go straight Home (the short opening plays there); visitors see the entry screen."""
    if request.user.is_authenticated:
        return redirect("player:home")
    return render(request, "player/welcome.html")


def healthz(request):
    return JsonResponse({"status": "ok"})


@login_required
def home(request):
    user = request.user
    base = Track.objects.filter(owner=user).select_related("artist", "album")
    recent_ids, seen = [], set()
    for tid in PlaybackHistory.objects.filter(user=user).values_list("track_id", flat=True)[:80]:
        if tid not in seen:
            seen.add(tid)
            recent_ids.append(tid)
        if len(recent_ids) == 10:
            break
    by_id = {t.pk: t for t in base.filter(pk__in=recent_ids)}
    recently_played = [by_id[i] for i in recent_ids if i in by_id]
    recently_added = list(base.order_by("-created_at")[:10])
    favourites = list(base.filter(favourites__user=user).order_by("-favourites__created_at")[:10])
    pool = list(base.exclude(artwork="").order_by("?")[:12]) or list(base.order_by("?")[:12])
    featured = random.choice(pool) if pool else None
    all_tracks = attach_favs(user, {t.pk: t for t in recently_played + recently_added + favourites
                                    + ([featured] if featured else [])}.values())
    fav_map = {t.pk: t.is_fav for t in all_tracks}
    for lst in (recently_played, recently_added, favourites):
        for t in lst:
            t.is_fav = fav_map.get(t.pk, False)
    if featured:
        featured.is_fav = fav_map.get(featured.pk, False)
    page_tracks = [t.payload() for t in {t.pk: t for t in (
        ([featured] if featured else []) + recently_played + recently_added + favourites)}.values()]
    stats = base.aggregate(n=Count("id"), secs=Sum("duration"))
    return render(request, "player/home.html", {
        "featured": featured, "recently_played": recently_played, "recently_added": recently_added,
        "favourites": favourites, "tracks_json": page_tracks,
        "albums": Album.objects.filter(owner=user).select_related("artist").annotate(n=Count("tracks"))
                       .filter(n__gt=0).order_by("-created_at")[:6],
        "stats": {"tracks": stats["n"] or 0, "time": fmt_duration(stats["secs"]),
                  "artists": Artist.objects.filter(owner=user, tracks__isnull=False).distinct().count(),
                  "favs": Favourite.objects.filter(user=user).count()},
    })


def _library_stats(user):
    qs = Track.objects.filter(owner=user)
    agg = qs.aggregate(n=Count("id"), size=Sum("file_size"), secs=Sum("duration"))
    formats = list(qs.values("format").annotate(n=Count("id")).order_by("-n"))
    return {"n": agg["n"] or 0, "mb": round((agg["size"] or 0) / 1048576, 1),
            "time": fmt_duration(agg["secs"]), "formats": formats,
            "max_bitrate": max((t for t in qs.values_list("bitrate", flat=True)), default=0),
            "max_rate": max((t for t in qs.values_list("sample_rate", flat=True)), default=0)}


@login_required
def settings_page(request):
    obj = get_settings(request.user)
    form = SettingsForm(request.POST or None, instance=obj)
    if request.method == "POST" and form.is_valid():
        form.save()
        messages.success(request, "Settings saved.")
        return redirect("player:settings")
    return render(request, "player/settings.html", {
        "form": form, "stats": _library_stats(request.user),
        "max_upload": dj_settings.MAX_AUDIO_UPLOAD_MB})


@login_required
@require_POST
def cleanup(request):
    """Remove DB rows whose audio file is missing from storage, then empty albums/artists."""
    missing = [t for t in Track.objects.filter(owner=request.user) if not t.file or not default_storage.exists(t.file.name)]
    for t in missing:
        t.delete()
    Album.objects.filter(owner=request.user, tracks__isnull=True).delete()
    Artist.objects.filter(owner=request.user, tracks__isnull=True, albums__isnull=True).delete()
    messages.success(request, f"Library checked. Removed {len(missing)} track(s) with missing files.")
    return redirect("player:settings")


@login_required
@require_POST
def retag_view(request):
    """Fill in missing artist/album/artwork/etc. by re-reading the tags stored inside the audio files."""
    from apps.music.importer import retag
    n = sum(1 for t in Track.objects.filter(owner=request.user).select_related("artist", "album") if retag(t))
    messages.success(request, f"Re-read tags from your files. Filled in missing details on {n} track(s).")
    return redirect("player:settings")


@login_required
@require_POST
def purge(request):
    if request.POST.get("confirm", "").strip() != "DELETE":
        messages.error(request, "Type DELETE to confirm.")
        return redirect("player:settings")
    n = 0
    for t in Track.objects.filter(owner=request.user):
        t.delete()
        n += 1
    messages.success(request, f"Removed {n} track(s) and their files.")
    return redirect("player:settings")
