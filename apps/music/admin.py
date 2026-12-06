from django.contrib import admin

from .models import Album, Artist, Track

admin.site.register(Artist)
admin.site.register(Album)


@admin.register(Track)
class TrackAdmin(admin.ModelAdmin):
    list_display = ("title", "artist", "album", "owner", "format", "created_at")
    list_filter = ("format",)
    search_fields = ("title", "artist__name")
    readonly_fields = ("sha256", "file_size")
