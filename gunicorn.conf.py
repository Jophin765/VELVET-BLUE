import multiprocessing
import os

bind = f"0.0.0.0:{os.environ.get('PORT', '8000')}"
workers = int(os.environ.get("WEB_CONCURRENCY", min(4, multiprocessing.cpu_count() * 2 + 1)))
threads = 4            # audio streaming holds a connection open; threads keep workers free
timeout = 120          # large uploads / slow clients
keepalive = 5
accesslog = "-"
errorlog = "-"
