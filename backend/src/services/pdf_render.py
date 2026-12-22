"""What a PDF being rendered may load.

Documents are built from tenant-supplied text, so a stray tag in one must not be able
to pull a server file or an internal URL into the PDF. Everything a template legitimately
embeds (logos, QR codes) is already a data: URI, so nothing else is ever fetched.
"""

import re


def safe_url_fetcher(url: str, *args, **kwargs):
    if url.startswith("data:"):
        from weasyprint.urls import default_url_fetcher

        return default_url_fetcher(url, *args, **kwargs)
    raise ValueError("PDF rendering only loads data: URLs")


_DANGEROUS_TAGS_RE = re.compile(
    r"<\s*/?\s*(script|iframe|object|embed|applet|meta|base|link)\b[^>]*>",
    re.IGNORECASE,
)
_EVENT_HANDLER_RE = re.compile(r"\bon[a-z]+\s*=\s*(\"[^\"]*\"|'[^']*'|[^\s>]+)", re.IGNORECASE)
_EXTERNAL_URL_RE = re.compile(r"(javascript:|vbscript:|https?://)", re.IGNORECASE)


def sanitize_untrusted_html(raw: str | None) -> str:
    """Strip executable tags, inline event handlers, and external URLs from untrusted HTML/SVG."""
    if not raw:
        return ""
    cleaned = _DANGEROUS_TAGS_RE.sub("", raw)
    cleaned = _EVENT_HANDLER_RE.sub("", cleaned)
    cleaned = _EXTERNAL_URL_RE.sub("#blocked:", cleaned)
    return cleaned
