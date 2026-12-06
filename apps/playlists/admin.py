from django.contrib import admin

from .models import Favourite, PlaybackHistory, Playlist, PlaylistTrack

for m in (Playlist, PlaylistTrack, Favourite, PlaybackHistory):
    admin.site.register(m)
