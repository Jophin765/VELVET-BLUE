import json

from django.contrib import messages
from django.contrib.auth.decorators import login_required
from django.db import transaction
from django.db.models import Count, Max
from django.http import JsonResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.views.decorators.http import require_GET, require_POST

from apps.music.models import Track
from apps.music.utils import attach_favs, fmt_duration

from .models import Favourite, PlaybackHistory, Playlist, PlaylistTrack


def _body(request):
    try:
        return json.loads(request.body or b"{}")
    except ValueError:
        return {}


def _name(raw):
    return (raw or "").strip()[:120]


def _renumber(playlist):
    entries = list(playlist.entries.all())
    for i, e in enumerate(entries):
        e.position = i
    PlaylistTrack.objects.bulk_update(entries, ["position"])


@login_required
def playlist_list(request):
    pls = list(Playlist.objects.filter(owner=request.user).annotate(n=Count("entries")))
    for p in pls:
        first = p.entries.select_related("track__album").first()
        p.cover = first.track.thumb_url if first else None
    return render(request, "playlists/list.html", {"playlists": pls})


@login_required
@require_POST
def create(request):
    name = _name(request.POST.get("name"))
    if not name:
        messages.error(request, "Give your playlist a name.")
        return redirect("playlists:list")
    pl = Playlist.objects.create(owner=request.user, name=name)
    return redirect("playlists:detail", pk=pl.pk)


@login_required
def detail(request, pk):
    pl = get_object_or_404(Playlist, pk=pk, owner=request.user)
    entries = pl.entries.select_related("track__artist", "track__album")
    tracks = attach_favs(request.user, [e.track for e in entries])
    return render(request, "playlists/detail.html", {
        "playlist": pl, "tracks": tracks, "tracks_json": [t.payload() for t in tracks],
        "total_duration": fmt_duration(sum(t.duration for t in tracks))})


@login_required
@require_POST
def rename(request, pk):
    pl = get_object_or_404(Playlist, pk=pk, owner=request.user)
    name = _name(request.POST.get("name"))
    if name:
        pl.name = name
        pl.save()
        messages.success(request, "Playlist renamed.")
    return redirect("playlists:detail", pk=pk)


@login_required
@require_POST
def delete(request, pk):
    get_object_or_404(Playlist, pk=pk, owner=request.user).delete()
    messages.success(request, "Playlist deleted.")
    return redirect("playlists:list")


@login_required
@require_POST
def add(request, pk):
    pl = get_object_or_404(Playlist, pk=pk, owner=request.user)
    ids = [i for i in _body(request).get("track_ids", []) if isinstance(i, int)]
    tracks = list(Track.objects.filter(owner=request.user, pk__in=ids))
    existing = set(pl.entries.values_list("track_id", flat=True))
    pos = (pl.entries.aggregate(m=Max("position"))["m"] or -1) + 1
    new = []
    for tid in ids:                     # keep the caller's order
        t = next((x for x in tracks if x.pk == tid), None)
        if t and t.pk not in existing:
            existing.add(t.pk)
            new.append(PlaylistTrack(playlist=pl, track=t, position=pos))
            pos += 1
    PlaylistTrack.objects.bulk_create(new)
    pl.save()
    return JsonResponse({"ok": True, "added": len(new), "playlist": pl.name})


@login_required
@require_POST
def remove(request, pk):
    pl = get_object_or_404(Playlist, pk=pk, owner=request.user)
    tid = _body(request).get("track_id")
    pl.entries.filter(track_id=tid).delete()
    _renumber(pl)
    return JsonResponse({"ok": True})


@login_required
@require_POST
def reorder(request, pk):
    pl = get_object_or_404(Playlist, pk=pk, owner=request.user)
    order = _body(request).get("order", [])
    entries = {e.track_id: e for e in pl.entries.all()}
    if not isinstance(order, list) or set(order) != set(entries) or len(order) != len(entries):
        return JsonResponse({"ok": False, "error": "Order does not match playlist."}, status=400)
    for i, tid in enumerate(order):
        entries[tid].position = i
    with transaction.atomic():
        PlaylistTrack.objects.bulk_update(entries.values(), ["position"])
    return JsonResponse({"ok": True})


@login_required
@require_GET
def api_list(request):
    pls = Playlist.objects.filter(owner=request.user).annotate(n=Count("entries"))
    return JsonResponse({"playlists": [{"id": p.pk, "name": p.name, "count": p.n} for p in pls]})


@login_required
@require_POST
def api_create(request):
    name = _name(_body(request).get("name"))
    if not name:
        return JsonResponse({"ok": False, "error": "Name required."}, status=400)
    pl = Playlist.objects.create(owner=request.user, name=name)
    return JsonResponse({"ok": True, "id": pl.pk, "name": pl.name})


@login_required
@require_POST
def favourite(request, track_id):
    track = get_object_or_404(Track, pk=track_id, owner=request.user)
    fav, created = Favourite.objects.get_or_create(user=request.user, track=track)
    if not created:
        fav.delete()
    return JsonResponse({"ok": True, "fav": created})


@login_required
@require_POST
def history(request):
    tid = _body(request).get("track_id")
    track = Track.objects.filter(owner=request.user, pk=tid).first()
    if not track:
        return JsonResponse({"ok": False}, status=404)
    PlaybackHistory.objects.create(user=request.user, track=track)
    return JsonResponse({"ok": True})
