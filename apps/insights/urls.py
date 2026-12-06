from django.urls import path

from . import views

app_name = "insights"
urlpatterns = [
    path("history/", views.history_page, name="history"),
    path("statistics/", views.stats_page, name="stats"),
    path("api/listening/start/", views.session_start, name="session_start"),
    path("api/listening/update/", views.session_update, name="session_update"),
    path("api/history/", views.api_history, name="api_history"),
    path("api/history/clear/", views.api_history_clear, name="api_history_clear"),
    path("api/history/<str:uid>/delete/", views.api_history_delete, name="api_history_delete"),
    path("api/stats/", views.api_stats, name="api_stats"),
]
