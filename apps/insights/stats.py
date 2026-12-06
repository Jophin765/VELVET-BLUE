"""All statistics are computed from stored ListeningSession rows (nothing is estimated or invented).

Time handling: every date/hour is in the viewer's time zone (browser's IANA zone, falling back to settings.TIME_ZONE).
A session's listened time is spread over the wall-clock interval [started_at, started_at + max(span, listened)] in
proportion to overlap, so a session that crosses midnight (or an hour boundary, or the edge of the selected range) is
split fairly between the days instead of being credited to one."""
from collections import defaultdict
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from django.conf import settings
from django.utils import timezone

from .models import ListeningSession

RANGES = ("today", "7d", "30d", "month", "year", "all")
UNKNOWN = "Unknown"


def min_ms():
    return int(settings.HISTORY_MIN_SECONDS * 1000)


def get_tz(name):
    try:
        return ZoneInfo(name) if name else ZoneInfo(settings.TIME_ZONE)
    except (ZoneInfoNotFoundError, ValueError, OSError):
        return ZoneInfo(settings.TIME_ZONE)


def counted(user):
    return ListeningSession.objects.filter(user=user, listened_ms__gte=min_ms())


def range_bounds(rng, tz, now, first=None):
    today = now.astimezone(tz).replace(hour=0, minute=0, second=0, microsecond=0)
    end = today + timedelta(days=1)
    if rng == "today":
        return today, end
    if rng == "7d":
        return today - timedelta(days=6), end
    if rng == "30d":
        return today - timedelta(days=29), end
    if rng == "month":
        return today.replace(day=1), end
    if rng == "year":
        return today.replace(month=1, day=1), end
    start = (first.astimezone(tz).replace(hour=0, minute=0, second=0, microsecond=0) if first else today)
    return start, end


def _interval(s):
    span = max((s.last_update - s.started_at).total_seconds(), 0)
    secs = max(span, s.listened_ms / 1000, 0.001)
    return s.started_at, s.started_at + timedelta(seconds=secs)


def _slices(s, start, end, tz, step):
    """Yield (bucket_start_local, ms) for the part of the session inside [start, end), split at local `step` boundaries."""
    a, b = _interval(s)
    total = (b - a).total_seconds()
    lo, hi = max(a, start), min(b, end)
    if hi <= lo:
        return
    cur = lo.astimezone(tz)
    while cur < hi:
        if step == "hour":
            nxt = (cur.replace(minute=0, second=0, microsecond=0) + timedelta(hours=1))
        else:
            nxt = (cur.replace(hour=0, minute=0, second=0, microsecond=0) + timedelta(days=1))
        nxt = nxt.astimezone(tz)
        seg_end = min(nxt, hi)
        frac = (seg_end - cur).total_seconds() / total
        key = cur.replace(minute=0, second=0, microsecond=0) if step == "hour" else cur.replace(hour=0, minute=0, second=0, microsecond=0)
        yield key, s.listened_ms * frac
        cur = seg_end


def _song_key(s):
    return ("t", s.track_id) if s.track_id else ("s", s.title.lower(), s.artist.lower())


def _is_play(s):
    """A 'song played': listened to the end, or at least 30 s, or at least half of it."""
    return s.completed or s.listened_ms >= 30000 or (s.duration_s and s.listened_ms / 1000 >= s.duration_s / 2)


