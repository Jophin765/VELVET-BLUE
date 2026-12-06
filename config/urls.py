from django.contrib import admin
from django.urls import include, path

urlpatterns = [
    path("admin/", admin.site.urls),
    path("accounts/", include("apps.accounts.urls")),
    path("profile/", include("apps.accounts.profile_urls")),
    path("library/", include("apps.music.urls")),
    path("playlists/", include("apps.playlists.urls")),
    path("", include("apps.insights.urls")),
    path("", include("apps.player.urls")),
]
# Media is intentionally NOT exposed through MEDIA_URL. Audio, artwork and lyrics are served
# by authenticated views that check ownership (apps/music/views.py).
