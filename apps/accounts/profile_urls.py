from django.urls import path

from . import profile_views as v

app_name = "profile"
urlpatterns = [
    path("", v.index, name="index"),
    path("save/", v.update, name="update"),
    path("avatar/", v.avatar, name="avatar"),
]
