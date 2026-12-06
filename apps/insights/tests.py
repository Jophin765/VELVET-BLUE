"""Listening history API + statistics maths. Statistics are checked against hand-made session records."""
from datetime import datetime, timedelta, timezone as dtz
from zoneinfo import ZoneInfo

from django.test import Client, override_settings
from django.urls import reverse
from django.utils import timezone

from apps.music.tests import Base
from . import stats
from .models import ListeningSession

UTC = dtz.utc


def mk(user, track=None, start=None, listened=60, title="Song", artist="Artist", genre="Pop", album="", duration=200, completed=False, span=None):
    start = start or timezone.now()
    s = ListeningSession.objects.create(uid=f"u{ListeningSession.objects.count()}-{start.timestamp()}", user=user, track=track, title=title, artist=artist,
                                        album=album, genre=genre, duration_s=duration, started_at=start, listened_ms=int(listened * 1000), completed=completed, finished=True)
    ListeningSession.objects.filter(pk=s.pk).update(last_update=start + timedelta(seconds=span if span is not None else listened))
    return ListeningSession.objects.get(pk=s.pk)


class SessionApiTests(Base):
    def setUp(self):
        super().setUp()
        self.t = self.add(title="Tracked", artist="Band")
        Track = type(self.t); Track.objects.filter(pk=self.t.pk).update(duration=100.0)
        self.t.refresh_from_db()

    def start(self, uid="s1", tid=None):
        return self.client.post(reverse("insights:session_start"), {"uid": uid, "track_id": tid or self.t.pk}, content_type="application/json")

    def update(self, uid="s1", **kw):
        import json
        return self.client.post(reverse("insights:session_update"), json.dumps({"uid": uid, **kw}), content_type="application/json")

    def test_start_snapshots_song_and_is_idempotent(self):
        self.assertTrue(self.start().json()["created"])
        self.assertFalse(self.start().json()["created"])
        self.assertEqual(ListeningSession.objects.count(), 1)           # a retried request never makes a duplicate
        s = ListeningSession.objects.get()
        self.assertEqual((s.title, s.artist, s.duration_s), ("Tracked", "Band", 100.0))

    def test_cannot_start_for_someone_elses_track_or_when_logged_out(self):
        self.client.logout(); self.client.login(username="jun", password="pw-12345-xyz")
        self.assertEqual(self.start().status_code, 400)
        self.client.logout()
        self.assertEqual(self.start().status_code, 302)

    def test_listened_time_only_grows_and_is_capped(self):
        self.start()
        s = ListeningSession.objects.get(); ListeningSession.objects.filter(pk=s.pk).update(started_at=timezone.now() - timedelta(seconds=60))
        self.update(listened_ms=20000)
        self.update(listened_ms=5000)                                    # stale / out-of-order request cannot shrink it
        self.assertEqual(ListeningSession.objects.get().listened_ms, 20000)
        self.update(listened_ms=10 ** 9)                                  # absurd value: capped by real elapsed time and song length
        self.assertLessEqual(ListeningSession.objects.get().listened_ms, 102000)
        self.update(listened_ms="garbage")                                # junk never raises
        self.assertEqual(self.update(listened_ms=-5).status_code, 200)

    def test_short_final_session_is_discarded_long_one_kept_and_completion_detected(self):
        self.start("short"); self.assertTrue(self.update("short", listened_ms=1200, final=1).json()["ok"])
        self.assertFalse(ListeningSession.objects.filter(uid="short").exists())
        self.start("long")
        ListeningSession.objects.filter(uid="long").update(started_at=timezone.now() - timedelta(seconds=120))
        r = self.update("long", listened_ms=95000, final=1).json()
        s = ListeningSession.objects.get(uid="long")
        self.assertTrue(r["kept"] and s.finished and s.completed)         # 95% of 100 s counts as completed
        self.start("part"); ListeningSession.objects.filter(uid="part").update(started_at=timezone.now() - timedelta(seconds=120))
        self.update("part", listened_ms=30000, final=1)
        self.assertFalse(ListeningSession.objects.get(uid="part").completed)

    def test_repeat_plays_are_separate_sessions(self):
        for u in ("a", "b"):
            self.start(u); ListeningSession.objects.filter(uid=u).update(started_at=timezone.now() - timedelta(seconds=60)); self.update(u, listened_ms=40000, final=1)
        self.assertEqual(ListeningSession.objects.filter(track=self.t).count(), 2)

    def test_other_users_session_cannot_be_updated(self):
        self.start(); self.client.logout(); self.client.login(username="jun", password="pw-12345-xyz")
        self.assertEqual(self.update(listened_ms=5000).status_code, 404)

    def test_csrf_is_enforced(self):
        c = Client(enforce_csrf_checks=True); c.login(username="aki", password="pw-12345-xyz")
        r = c.post(reverse("insights:session_start"), {"uid": "x", "track_id": self.t.pk})
        self.assertEqual(r.status_code, 403)

    def test_form_encoded_beacon_body_is_accepted(self):
        self.start()
        ListeningSession.objects.update(started_at=timezone.now() - timedelta(seconds=30))
        r = self.client.post(reverse("insights:session_update"), {"uid": "s1", "listened_ms": "9000", "final": "0"})
        self.assertEqual(r.json()["listened_ms"], 9000)

    def test_removed_track_leaves_history_intact(self):
        self.start(); ListeningSession.objects.update(started_at=timezone.now() - timedelta(seconds=60)); self.update(listened_ms=30000, final=1)
        self.client.post(reverse("music:track_delete", args=[self.t.pk]))
        s = ListeningSession.objects.get()
        self.assertIsNone(s.track); self.assertEqual((s.title, s.artist, s.listened_ms), ("Tracked", "Band", 30000))
        g = self.client.get(reverse("insights:api_history")).json()["groups"][0]["items"][0]
        self.assertEqual((g["title"], g["track"]), ("Tracked", None))


