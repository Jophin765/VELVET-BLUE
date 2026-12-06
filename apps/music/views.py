import json
import logging

from django.conf import settings
from django.contrib import messages
from django.contrib.auth.decorators import login_required
from django.core.files.base import ContentFile
from django.db.models import Count, Q, Sum
from django.db.models.functions import Lower
from django.http import FileResponse, Http404, JsonResponse
from django.shortcuts import get_object_or_404, redirect, render
from django.urls import reverse
from django.views.decorators.http import require_POST

from apps.playlists.models import Favourite

from . import importer, lrclib, resolver, videoinfo, visuals
from .forms import TrackEditForm
from .lyrics import decode_lyrics, parse_lrc
from .models import Album, Artist, Track, VisualAsset, video_path
from .streaming import range_response
from .utils import attach_favs, fmt_duration, to_int

log = logging.getLogger(__name__)


def _track_ctx(user, tracks):
    tracks = attach_favs(user, tracks)
    return {"tracks": tracks, "tracks_json": [t.payload() for t in tracks],
            "total_duration": fmt_duration(sum(t.duration for t in tracks))}


@login_required
def library(request):
    qs = Track.objects.filter(owner=request.user).select_related("artist", "album")
    q = request.GET.get("q", "").strip()
    sort = request.GET.get("sort", "recent")
    artist_id, album_id = to_int(request.GET.get("artist")), to_int(request.GET.get("album"))
    if q:
        qs = qs.filter(Q(title__icontains=q) | Q(artist__name__icontains=q) | Q(album__title__icontains=q))
    if artist_id:
        qs = qs.filter(artist_id=artist_id)
    if album_id:
        qs = qs.filter(album_id=album_id)
    if sort == "title":
        qs = qs.order_by(Lower("title"))
    elif sort == "artist":
        qs = qs.order_by(Lower("artist__name"), Lower("album__title"), "track_number", Lower("title"))
    else:
        sort = "recent"
        qs = qs.order_by("-created_at", "-id")
    ctx = _track_ctx(request.user, qs[:3000])
    albums = Album.objects.filter(owner=request.user)
    if artist_id:
        albums = albums.filter(Q(artist_id=artist_id) | Q(tracks__artist_id=artist_id)).distinct()
    ctx.update(q=q, sort=sort, artist_id=artist_id, album_id=album_id,
               artists=Artist.objects.filter(owner=request.user), albums=albums.order_by("title"),
               library_empty=not Track.objects.filter(owner=request.user).exists())
    return render(request, "music/library.html", ctx)


@login_required
def favourites(request):
    qs = (Track.objects.filter(owner=request.user, favourites__user=request.user)
          .select_related("artist", "album").order_by("-favourites__created_at"))
    return render(request, "music/favourites.html", _track_ctx(request.user, qs))


@login_required
def albums(request):
    sort = request.GET.get("sort", "title")
    qs = Album.objects.filter(owner=request.user).select_related("artist").annotate(n=Count("tracks"))
    qs = qs.order_by("-created_at") if sort == "recent" else qs.order_by(Lower("title"))
    return render(request, "music/albums.html", {"albums": qs.filter(n__gt=0), "sort": sort})


@login_required
def album_detail(request, pk):
    album = get_object_or_404(Album.objects.select_related("artist"), pk=pk, owner=request.user)
    qs = album.tracks.select_related("artist", "album").order_by("track_number", Lower("title"))
    ctx = _track_ctx(request.user, qs)
    more = (Album.objects.filter(owner=request.user, artist=album.artist).exclude(pk=pk)
            .annotate(n=Count("tracks")).filter(n__gt=0)[:6])
    ctx.update(album=album, more_albums=more)
    return render(request, "music/album_detail.html", ctx)


