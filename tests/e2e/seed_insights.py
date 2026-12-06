"""Seeds 40 listening sessions (random days/genres) for the demo user's tracks so Statistics/History have something to show.
python manage.py shell -c "exec(open('tests/e2e/seed_insights.py').read())"   (the user 'demo' and a few tracks must exist)"""
import random
from datetime import timedelta

from django.contrib.auth import get_user_model
from django.utils import timezone

from apps.insights.models import ListeningSession
from apps.music.models import Track

u = get_user_model().objects.get(username="demo")
ListeningSession.objects.filter(user=u).delete()
ts = list(Track.objects.filter(owner=u)); genres = ["J-Pop", "Anime OST", "Classical", "Rock", ""]
random.seed(4); now = timezone.now()
for i in range(40):
    t = ts[i % len(ts)]; st = now - timedelta(days=random.randint(0, 38), hours=random.randint(0, 20), minutes=random.randint(0, 50)); ms = int(min(random.randint(20, 600), (t.duration or 600)) * 1000)
    s = ListeningSession.objects.create(uid=f"seed{i}", user=u, track=t, title=t.title, artist=t.artist.name, genre=genres[i % 5], duration_s=t.duration or 600, started_at=st, listened_ms=ms, completed=i % 3 == 0, finished=True)
    ListeningSession.objects.filter(pk=s.pk).update(last_update=st + timedelta(milliseconds=ms))
print(ListeningSession.objects.count(), "sessions seeded")
