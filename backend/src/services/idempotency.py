"""Two-tier Idempotency-Key framework using Redis atomic SET NX EX + in-memory fallback."""

from __future__ import annotations

import json
import threading
import time
from typing import Any

from fastapi import HTTPException, Request

from src.core.config import settings
from src.services.rate_limit import _get_redis

_MEM_LOCK = threading.Lock()
_MEM_INFLIGHT: dict[str, float] = {}
_MEM_CACHE: dict[str, tuple[float, int, Any]] = {}


def _ns_key(scope: str, idempotency_key: str) -> str:
    env = (getattr(settings, "APP_ENV", None) or getattr(settings, "DEPLOYMENT_MODE", None) or "dev").strip().lower()
    clean_key = "".join(ch for ch in idempotency_key if ch.isalnum() or ch in "-_:")[:128]
    return f"app:{env}:idemp:{scope}:{clean_key}"


def acquire_idempotency(
    request: Request | None,
    *,
    scope: str,
    lock_ttl: int = 120,
) -> tuple[str | None, Any | None]:
    """Check `Idempotency-Key` header.

    Returns ``(namespaced_key, cached_response_or_None)``.
    Raises 409 if an identical request is currently in-flight.
    """
    if request is None:
        return None, None
    raw_key = (request.headers.get("idempotency-key") or "").strip()
    if not raw_key:
        return None, None

    ns = _ns_key(scope, raw_key)
    lock_key = f"{ns}:lock"
    resp_key = f"{ns}:resp"

    client = _get_redis()
    if client is not None:
        try:
            cached = client.get(resp_key)
            if cached:
                payload = json.loads(cached)
                return ns, payload.get("body")
            acquired = client.set(lock_key, "1", nx=True, ex=lock_ttl)
            if not acquired:
                raise HTTPException(
                    status_code=409,
                    detail="Duplicate request in progress for this Idempotency-Key.",
                )
            return ns, None
        except HTTPException:
            raise
        except Exception:
            pass

    now = time.time()
    with _MEM_LOCK:
        # Evict expired entries
        expired_cache = [k for k, (exp, _, _) in _MEM_CACHE.items() if exp <= now]
        for k in expired_cache:
            _MEM_CACHE.pop(k, None)
        expired_locks = [k for k, exp in _MEM_INFLIGHT.items() if exp <= now]
        for k in expired_locks:
            _MEM_INFLIGHT.pop(k, None)

        if resp_key in _MEM_CACHE:
            return ns, _MEM_CACHE[resp_key][2]
        if lock_key in _MEM_INFLIGHT:
            raise HTTPException(
                status_code=409,
                detail="Duplicate request in progress for this Idempotency-Key.",
            )
        _MEM_INFLIGHT[lock_key] = now + lock_ttl
    return ns, None


def complete_idempotency(ns_key: str | None, body: Any, *, cache_ttl: int = 86400) -> None:
    if not ns_key:
        return
    lock_key = f"{ns_key}:lock"
    resp_key = f"{ns_key}:resp"

    client = _get_redis()
    if client is not None:
        try:
            pipe = client.pipeline()
            pipe.set(resp_key, json.dumps({"body": body}, default=str), ex=cache_ttl)
            pipe.delete(lock_key)
            pipe.execute()
            return
        except Exception:
            pass

    with _MEM_LOCK:
        _MEM_CACHE[resp_key] = (time.time() + cache_ttl, 200, body)
        _MEM_INFLIGHT.pop(lock_key, None)


def release_idempotency(ns_key: str | None) -> None:
    if not ns_key:
        return
    lock_key = f"{ns_key}:lock"
    client = _get_redis()
    if client is not None:
        try:
            client.delete(lock_key)
            return
        except Exception:
            pass
    with _MEM_LOCK:
        _MEM_INFLIGHT.pop(lock_key, None)