@login_required
def artists(request):
    qs = (Artist.objects.filter(owner=request.user).annotate(n_tracks=Count("tracks", distinct=True))
          .filter(n_tracks__gt=0).order_by(Lower("name")))
    for a in qs:
        a.cover = (Track.objects.filter(artist=a).exclude(thumb="").first()
                   or Track.objects.filter(artist=a).select_related("album").first())
    return render(request, "music/artists.html", {"artists": qs})


@login_required
def artist_detail(request, pk):
    artist = get_object_or_404(Artist, pk=pk, owner=request.user)
    qs = (artist.tracks.select_related("artist", "album")
          .order_by(Lower("album__title"), "track_number", Lower("title")))
    ctx = _track_ctx(request.user, qs)
    albums_qs = (Album.objects.filter(owner=request.user).filter(Q(artist=artist) | Q(tracks__artist=artist))
                 .distinct().annotate(n=Count("tracks")))
    genres = {t.genre for t in ctx["tracks"] if t.genre}
    related = Track.objects.filter(owner=request.user).exclude(artist=artist).select_related("artist", "album")
    related = (related.filter(genre__in=genres) if genres else related).order_by("?")[:8]
    related = attach_favs(request.user, related)
    ctx["tracks_json"] += [t.payload() for t in related]
    ctx.update(artist=artist, albums=albums_qs, related=related)
    return render(request, "music/artist_detail.html", ctx)


@login_required
def upload(request):
    return render(request, "music/upload.html", {"max_mb": settings.MAX_AUDIO_UPLOAD_MB})


@login_required
@require_POST
def api_upload(request):
    f, lrc = request.FILES.get("audio"), request.FILES.get("lyrics")
    if not f:
        return JsonResponse({"ok": False, "error": "No file received."}, status=400)
    try:
        track = importer.import_audio(request.user, f, lrc)
    except importer.AudioUploadError as exc:
        return JsonResponse({"ok": False, "error": str(exc)}, status=400)
    except Exception:
        log.exception("Upload failed")
        return JsonResponse({"ok": False, "error": "Could not read this file."}, status=500)
    track = Track.objects.select_related("artist", "album").get(pk=track.pk)
    return JsonResponse({"ok": True, "track": track.payload()})


@login_required
def track_edit(request, pk):
    track = get_object_or_404(Track.objects.select_related("artist", "album"), pk=pk, owner=request.user)
    initial = {"title": track.title, "artist": track.artist.name, "genre": track.genre,
               "album": track.album.title if track.album_id else "",
               "track_number": track.track_number, "year": track.year}
    form = TrackEditForm(request.POST or None, request.FILES or None, initial=initial)
    if request.method == "POST" and form.is_valid():
        d, error = form.cleaned_data, None
        text = None
        if d["lyrics"]:
            try:
                text = importer.clean_lyrics(d["lyrics"])
            except importer.AudioUploadError as exc:
                form.add_error("lyrics", str(exc))
                error = True
        if not error:
            old_album_id, old_artist_id = track.album_id, track.artist_id
            artist = importer._get_artist(request.user, d["artist"])
            track.title, track.artist, track.genre = d["title"], artist, d["genre"]
            track.track_number, track.year = d["track_number"], d["year"]
            track.album = importer.get_album(request.user, artist, d["album"], d["year"]) if d["album"] else None
            if text is not None:
                if track.lyrics:
                    track.lyrics.delete(save=False)
                track.lyrics.save("l.lrc", ContentFile(text.encode("utf-8")), save=False)
            elif d["remove_lyrics"] and track.lyrics:
                track.lyrics.delete(save=False)
            old_video, new_video = (track.video.name if track.video else None), None
            vfile = d.get("video")
            try:
                if vfile:                                          # replacement: store the NEW file first; the old one is KEPT in the library
                    info = vfile.video_info
                    visuals.ensure_asset(track)                    # (does nothing without a current video) the old file becomes an unassigned visual
                    track.video = None                             # never overwrite/delete the old file on assignment
                    track.video.save(f"v.{info.container}", vfile, save=False)
                    new_video = track.video.name
                    track.video_duration, track.video_width, track.video_height = info.duration, info.width, info.height
                    track.video_size = vfile.size
                elif d["remove_video"] and old_video:              # REMOVE FROM SONG: the file stays in the visuals library
                    visuals.ensure_asset(track)
                    track.video = None
                    track.video_duration = 0; track.video_width = track.video_height = 0; track.video_size = 0
                track.save()
                if new_video:
                    VisualAsset.objects.create(owner=request.user, file=new_video, original_name=(vfile.name or "")[:255], size=vfile.size,
                                               duration=track.video_duration, width=track.video_width, height=track.video_height)
            except Exception:                                      # failed replacement leaves the previous video untouched
                if new_video:
                    try:
                        track.video.storage.delete(new_video)
                    except Exception:
                        pass
                track.refresh_from_db()
                form.add_error("video", "The video could not be saved. Your previous video (if any) was kept.")
                return render(request, "music/track_edit.html", {"form": form, "track": track, "max_video_mb": settings.MAX_VIDEO_UPLOAD_MB})
            if old_album_id and old_album_id != track.album_id:
                Album.objects.filter(pk=old_album_id, tracks__isnull=True).delete()
            if old_artist_id != track.artist_id:
                Artist.objects.filter(pk=old_artist_id, tracks__isnull=True, albums__isnull=True).delete()
            messages.success(request, "Track updated.")
            return redirect("music:library")
    return render(request, "music/track_edit.html", {"form": form, "track": track, "max_video_mb": settings.MAX_VIDEO_UPLOAD_MB})


