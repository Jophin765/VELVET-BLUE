import json
from datetime import datetime, timedelta

from django.contrib.auth.decorators import login_required
from django.db.models import Q
from django.http import JsonResponse
from django.shortcuts import render
from django.utils import timezone
from django.views.decorators.http import require_GET, require_POST

from apps.music.models import Track

from . import stats
from .models import ListeningSession


def _data(request):
    """JSON body (fetch) or form body (sendBeacon on page close). CSRF is enforced by Django in both cases."""
    if request.content_type == "application/json":
        try:
            return json.loads(request.body or b"{}")
        except ValueError:
            return {}
    return request.POST


def _num(v, lo, hi, default=0.0):
    try:
        v = float(v)
    except (TypeError, ValueError):
        return default
    return default if v != v else max(lo, min(hi, v))


@login_required
@require_POST
def session_start(request):
    d = _data(request)
    uid = str(d.get("uid") or "")[:40]
    track = Track.objects.select_related("artist", "album").filter(owner=request.user, pk=d.get("track_id") or 0).first()
    if not uid or not track:
        return JsonResponse({"ok": False}, status=400)
    s, created = ListeningSession.objects.get_or_create(uid=uid, defaults=dict(
        user=request.user, track=track, title=track.title, artist=("" if track.artist.name.startswith("Unknown") else track.artist.name),
        album=(track.album.title if track.album_id and not track.album.title.startswith("Unknown") else ""), genre=track.genre or "",
        duration_s=track.duration or 0))
    if s.user_id != request.user.pk:
        return JsonResponse({"ok": False}, status=403)
    return JsonResponse({"ok": True, "created": created})


@login_required
@require_POST
def session_update(request):
    d = _data(request)
    s = ListeningSession.objects.filter(uid=str(d.get("uid") or "")[:40], user=request.user).first()
    if not s:
        return JsonResponse({"ok": False}, status=404)
    now = timezone.now()
    cap = (s.duration_s * 1000 + 2000) if s.duration_s else 12 * 3600 * 1000
    wall = (now - s.started_at).total_seconds() * 1000 * 2.2 + 5000          # cannot have listened longer than real time allows
    ms = int(min(_num(d.get("listened_ms"), 0, 10 ** 9), cap, wall))
    effective = max(ms, s.listened_ms)                                       # monotonic: a stale/duplicate request can never shrink it
    final = str(d.get("final") or "") in ("1", "true", "True")
    fields = {"last_update": now}
    if final:
        fields["finished"] = True
        if str(d.get("completed") or "") in ("1", "true", "True") or (s.duration_s and effective / 1000 >= 0.9 * s.duration_s):
            fields["completed"] = True
        if effective < stats.min_ms():                                       # too short to mean anything: leave no misleading record
            s.delete()
            return JsonResponse({"ok": True, "kept": False})
    # A queryset update, not save(update_fields=...): a concurrent "final" request can delete the row between the read
    # and the write (rapid track changes), and saving a row that no longer exists raises DatabaseError -> HTTP 500.
    qs = ListeningSession.objects.filter(pk=s.pk, user=request.user)
    if not qs.update(**fields):
        return JsonResponse({"ok": True, "kept": False})
    if ms > s.listened_ms:
        qs.filter(listened_ms__lt=ms).update(listened_ms=ms)                 # compare-and-set, so concurrent requests cannot lower it
    return JsonResponse({"ok": True, "kept": True, "listened_ms": effective})


# ------------------------------------------------------------------ History
def _label(day, today):
    if day == today:
        return "Today"
    if day == today - timedelta(days=1):
        return "Yesterday"
    return day.strftime("%A, %d %B %Y")


@login_required
def history_page(request):
    return render(request, "insights/history.html", {})


@login_required
@require_GET
def api_history(request):
    g = request.GET
    tz = stats.get_tz(g.get("tz"))
    qs = stats.counted(request.user).select_related("track")
    if g.get("q"):
        qs = qs.filter(Q(title__icontains=g["q"]) | Q(artist__icontains=g["q"]) | Q(album__icontains=g["q"]))
    if g.get("artist"):
        qs = qs.filter(artist=g["artist"] if g["artist"] != stats.UNKNOWN else "")
    if g.get("genre"):
        qs = qs.filter(genre=g["genre"] if g["genre"] != stats.UNKNOWN else "")
    try:
        if g.get("from"):
            qs = qs.filter(started_at__gte=datetime.fromisoformat(g["from"]).replace(tzinfo=tz))
        if g.get("to"):
            qs = qs.filter(started_at__lt=datetime.fromisoformat(g["to"]).replace(tzinfo=tz) + timedelta(days=1))
    except ValueError:
        pass
    total = qs.count()
    offset = int(_num(g.get("offset"), 0, 10 ** 7)); limit = int(_num(g.get("limit"), 1, 200, 100))
    rows = list(qs[offset:offset + limit])
    today = timezone.now().astimezone(tz).date()
    groups = []
    for s in rows:
        local = s.started_at.astimezone(tz)
        if not groups or groups[-1]["date"] != local.date().isoformat():
            groups.append({"date": local.date().isoformat(), "label": _label(local.date(), today), "items": [], "ms": 0})
        t = s.track
        groups[-1]["items"].append({
            "uid": s.uid, "title": s.title, "artist": s.artist, "album": s.album, "genre": s.genre,
            "time": local.strftime("%H:%M"), "listened_ms": s.listened_ms, "duration_s": round(s.duration_s, 1), "completed": s.completed,
            "percent": s.percent, "track": t.payload() if t else None})
        groups[-1]["ms"] += s.listened_ms
    base = stats.counted(request.user)
    artists = sorted({a or stats.UNKNOWN for a in base.values_list("artist", flat=True).distinct()})
    genres = sorted({a or stats.UNKNOWN for a in base.values_list("genre", flat=True).distinct()})
    return JsonResponse({"total": total, "offset": offset, "limit": limit, "groups": groups, "artists": artists, "genres": genres})


@login_required
@require_POST
def api_history_delete(request, uid):
    n, _ = ListeningSession.objects.filter(user=request.user, uid=uid).delete()
    return JsonResponse({"ok": bool(n)}, status=200 if n else 404)


@login_required
@require_POST
def api_history_clear(request):
    if str(_data(request).get("confirm")) not in ("1", "true", "True", "yes"):
        return JsonResponse({"ok": False, "error": "Confirmation required."}, status=400)
    n, _ = ListeningSession.objects.filter(user=request.user).delete()
    return JsonResponse({"ok": True, "deleted": n})


# ------------------------------------------------------------------ Statistics
@login_required
def stats_page(request):
    return render(request, "insights/stats.html", {"ranges": [("today", "Today"), ("7d", "Last 7 days"), ("30d", "Last 30 days"), ("month", "This month"), ("year", "This year"), ("all", "All time")]})


@login_required
@require_GET
def api_stats(request):
    return JsonResponse(stats.compute(request.user, request.GET.get("range", "7d"), request.GET.get("tz")))
