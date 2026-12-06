from django.urls import path

from . import views

app_name = "music"
urlpatterns = [
    path("", views.library, name="library"),
    path("favourites/", views.favourites, name="favourites"),
    path("albums/", views.albums, name="albums"),
    path("albums/<int:pk>/", views.album_detail, name="album_detail"),
    path("artists/", views.artists, name="artists"),
    path("artists/<int:pk>/", views.artist_detail, name="artist_detail"),
    path("upload/", views.upload, name="upload"),
    path("api/upload/", views.api_upload, name="api_upload"),
    path("tracks/<int:pk>/edit/", views.track_edit, name="track_edit"),
    path("tracks/<int:pk>/delete/", views.track_delete, name="track_delete"),
    path("stream/<int:pk>/", views.stream, name="stream"),
    path("video/<int:pk>/", views.video_stream, name="video"),
    path("tracks/<int:pk>/destroy/", views.track_destroy, name="track_destroy"),
    path("visuals/", views.visuals_page, name="visuals"),
    path("visuals/<int:pk>/file/", views.visual_file, name="visual_file"),
    path("visuals/track/<int:pk>/replace/", views.visual_replace, name="visual_replace"),
    path("visuals/track/<int:pk>/remove/", views.visual_remove, name="visual_remove"),
    path("visuals/<int:pk>/assign/", views.visual_assign, name="visual_assign"),
    path("visuals/<int:pk>/delete/", views.visual_delete, name="visual_delete"),
    path("art/<str:kind>/<int:pk>/<str:size>/", views.artwork, name="artwork"),
    path("api/tracks/", views.api_tracks, name="api_tracks"),
    path("api/queue-check/", views.api_queue_check, name="api_queue_check"),
    path("api/lyrics/<int:pk>/", views.api_lyrics, name="api_lyrics"),
]