@login_required
@require_POST
def track_delete(request, pk):
    """REMOVE FROM LIBRARY: the song disappears from the library, playlists and favourites; NOTHING is deleted from disk
    (audio, artwork, lyrics and personal video stay in storage). Listening history keeps its snapshot of the song."""
    track = get_object_or_404(Track, pk=pk, owner=request.user)
    title = track.title
    visuals.ensure_asset(track)
    track._keep_files = True
    track.delete()
    messages.success(request, f"Removed “{title}” from your library. Its files were not deleted.")
    return redirect("music:library")


@login_required
@require_POST
def track_destroy(request, pk):
    """PERMANENTLY DELETE the music file (and the song's own artwork/lyrics). Needs an explicit confirmation field; the personal
    video is kept in the visuals library unless `delete_visual` is also ticked (and it is unshared)."""
    track = get_object_or_404(Track, pk=pk, owner=request.user)
    if request.POST.get("confirm") != "1":
        messages.error(request, "Nothing was deleted: the deletion was not confirmed.")
        return redirect("music:track_edit", pk=pk)
    title = track.title
    note = ""
    asset = visuals.ensure_asset(track)
    if asset and request.POST.get("delete_visual") == "1":
        if visuals.users_of(asset).exclude(pk=track.pk).exists():
            note = " Its personal video is used by other songs, so the video file was kept."
        else:
            visuals.delete_asset(asset, detach_others=True)      # the only user is this song: detach it and delete the file
    track.delete()                                   # the post_delete signal removes the unshared audio/artwork/lyrics files
    messages.success(request, f"Permanently deleted “{title}” and its music file.{note}")
    return redirect("music:library")


@login_required
def stream(request, pk):
    track = get_object_or_404(Track, pk=pk, owner=request.user)
    if not track.file:
        raise Http404
    storage = track.file.storage
    if storage.__class__.__name__ != "FileSystemStorage":      # object storage: expiring signed URL
        return redirect(track.file.url)
    try:
        size = track.file.size
    except OSError:
        raise Http404
    return range_response(request, track.file, size, track.format)


@login_required
def video_stream(request, pk):
    """Owner-only personal video with HTTP Range (seeking), like the audio stream."""
    track = get_object_or_404(Track, pk=pk, owner=request.user)
    if not track.video:
        raise Http404
    storage = track.video.storage
    ext = track.video.name.rsplit(".", 1)[-1].lower()
    if storage.__class__.__name__ != "FileSystemStorage":      # object storage: expiring signed URL
        return redirect(track.video.url)
    try:
        size = track.video.size
    except OSError:
        raise Http404
    return range_response(request, track.video, size, ext if ext in ("mp4", "webm") else "mp4")


