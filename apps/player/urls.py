from django.urls import path

from . import views

app_name = "player"
urlpatterns = [
    path("", views.welcome, name="welcome"),
    path("home/", views.home, name="home"),
    path("settings/", views.settings_page, name="settings"),
    path("settings/cleanup/", views.cleanup, name="cleanup"),
    path("settings/retag/", views.retag_view, name="retag"),
    path("settings/purge/", views.purge, name="purge"),
    path("healthz/", views.healthz, name="healthz"),
]