def compute(user, rng="7d", tzname=None, now=None):
    if rng not in RANGES:
        rng = "7d"
    tz = get_tz(tzname)
    now = now or timezone.now()
    qs = counted(user)
    first = qs.order_by("started_at").values_list("started_at", flat=True).first()
    start, end = range_bounds(rng, tz, now, first)
    sessions = [s for s in qs.filter(last_update__gte=start - timedelta(days=2), started_at__lt=end)]
    sessions = [s for s in sessions if _interval(s)[1] > start]

    daily, hourly, per_session_ms = defaultdict(float), defaultdict(float), {}
    for s in sessions:
        got = 0.0
        for key, ms in _slices(s, start, end, tz, "day"):
            daily[key.date()] += ms; got += ms
        for key, ms in _slices(s, start, end, tz, "hour"):
            hourly[key.hour] += ms
        per_session_ms[s.pk] = got
    in_range = [s for s in sessions if per_session_ms.get(s.pk, 0) > 0]

    total_ms = sum(per_session_ms.values())
    days = []
    d = start.date()
    while d < end.date():
        days.append({"date": d.isoformat(), "ms": round(daily.get(d, 0))})
        d += timedelta(days=1)

    weekly, monthly = defaultdict(float), defaultdict(float)
    for day in days:
        dt = datetime.fromisoformat(day["date"]).date()
        weekly[dt - timedelta(days=dt.weekday())] += day["ms"]
        monthly[dt.replace(day=1)] += day["ms"]

    plays = [s for s in in_range if _is_play(s)]
    song_info, song_plays, song_ms, artist_plays, artist_ms, genre_ms, genre_plays = {}, defaultdict(int), defaultdict(float), defaultdict(int), defaultdict(float), defaultdict(float), defaultdict(int)
    for s in in_range:
        k = _song_key(s); ms = per_session_ms[s.pk]
        song_info.setdefault(k, (s.title, s.artist, s.track_id)); song_ms[k] += ms
        a = s.artist or UNKNOWN; artist_ms[a] += ms
        genre_ms[s.genre.strip() or UNKNOWN] += ms
    for s in plays:
        song_plays[_song_key(s)] += 1; artist_plays[s.artist or UNKNOWN] += 1; genre_plays[s.genre.strip() or UNKNOWN] += 1

    def top(plays_map, ms_map, n):
        keys = sorted(ms_map, key=lambda k: (-plays_map.get(k, 0), -ms_map[k]))
        return keys[:n]

    top_songs = [{"title": song_info[k][0], "artist": song_info[k][1], "track_id": song_info[k][2], "plays": song_plays.get(k, 0), "ms": round(song_ms[k])} for k in top(song_plays, song_ms, 8)]
    top_artists = [{"artist": k, "plays": artist_plays.get(k, 0), "ms": round(artist_ms[k])} for k in top(artist_plays, artist_ms, 8)]

    glist = sorted(genre_ms.items(), key=lambda kv: -kv[1])
    genres = []
    shown, rest = glist[:7], glist[7:]
    for name, ms in shown:
        genres.append({"genre": name, "ms": round(ms), "plays": genre_plays.get(name, 0), "pct": round(100 * ms / total_ms, 1) if total_ms else 0})
    if rest:
        ms = sum(m for _, m in rest)
        genres.append({"genre": "Other", "ms": round(ms), "plays": sum(genre_plays.get(n, 0) for n, _ in rest), "pct": round(100 * ms / total_ms, 1) if total_ms else 0,
                       "includes": [n for n, _ in rest]})

    longest = max(in_range, key=lambda s: s.listened_ms, default=None)
    # streaks are always computed from ALL counted sessions (a streak does not depend on the selected range)
    day_set = set()
    for s in counted(user):
        a, b = _interval(s)
        x = a.astimezone(tz).date()
        while x <= b.astimezone(tz).date():
            day_set.add(x); x += timedelta(days=1)
    best = run = 0
    prev = None
    for x in sorted(day_set):
        run = run + 1 if prev and (x - prev).days == 1 else 1
        best = max(best, run); prev = x
    cur, x = 0, now.astimezone(tz).date()
    if x not in day_set:
        x -= timedelta(days=1)
    while x in day_set:
        cur += 1; x -= timedelta(days=1)

    ndays = max(1, len(days))
    lifetime_ms = sum(counted(user).values_list("listened_ms", flat=True))
    return {
        "range": rng, "tz": getattr(tz, "key", str(tz)), "start": start.date().isoformat(), "end": (end - timedelta(days=1)).date().isoformat(),
        "empty": not in_range,
        "totals": {
            "ms": round(total_ms), "sessions": len(in_range), "songs_played": len(plays), "unique_songs": len({_song_key(s) for s in in_range}),
            "avg_daily_ms": round(total_ms / ndays), "days": ndays, "lifetime_ms": lifetime_ms,
        },
        "highlights": {
            "top_song": top_songs[0] if top_songs else None, "top_artist": top_artists[0] if top_artists else None,
            "top_genre": ({"genre": genres[0]["genre"], "ms": genres[0]["ms"], "pct": genres[0]["pct"]} if genres else None),
            "longest_session": ({"ms": longest.listened_ms, "title": longest.title, "artist": longest.artist, "at": longest.started_at.astimezone(tz).isoformat()} if longest else None),
            "longest_streak_days": best, "current_streak_days": cur,
        },
        "daily": days,
        "weekly": [{"week": k.isoformat(), "ms": round(v)} for k, v in sorted(weekly.items())],
        "monthly": [{"month": k.strftime("%Y-%m"), "ms": round(v)} for k, v in sorted(monthly.items())],
        "hourly": [round(hourly.get(h, 0)) for h in range(24)],
        "genres": genres, "top_songs": top_songs, "top_artists": top_artists,
    }