@login_required
def artwork(request, kind, pk, size):
    model = {"track": Track, "album": Album}.get(kind)
    if model is None or size not in ("full", "thumb"):
        raise Http404
    obj = get_object_or_404(model, pk=pk, owner=request.user)
    field = obj.thumb if size == "thumb" else obj.artwork
    if not field:
        raise Http404
    try:
        resp = FileResponse(field.open("rb"), content_type="image/jpeg")
    except OSError:
        raise Http404
    resp["Cache-Control"] = "private, max-age=604800, immutable"
    return resp


@login_required
def api_tracks(request):
    """Recent tracks as player payloads. Lets the player start when its queue is empty."""
    qs = Track.objects.filter(owner=request.user).select_related("artist", "album").order_by("-created_at")[:500]
    return JsonResponse({"tracks": [t.payload() for t in attach_favs(request.user, qs)]})


@login_required
@require_POST
def api_queue_check(request):
    """Validate the ids of a queue restored from localStorage before the browser loads anything.

    A queue saved in an older session can name songs that were deleted, or songs whose audio file has gone. Each
    of those would fire one useless stream request (a 404) and stop playback. This answers with ids only — no
    titles, no paths — split three ways: valid (the file is readable), missing (the record exists but its file is
    gone) and unknown (no such track for this user: deleted, or never theirs). The client drops the bad ones."""
    try:
        payload = json.loads(request.body or b"{}")
    except (TypeError, ValueError):
        return JsonResponse({"error": "Invalid JSON."}, status=400)
    raw = payload.get("ids") if isinstance(payload, dict) else None
    if not isinstance(raw, list):
        return JsonResponse({"error": "ids must be a list."}, status=400)
    # Only positive integers are meaningful ids; the list is deduplicated and bounded so one stale queue cannot
    # turn into an unbounded amount of storage work.
    ids = list(dict.fromkeys(
        v for v in raw if isinstance(v, int) and not isinstance(v, bool) and 0 < v
    ))[:500]
    tracks = Track.objects.filter(owner=request.user, pk__in=ids).only("id", "file")
    found = {t.pk: t for t in tracks}
    valid, missing, unknown = [], [], []
    for pk in ids:
        track = found.get(pk)
        if track is None or not track.file:
            unknown.append(pk)
            continue
        try:
            readable = track.file.storage.exists(track.file.name)
        except (OSError, ValueError):
            readable = False
        (valid if readable else missing).append(pk)
    return JsonResponse({"valid": valid, "missing": missing, "unknown": unknown})


@login_required
def api_lyrics(request, pk):
    """Lyrics for one track; the source is chosen by resolver.resolve() in the documented priority order.
    state: ok | none | error (error = LRCLIB unreachable and nothing else available; the client retries next play)."""
    track = get_object_or_404(Track.objects.select_related("artist", "album"), pk=pk, owner=request.user)
    return JsonResponse(resolver.resolve(track))


# ------------------------------------------------------------------ Visuals library (manage / replace / remove / delete)
def _asset_json(a, users=None):
    users = list(users_of(a)) if users is None else users
    return {"id": a.pk, "name": a.original_name, "kind": a.kind, "summary": a.summary, "url": reverse("music:visual_file", args=[a.pk]),
            "songs": [{"id": t.pk, "title": t.title} for t in users]}


def users_of(a):
    return visuals.users_of(a)