@override_settings(TIME_ZONE="UTC")
class StatsTests(Base):
    def at(self, y, mo, d, h=12, mi=0, tz=UTC):
        return datetime(y, mo, d, h, mi, tzinfo=tz)

    def test_empty_account_never_divides_by_zero(self):
        d = stats.compute(self.user, "7d", "UTC", now=self.at(2026, 6, 15))
        self.assertTrue(d["empty"]); self.assertEqual((d["totals"]["ms"], d["totals"]["sessions"], d["genres"], d["top_songs"]), (0, 0, [], []))
        self.assertIsNone(d["highlights"]["top_song"]); self.assertEqual(len(d["daily"]), 7)
        for r in stats.RANGES:
            stats.compute(self.user, r, "UTC", now=self.at(2026, 6, 15))
        self.assertEqual(self.client.get(reverse("insights:api_stats") + "?range=bogus").status_code, 200)

    def test_totals_and_highlights_match_the_records(self):
        now = self.at(2026, 6, 15, 18)
        mk(self.user, start=self.at(2026, 6, 15, 9), listened=600, title="One", artist="A", genre="Rock", completed=True)
        mk(self.user, start=self.at(2026, 6, 15, 10), listened=300, title="One", artist="A", genre="Rock", completed=True)
        mk(self.user, start=self.at(2026, 6, 14, 20), listened=1200, title="Two", artist="B", genre="Jazz", completed=True)
        mk(self.user, start=self.at(2026, 6, 14, 21), listened=2, title="Blip", artist="B", genre="Jazz")        # < 3 s: not counted
        d = stats.compute(self.user, "7d", "UTC", now=now)
        t, h = d["totals"], d["highlights"]
        self.assertEqual((t["ms"], t["sessions"], t["songs_played"], t["unique_songs"]), (2_100_000, 3, 3, 2))
        self.assertEqual(h["top_song"]["title"], "One"); self.assertEqual(h["top_song"]["plays"], 2)
        self.assertEqual(h["top_artist"]["artist"], "A")                         # 2 plays beats B's 1 play although B listened longer
        self.assertEqual(h["top_genre"]["genre"], "Jazz")                        # genre is by LISTENING TIME: 1200 s > 900 s
        self.assertEqual(h["longest_session"]["ms"], 1_200_000)
        self.assertEqual(t["avg_daily_ms"], round(2_100_000 / 7))
        days = {x["date"]: x["ms"] for x in d["daily"]}
        self.assertEqual((days["2026-06-15"], days["2026-06-14"], days["2026-06-13"]), (900_000, 1_200_000, 0))

    def test_ranges_today_week_month_year_all(self):
        now = self.at(2026, 6, 15, 18)
        for when, secs in ((self.at(2026, 6, 15, 8), 100), (self.at(2026, 6, 10, 8), 200), (self.at(2026, 5, 20, 8), 400), (self.at(2026, 2, 1, 8), 800), (self.at(2025, 12, 31, 8), 1600)):
            mk(self.user, start=when, listened=secs)
        got = {r: stats.compute(self.user, r, "UTC", now=now)["totals"]["ms"] // 1000 for r in stats.RANGES}
        self.assertEqual(got, {"today": 100, "7d": 300, "30d": 700, "month": 300, "year": 1500, "all": 3100})
        self.assertEqual(stats.compute(self.user, "30d", "UTC", now=now)["daily"][0]["date"], "2026-05-17")

    def test_session_crossing_midnight_is_split_between_days(self):
        # 23:50 -> 00:10 UTC, 20 minutes continuously: 10 minutes on each day
        mk(self.user, start=self.at(2026, 6, 14, 23, 50), listened=1200)
        d = stats.compute(self.user, "7d", "UTC", now=self.at(2026, 6, 15, 18))
        days = {x["date"]: x["ms"] for x in d["daily"]}
        self.assertEqual((days["2026-06-14"], days["2026-06-15"]), (600_000, 600_000))
        self.assertEqual(d["hourly"][23], 600_000); self.assertEqual(d["hourly"][0], 600_000)

    def test_timezone_changes_which_day_a_session_belongs_to(self):
        mk(self.user, start=self.at(2026, 6, 15, 2, 0), listened=600)             # 02:00 UTC = 19:00 on the 14th in Los Angeles
        now = self.at(2026, 6, 15, 18)
        utc = {x["date"]: x["ms"] for x in stats.compute(self.user, "7d", "UTC", now=now)["daily"]}
        la = {x["date"]: x["ms"] for x in stats.compute(self.user, "7d", "America/Los_Angeles", now=now)["daily"]}
        self.assertEqual((utc["2026-06-15"], utc["2026-06-14"]), (600_000, 0))
        self.assertEqual((la["2026-06-14"], la["2026-06-15"]), (600_000, 0))
        self.assertEqual(stats.compute(self.user, "7d", "Not/AZone", now=now)["tz"], "UTC")      # invalid zone falls back safely

    def test_genre_percentages_unknown_and_other_grouping(self):
        now = self.at(2026, 6, 15, 18)
        for i, g in enumerate(["G1", "G2", "G3", "G4", "G5", "G6", "G7", "G8", "G9"]):
            mk(self.user, start=self.at(2026, 6, 15, 1 + i), listened=100 + i * 10, genre=g, title=f"s{i}")
        mk(self.user, start=self.at(2026, 6, 15, 12), listened=500, genre="", title="nogenre")
        d = stats.compute(self.user, "today", "UTC", now=now)
        names = [g["genre"] for g in d["genres"]]
        self.assertEqual(names[0], "Unknown"); self.assertEqual(names[-1], "Other"); self.assertEqual(len(names), 8)     # 7 + Other
        self.assertAlmostEqual(sum(g["pct"] for g in d["genres"]), 100, delta=0.6)
        total = sum(g["ms"] for g in d["genres"]); self.assertEqual(total, d["totals"]["ms"])
        self.assertEqual(len(d["genres"][-1]["includes"]), 3)

    def test_streaks_use_consecutive_days_only(self):
        for day in (10, 11, 12, 14, 15):
            mk(self.user, start=self.at(2026, 6, day, 9), listened=60)
        h = stats.compute(self.user, "all", "UTC", now=self.at(2026, 6, 15, 18))["highlights"]
        self.assertEqual((h["longest_streak_days"], h["current_streak_days"]), (3, 2))

    def test_stats_are_per_user(self):
        mk(self.user, start=self.at(2026, 6, 15, 9), listened=100)
        other = type(self.user).objects.get(username="jun")
        self.assertEqual(stats.compute(other, "all", "UTC", now=self.at(2026, 6, 15, 18))["totals"]["ms"], 0)


class HistoryApiTests(Base):
    def setUp(self):
        super().setUp()
        now = timezone.now()
        mk(self.user, start=now - timedelta(hours=1), listened=100, title="Alpha", artist="Ann", genre="Rock", album="First")
        mk(self.user, start=now - timedelta(days=1, hours=2), listened=200, title="Beta", artist="Bob", genre="Jazz")
        mk(self.user, start=now - timedelta(days=9), listened=300, title="Gamma", artist="Ann", genre="")
        self.other = type(self.user).objects.get(username="jun")
        mk(self.other, start=now, listened=500, title="Secret", artist="Zed")

    def get(self, **q):
        return self.client.get(reverse("insights:api_history"), {"tz": "UTC", **q}).json()

    def test_groups_by_day_newest_first_and_never_shows_other_users(self):
        d = self.get()
        self.assertEqual(d["total"], 3)
        titles = [i["title"] for g in d["groups"] for i in g["items"]]
        self.assertEqual(titles, ["Alpha", "Beta", "Gamma"]); self.assertNotIn("Secret", titles)
        self.assertEqual(d["groups"][0]["items"][0]["listened_ms"], 100000)

    def test_search_artist_genre_and_date_filters(self):
        self.assertEqual(self.get(q="alp")["total"], 1)
        self.assertEqual(self.get(q="first")["total"], 1)                          # album is searched too
        self.assertEqual(self.get(artist="Ann")["total"], 2)
        self.assertEqual(self.get(genre="Unknown")["total"], 1)
        day = (timezone.now() - timedelta(days=1, hours=2)).date().isoformat()
        self.assertEqual(self.get(**{"from": day, "to": day})["total"], 1)
        self.assertEqual(self.get(q="zzz")["total"], 0)
        self.assertEqual(set(self.get()["artists"]), {"Ann", "Bob"})

    def test_delete_one_record_only_own(self):
        uid = ListeningSession.objects.get(title="Beta").uid
        self.assertEqual(self.client.post(reverse("insights:api_history_delete", args=[uid])).status_code, 200)
        self.assertEqual(self.get()["total"], 2)
        other_uid = ListeningSession.objects.get(title="Secret").uid
        self.assertEqual(self.client.post(reverse("insights:api_history_delete", args=[other_uid])).status_code, 404)
        self.assertTrue(ListeningSession.objects.filter(title="Secret").exists())

    def test_clear_requires_confirmation_and_only_clears_own(self):
        self.assertEqual(self.client.post(reverse("insights:api_history_clear"), {}).status_code, 400)
        self.assertEqual(self.get()["total"], 3)
        self.assertEqual(self.client.post(reverse("insights:api_history_clear"), {"confirm": "1"}).json()["deleted"], 3)
        self.assertEqual(self.get()["total"], 0)
        self.assertTrue(ListeningSession.objects.filter(title="Secret").exists())

    def test_pages_render_and_require_login(self):
        for name in ("insights:history", "insights:stats"):
            self.assertEqual(self.client.get(reverse(name)).status_code, 200)
        self.client.logout()
        self.assertEqual(self.client.get(reverse("insights:history")).status_code, 302)
        self.assertEqual(self.client.get(reverse("insights:api_stats")).status_code, 302)
