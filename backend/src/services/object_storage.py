"""S3-compatible object storage helper for Cloudflare R2, Backblaze B2, and tenant BYO R2."""

from __future__ import annotations

import base64
from dataclasses import dataclass
import json
from urllib.parse import urlparse

from src.core.config import settings
from src.core.security import decrypt_value, encrypt_value


@dataclass
class StorageConfig:
    endpoint_url: str
    bucket_name: str
    access_key_id: str
    secret_access_key: str
    region: str = "auto"


def parse_storage_config(raw_json: str) -> StorageConfig:
    data = json.loads(raw_json)
    return StorageConfig(
        endpoint_url=str(data["endpoint_url"]).strip().rstrip("/"),
        bucket_name=str(data["bucket_name"]).strip(),
        access_key_id=str(data["access_key_id"]).strip(),
        secret_access_key=str(data["secret_access_key"]).strip(),
        region=str(data.get("region") or "auto").strip(),
    )


def get_default_platform_storage_config() -> StorageConfig | None:
    if not (settings.S3_ENDPOINT_URL and settings.S3_BUCKET and settings.S3_ACCESS_KEY_ID and settings.S3_SECRET_ACCESS_KEY):
        return None
    return StorageConfig(
        endpoint_url=settings.S3_ENDPOINT_URL.strip().rstrip("/"),
        bucket_name=settings.S3_BUCKET.strip(),
        access_key_id=settings.S3_ACCESS_KEY_ID.strip(),
        secret_access_key=settings.S3_SECRET_ACCESS_KEY.strip(),
        region=(settings.S3_REGION or "auto").strip(),
    )


def get_effective_storage_config(company) -> StorageConfig | None:
    if getattr(company, "storage_mode", "shared") == "byo" and getattr(company, "custom_storage_config_enc", None):
        return parse_storage_config(decrypt_value(company.custom_storage_config_enc))
    return get_default_platform_storage_config()


def _s3_client(cfg: StorageConfig):
    import boto3  # type: ignore[import-not-found]
    from botocore.config import Config  # type: ignore[import-not-found]

    parsed = urlparse(cfg.endpoint_url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("Storage endpoint URL must start with https:// or http://")
    return boto3.client(
        "s3",
        endpoint_url=cfg.endpoint_url,
        aws_access_key_id=cfg.access_key_id,
        aws_secret_access_key=cfg.secret_access_key,
        region_name=cfg.region or "auto",
        config=Config(signature_version="s3v4", s3={"addressing_style": "path"}),
    )


def test_storage_connection(cfg: StorageConfig) -> dict[str, object]:
    parsed = urlparse(cfg.endpoint_url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise ValueError("Invalid endpoint URL")
    if not cfg.bucket_name or not cfg.access_key_id or not cfg.secret_access_key:
        raise ValueError("Bucket name, access key, and secret key are required")
    try:
        client = _s3_client(cfg)
        client.head_bucket(Bucket=cfg.bucket_name)
        return {"ok": True, "bucket": cfg.bucket_name, "endpoint": cfg.endpoint_url}
    except ImportError as exc:
        raise RuntimeError("boto3 is required for live S3/R2/B2 connections") from exc


def put_object(cfg: StorageConfig, key: str, data: bytes, content_type: str = "application/octet-stream") -> None:
    client = _s3_client(cfg)
    client.put_object(Bucket=cfg.bucket_name, Key=key, Body=data, ContentType=content_type)


def delete_object(cfg: StorageConfig, key: str) -> None:
    client = _s3_client(cfg)
    client.delete_object(Bucket=cfg.bucket_name, Key=key)


def migrate_and_clean_company_storage(
    company,
    target_cfg: StorageConfig,
    source_cfg: StorageConfig | None = None,
) -> dict[str, int]:
    """Transfer company assets (logo, signature, and any shared bucket objects) to BYO R2 and clean source."""
    transferred = 0
    cleaned = 0

    # 1. Migrate inline DB logo & signature blobs to BYO R2 if present
    if getattr(company, "logo_data", None):
        raw_logo = base64.b64decode(company.logo_data)
        put_object(
            target_cfg,
            f"companies/{company.id}/logo",
            raw_logo,
            getattr(company, "logo_mime_type", None) or "image/png",
        )
        transferred += 1

    if getattr(company, "signature_data", None):
        raw_sig = base64.b64decode(company.signature_data)
        put_object(
            target_cfg,
            f"companies/{company.id}/signature",
            raw_sig,
            getattr(company, "signature_mime_type", None) or "image/png",
        )
        transferred += 1

    # 2. If a shared platform S3/R2 bucket is configured, copy & delete all prefix objects
    if source_cfg is not None:
        src = _s3_client(source_cfg)
        dst = _s3_client(target_cfg)
        prefix = f"companies/{company.id}/"
        paginator = src.get_paginator("list_objects_v2")
        keys_to_delete: list[dict[str, str]] = []
        for page in paginator.paginate(Bucket=source_cfg.bucket_name, Prefix=prefix):
            for obj in page.get("Contents") or []:
                key = obj["Key"]
                body = src.get_object(Bucket=source_cfg.bucket_name, Key=key)["Body"].read()
                dst.put_object(Bucket=target_cfg.bucket_name, Key=key, Body=body)
                transferred += 1
                keys_to_delete.append({"Key": key})
        if keys_to_delete:
            src.delete_objects(Bucket=source_cfg.bucket_name, Delete={"Objects": keys_to_delete})
            cleaned += len(keys_to_delete)

    return {"transferred": transferred, "cleaned": cleaned}


def encrypt_storage_config(cfg: StorageConfig) -> str:
    return encrypt_value(
        json.dumps(
            {
                "endpoint_url": cfg.endpoint_url,
                "bucket_name": cfg.bucket_name,
                "access_key_id": cfg.access_key_id,
                "secret_access_key": cfg.secret_access_key,
                "region": cfg.region,
            }
        )
    )
