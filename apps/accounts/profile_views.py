from django.conf import settings
from django.contrib import messages
from django.contrib.auth.decorators import login_required
from django.http import FileResponse, Http404
from django.shortcuts import redirect, render
from django.views.decorators.http import require_GET, require_POST

from apps.insights import stats

from . import avatar as avatar_lib
from .models import PRESET_AVATARS, get_profile


@login_required
def index(request):
    prof = get_profile(request.user)
    data = stats.compute(request.user, "all", request.GET.get("tz"))
    return render(request, "accounts/profile.html", {
        "prof": prof, "presets": PRESET_AVATARS, "summary": data, "joined": request.user.date_joined,
        "max_bio": settings.MAX_BIO_CHARS, "max_avatar_mb": settings.MAX_AVATAR_MB, "has_custom": bool(prof.avatar_image)})


def _drop(fieldfile):
    try:
        if fieldfile and fieldfile.name:
            fieldfile.storage.delete(fieldfile.name)
    except Exception:                                  # a missing/locked file must never block saving the profile
        pass


@login_required
@require_POST
def update(request):
    prof = get_profile(request.user)
    errors = []
    name = (request.POST.get("display_name") or "").strip()
    bio = (request.POST.get("bio") or "").strip()
    if len(name) > 60:
        errors.append("The display name can be at most 60 characters.")
    if len(bio) > settings.MAX_BIO_CHARS:
        errors.append(f"The bio can be at most {settings.MAX_BIO_CHARS} characters.")
    choice = request.POST.get("avatar_choice") or ""
    upload = request.FILES.get("avatar_file")
    new_file = None
    if upload:
        try:
            new_file = avatar_lib.process(upload)          # validated + re-encoded BEFORE anything is changed
        except avatar_lib.AvatarError as exc:
            errors.append(str(exc))
    if errors:
        for e in errors:
            messages.error(request, e)
        return redirect("profile:index")
    old = prof.avatar_image if prof.avatar_image else None
    old_name = old.name if old else None
    prof.display_name, prof.bio = name, bio
    if request.POST.get("remove_avatar"):                 # restore the default avatar
        prof.avatar_mode, prof.avatar_preset = "preset", "velvet"
        prof.avatar_image = None
    elif new_file:
        prof.avatar_image.save("avatar.webp", new_file, save=False)
        prof.avatar_mode = "custom"
    elif choice.startswith("preset:") and choice[7:] in dict(PRESET_AVATARS):
        prof.avatar_preset, prof.avatar_mode = choice[7:], "preset"
    elif choice == "custom" and prof.avatar_image:
        prof.avatar_mode = "custom"
    prof.save()
    if old_name and (request.POST.get("remove_avatar") or new_file) and old_name != (prof.avatar_image.name if prof.avatar_image else None):
        try:
            prof.avatar_image.storage.delete(old_name)     # old picture removed only after the new state is saved
        except Exception:
            pass
    messages.success(request, "Profile saved.")
    return redirect("profile:index")


@login_required
@require_GET
def avatar(request):
    prof = get_profile(request.user)
    if not prof.avatar_image:
        raise Http404
    try:
        fh = prof.avatar_image.open("rb")
    except (OSError, ValueError):
        raise Http404
    r = FileResponse(fh, content_type="image/webp")
    r["Cache-Control"] = "private, max-age=3600"
    r["X-Content-Type-Options"] = "nosniff"
    return r