@login_required
def visuals_page(request):
    tracks = list(Track.objects.filter(owner=request.user).select_related("artist", "album").order_by("title"))
    for t in tracks:
        if t.video:
            visuals.ensure_asset(t)                           # videos attached before the library existed
    assets = list(VisualAsset.objects.filter(owner=request.user))
    by_name = {a.file.name: a for a in assets}
    assigned = [(t, by_name.get(t.video.name)) for t in tracks if t.video]
    used = {a.pk for _, a in assigned if a}
    free = [a for a in assets if a.pk not in used]
    shared = {a.pk: sum(1 for t, x in assigned if x and x.pk == a.pk) for _, a in assigned if a}
    return render(request, "music/visuals.html", {
        "assigned": [(t, a, shared.get(a.pk, 1) > 1, [x.title for x, y in assigned if y and y.pk == a.pk and x.pk != t.pk]) for t, a in assigned],
        "free": free, "tracks": tracks, "max_video_mb": settings.MAX_VIDEO_UPLOAD_MB})


@login_required
def visual_file(request, pk):
    a = get_object_or_404(VisualAsset, pk=pk, owner=request.user)
    ext = a.file.name.rsplit(".", 1)[-1].lower()
    if a.file.storage.__class__.__name__ != "FileSystemStorage":
        return redirect(a.file.url)
    try:
        size = a.file.size
    except OSError:
        raise Http404
    return range_response(request, a.file, size, ext if ext in ("mp4", "webm") else "mp4")


def _ok(**kw):
    return JsonResponse({"ok": True, **kw})


def _err(msg, status=400, **kw):
    return JsonResponse({"ok": False, "error": msg, **kw}, status=status)


@login_required
@require_POST
def visual_replace(request, pk):
    """Upload a replacement (or first) video for one song. The previous file is KEPT in the library, never deleted here."""
    track = get_object_or_404(Track, pk=pk, owner=request.user)
    f = request.FILES.get("video")
    if not f:
        return _err("Choose a video first.")
    try:
        info = videoinfo.inspect(f)
    except videoinfo.VideoError as exc:
        return _err(str(exc))
    visuals.ensure_asset(track)
    holder = Track(owner=request.user)                        # to reuse the upload_to path generator
    name = None
    try:
        name = track.video.storage.save(video_path(holder, f"v.{info.container}"), f)
        asset = VisualAsset.objects.create(owner=request.user, file=name, original_name=(f.name or "")[:255], size=f.size,
                                           duration=info.duration, width=info.width, height=info.height)
        visuals.assign(track, asset)
    except Exception:
        if name:
            try:
                track.video.storage.delete(name)
            except Exception:
                pass
            VisualAsset.objects.filter(owner=request.user, file=name).delete()
        return _err("The video could not be saved. Nothing was changed.", 500)
    return _ok(asset=_asset_json(asset))


@login_required
@require_POST
def visual_remove(request, pk):
    track = get_object_or_404(Track, pk=pk, owner=request.user)
    if not track.video:
        return _err("This song has no personal video.", 404)
    a = visuals.detach(track)
    return _ok(asset=_asset_json(a))


@login_required
@require_POST
def visual_assign(request, pk):
    a = get_object_or_404(VisualAsset, pk=pk, owner=request.user)
    track = get_object_or_404(Track, pk=request.POST.get("track_id") or 0, owner=request.user)
    if not a.file.storage.exists(a.file.name):
        return _err("The file for this visual is missing from storage.", 410)
    visuals.assign(track, a)
    return _ok(asset=_asset_json(a))


@login_required
@require_POST
def visual_delete(request, pk):
    """PERMANENTLY delete a visual's file. Requires confirm=1. If other songs use it the answer is 409 listing them; the caller must
    send detach=1 (an explicit second decision) to detach those songs and delete anyway."""
    a = get_object_or_404(VisualAsset, pk=pk, owner=request.user)
    if request.POST.get("confirm") != "1":
        return _err("Deletion was not confirmed.")
    try:
        own = request.POST.get("track_id")
        affected = visuals.delete_asset(a, detach_others=request.POST.get("detach") == "1", own=int(own) if own and own.isdigit() else None)
    except visuals.SharedVisual as exc:
        return _err("Other songs still use this visual.", 409, songs=[t.title for t in exc.tracks])
    return _ok(detached=affected)
