from django.conf import settings
from django.core.validators import MaxValueValidator
from django.db import models


class UserSettings(models.Model):
    THEMES = [("velvet", "Velvet Blue"), ("midnight", "Midnight"), ("turquoise", "Turquoise")]
    INTENSITY = [("off", "Off"), ("low", "Low"), ("normal", "Normal"), ("high", "High")]
    MOTION = [("system", "Follow my system setting"), ("on", "Always reduce motion"),
              ("off", "Never reduce motion")]
    VIZ = [("bars", "Bars"), ("wave", "Waveform"), ("mirror", "Mirror")]

    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE,
                                related_name="ui_settings")
    theme = models.CharField(max_length=12, choices=THEMES, default="velvet")
    animation_intensity = models.CharField(max_length=8, choices=INTENSITY, default="normal")
    reduced_motion = models.CharField(max_length=8, choices=MOTION, default="system")
    default_volume = models.PositiveSmallIntegerField(default=70, validators=[MaxValueValidator(100)])
    visualizer_style = models.CharField(max_length=8, choices=VIZ, default="bars")
    show_intro = models.BooleanField(default=True, help_text="Play the short VELVET BLUE opening once per session.")

    def __str__(self):
        return f"Settings for {self.user}"


def get_settings(user):
    obj, _ = UserSettings.objects.get_or_create(user=user)
    return obj


PRESET_AVATARS = [("velvet", "Velvet Key"), ("moon", "Midnight Moon"), ("hourglass", "Hourglass"), ("butterfly", "Butterfly"), ("mask", "Masquerade"), ("compass", "Compass")]


def avatar_path(instance, filename):
    import uuid
    return f"avatars/{instance.user_id}/{uuid.uuid4().hex}.webp"


class Profile(models.Model):
    """Per-account personalisation. The picture is a file on the media storage (re-encoded WebP), never bytes in SQLite."""
    user = models.OneToOneField(settings.AUTH_USER_MODEL, on_delete=models.CASCADE, related_name="profile")
    display_name = models.CharField(max_length=60, blank=True)
    bio = models.CharField(max_length=280, blank=True)
    avatar_preset = models.CharField(max_length=20, default="velvet")
    avatar_image = models.FileField(upload_to=avatar_path, blank=True)
    avatar_mode = models.CharField(max_length=8, default="preset", choices=[("preset", "Preset"), ("custom", "Custom picture")])
    updated_at = models.DateTimeField(auto_now=True)

    def __str__(self):
        return self.name

    @property
    def name(self):
        return self.display_name or self.user.get_username()

    @property
    def avatar_url(self):
        from django.templatetags.static import static
        from django.urls import reverse
        if self.avatar_mode == "custom" and self.avatar_image:
            return reverse("profile:avatar") + "?v=" + self.avatar_image.name.rsplit("/", 1)[-1][:10]
        key = self.avatar_preset if self.avatar_preset in dict(PRESET_AVATARS) else "velvet"
        return static(f"img/avatars/{key}.svg")


def get_profile(user):
    return Profile.objects.get_or_create(user=user)[0]
