"""Proxy-safe bounded in-memory rate limiter (prevents OOM under IP spoofing)."""

import time

from fastapi import HTTPException, Request

MAX_KEYS = 2000


def client_ip(request: Request) -> str:
    """Use the rightmost X-Forwarded-For hop added by our proxy, or the direct peer."""
    xff = request.headers.get("x-forwarded-for", "")
    if xff.strip():
        return xff.split(",")[-1].strip()
    return request.client.host if request.client else "?"


class RateLimiter:
    def __init__(
        self, limit: int, window_seconds: int, message: str = "ทำรายการบ่อยเกินไป ลองใหม่ภายหลัง"
    ):
        self.limit = limit
        self.window = window_seconds
        self.message = message
        self._hits: dict[str, list[float]] = {}

    def check(self, key: str, now: float | None = None) -> None:
        t = time.monotonic() if now is None else now
        hits = [x for x in self._hits.pop(key, []) if t - x < self.window]
        if len(hits) >= self.limit:
            self._hits[key] = hits
            raise HTTPException(429, self.message)
        hits.append(t)
        self._hits[key] = hits
        if len(self._hits) > MAX_KEYS:
            self._hits.pop(next(iter(self._hits)))

    def hit_count(self, key: str, now: float | None = None) -> int:
        t = time.monotonic() if now is None else now
        hits = [x for x in self._hits.get(key, []) if t - x < self.window]
        if hits:
            self._hits[key] = hits
        else:
            self._hits.pop(key, None)
        return len(hits)

    def record(self, key: str, now: float | None = None) -> None:
        t = time.monotonic() if now is None else now
        hits = [x for x in self._hits.pop(key, []) if t - x < self.window]
        hits.append(t)
        self._hits[key] = hits
        if len(self._hits) > MAX_KEYS:
            self._hits.pop(next(iter(self._hits)))

    def clear(self, key: str) -> None:
        self._hits.pop(key, None)
