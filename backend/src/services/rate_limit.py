"""Redis-backed sliding-window rate limiter with in-memory fallback for local/test runs."""

from __future__ import annotations

from collections import defaultdict, deque
import time

from fastapi import HTTPException, Request

from src.core.config import settings

_MEMORY_BUCKETS: dict[str, deque[float]] = defaultdict(deque)
_REDIS_CLIENT = None


def _get_redis():
    global _REDIS_CLIENT
    url = (settings.REDIS_URL or "").strip()
    if not url:
        return None
    if _REDIS_CLIENT is None:
        try:
            import redis  # type: ignore[import-not-found]
            _REDIS_CLIENT = redis.from_url(url, decode_responses=True, socket_timeout=1.5)
        except Exception:
            return None
    return _REDIS_CLIENT


def enforce_rate_limit(request: Request, *, bucket: str, limit: int, window_seconds: int = 60) -> None:
    """Enforce a per-IP sliding-window rate limit with standardized namespaced Redis keys."""
    forwarded = request.headers.get("cf-connecting-ip") or request.headers.get("x-forwarded-for", "").split(",")[0].strip()
    ip = forwarded or (request.client.host if request.client else "unknown")
    env = (getattr(settings, "APP_ENV", None) or getattr(settings, "DEPLOYMENT_MODE", None) or "dev").strip().lower()
    key = f"app:{env}:rl:{bucket}:{ip}"
    now = time.time()

    def _too_many() -> HTTPException:
        return HTTPException(
            status_code=429,
            detail="Too many requests. Please slow down and try again.",
            headers={
                "Retry-After": str(window_seconds),
                "X-RateLimit-Limit": str(limit),
                "X-RateLimit-Remaining": "0",
            },
        )

    client = _get_redis()
    if client is not None:
        try:
            pipe = client.pipeline()
            pipe.zremrangebyscore(key, 0, now - window_seconds)
            pipe.zadd(key, {f"{now}": now})
            pipe.zcard(key)
            pipe.expire(key, window_seconds)
            _, _, count, _ = pipe.execute()
            if int(count) > limit:
                raise _too_many()
            return
        except HTTPException:
            raise
        except Exception:
            pass

    q = _MEMORY_BUCKETS[key]
    cutoff = now - window_seconds
    while q and q[0] < cutoff:
        q.popleft()
    if len(q) >= limit:
        raise _too_many()
    q.append(now)
