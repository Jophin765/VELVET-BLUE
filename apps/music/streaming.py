"""Authenticated audio streaming with HTTP Range support (needed for seeking)."""
import re

from django.http import HttpResponse, StreamingHttpResponse

CONTENT_TYPES = {"mp3": "audio/mpeg", "wav": "audio/wav", "flac": "audio/flac",
                 "m4a": "audio/mp4", "ogg": "audio/ogg",
                 "mp4": "video/mp4", "webm": "video/webm"}
CHUNK = 64 * 1024
_RANGE = re.compile(r"^bytes=(\d*)-(\d*)$")


def _iter(fieldfile, start, length):
    fieldfile.open("rb")
    try:
        fieldfile.seek(start)
        left = length
        while left > 0:
            data = fieldfile.read(min(CHUNK, left))
            if not data:
                break
            left -= len(data)
            yield data
    finally:
        fieldfile.close()


def range_response(request, fieldfile, size, fmt):
    ctype = CONTENT_TYPES.get(fmt, "application/octet-stream")
    header = request.headers.get("Range")
    start, end, status = 0, size - 1, 200
    if header:
        m = _RANGE.match(header.strip())
        if not m or (m.group(1) == "" and m.group(2) == ""):
            return _unsatisfiable(size)
        if m.group(1) == "":                       # suffix: last N bytes
            n = int(m.group(2))
            start, end = max(size - n, 0), size - 1
        else:
            start = int(m.group(1))
            end = int(m.group(2)) if m.group(2) else size - 1
            end = min(end, size - 1)
        if start >= size or start > end:
            return _unsatisfiable(size)
        status = 206
    length = end - start + 1
    resp = StreamingHttpResponse(_iter(fieldfile, start, length), status=status, content_type=ctype)
    resp["Content-Length"] = str(length)
    resp["Accept-Ranges"] = "bytes"
    resp["Cache-Control"] = "private, max-age=3600"
    resp["X-Content-Type-Options"] = "nosniff"
    if status == 206:
        resp["Content-Range"] = f"bytes {start}-{end}/{size}"
    return resp


def _unsatisfiable(size):
    resp = HttpResponse(status=416)
    resp["Content-Range"] = f"bytes */{size}"
    return resp
