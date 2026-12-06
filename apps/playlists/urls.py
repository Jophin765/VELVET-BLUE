from django.urls import path

from . import views

app_name = "playlists"
urlpatterns = [
    path("", views.playlist_list, name="list"),
    path("create/", views.create, name="create"),
    path("<int:pk>/", views.detail, name="detail"),
    path("<int:pk>/rename/", views.rename, name="rename"),
    path("<int:pk>/delete/", views.delete, name="delete"),
    path("<int:pk>/add/", views.add, name="add"),
    path("<int:pk>/remove/", views.remove, name="remove"),
    path("<int:pk>/reorder/", views.reorder, name="reorder"),
    path("api/list/", views.api_list, name="api_list"),
    path("api/create/", views.api_create, name="api_create"),
    path("api/favourite/<int:track_id>/", views.favourite, name="favourite"),
    path("api/history/", views.history, name="history"),
]
