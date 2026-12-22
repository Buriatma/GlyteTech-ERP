"""Background job queue with Redis list/ARQ support and ThreadPool fallback."""

from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
import json
import logging
from typing import Callable

from src.core.config import settings

logger = logging.getLogger(__name__)
_EXECUTOR = ThreadPoolExecutor(max_workers=4, thread_name_prefix="glyte-worker")


def enqueue_background_job(job_name: str, payload: dict[str, object], local_fn: Callable[[], None] | None = None) -> str:
    """Push a job to Redis queue when REDIS_URL is set, else run asynchronously in local worker pool."""
    url = (settings.REDIS_URL or "").strip()
    if url:
        try:
            import redis  # type: ignore[import-not-found]
            client = redis.from_url(url, decode_responses=True, socket_timeout=1.5)
            client.rpush("glytetech:jobs", json.dumps({"job": job_name, "payload": payload}))
            return "queued_redis"
        except Exception as exc:
            logger.debug("Redis enqueue failed, falling back to local executor: %s", exc)

    if local_fn is not None:
        _EXECUTOR.submit(local_fn)
        return "queued_local"
    return "noop"
