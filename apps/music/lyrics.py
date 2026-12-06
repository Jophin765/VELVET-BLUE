"""LRC parsing. Returns {"synced": bool, "lines": [{"t": seconds|None, "text": str}]}."""
import re

_TS = re.compile(r"\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]")
_WORD = re.compile(r"<\d{1,3}:\d{1,2}(?:[.:]\d{1,3})?>")
_OFFSET = re.compile(r"^\[offset:\s*([+-]?\d+)\s*\]", re.I)
_META = re.compile(r"^\[[a-z#]+:[^\]]*\]\s*$", re.I)


def decode_lyrics(raw: bytes) -> str:
    for enc in ("utf-8-sig", "utf-16", "cp1252"):
        try:
            return raw.decode(enc)
        except (UnicodeDecodeError, UnicodeError):
            continue
    return raw.decode("latin-1", errors="replace")


def parse_lrc(text: str) -> dict:
    offset = 0.0
    timed, plain = [], []
    for raw in text.replace("\r\n", "\n").replace("\r", "\n").split("\n"):
        line = raw.strip()
        m = _OFFSET.match(line)
        if m:
            offset = int(m.group(1)) / 1000.0
            continue
        stamps = list(_TS.finditer(line))
        if not stamps:
            if line and not _META.match(line):
                plain.append(_WORD.sub("", line).strip())
            continue
        body = _WORD.sub("", _TS.sub("", line)).strip()
        for s in stamps:
            frac = float("0." + s.group(3)) if s.group(3) else 0.0
            t = int(s.group(1)) * 60 + int(s.group(2)) + frac
            timed.append({"t": t, "text": body})
    if timed:
        for item in timed:
            item["t"] = round(max(0.0, item["t"] - offset), 3)
        timed.sort(key=lambda i: i["t"])
        return {"synced": True, "lines": timed}
    return {"synced": False, "lines": [{"t": None, "text": t} for t in plain]}
