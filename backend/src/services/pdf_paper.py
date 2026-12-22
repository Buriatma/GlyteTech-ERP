"""Paper sizes a PDF can be laid out for, and the one place PDFs are rendered.

A4 and A5 are cut sheets: the template sets the page size with ``page_css`` and
WeasyPrint paginates as usual. A thermal roll has no page length, so a thermal
document is laid out on a very tall page, measured, and laid out again at exactly
the height its content needs. Each copy becomes one page, and the printer cuts
between pages.
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Literal, get_args

if TYPE_CHECKING:
    import weasyprint

from src.services.pdf_render import safe_url_fetcher

Paper = Literal["a4", "a5", "thermal80", "thermal58"]
# Reports are wide tables; on a thermal roll they would be unreadable.
ReportPaper = Literal["a4", "a5"]

PAPERS: tuple[str, ...] = get_args(Paper)
REPORT_PAPERS: tuple[str, ...] = get_args(ReportPaper)
DEFAULT_PAPER: Paper = "a4"

THERMAL_WIDTH_MM: dict[str, int] = {"thermal80": 80, "thermal58": 58}

# Long enough for any receipt: 40 line items lay out in well under a metre.
_THERMAL_LAYOUT_HEIGHT_MM = 5000
_PX_PER_MM = 96 / 25.4


def is_thermal(paper: str | None) -> bool:
    return paper in THERMAL_WIDTH_MM


def thermal_width_mm(paper: str) -> int:
    return THERMAL_WIDTH_MM[paper]


def page_css(
    paper: Paper,
    *,
    landscape: bool = False,
    a4_margin: str = "15mm 18mm",
    a5_margin: str = "8mm",
) -> str:
    """The ``@page`` rule a template embeds for a cut sheet.

    ``a4_margin`` is the template's own A4 margin, so A4 output does not change.
    A thermal template sets only its margin; ``render_pdf`` supplies the size.
    """
    orientation = " landscape" if landscape else ""
    if paper == "a5":
        return f"@page {{ size: A5{orientation}; margin: {a5_margin}; }}"
    if is_thermal(paper):
        return "@page { margin: 0; }"
    return f"@page {{ size: A4{orientation}; margin: {a4_margin}; }}"


def resolve_paper(requested: str | None, company, *, report: bool = False) -> Paper:
    """The paper to print on: the request, then the company default, then A4.

    A report cannot go on a thermal roll, so a thermal company default falls back to
    A4 for one. A thermal *request* for a report never reaches here: the report
    routes type their query parameter as ``ReportPaper`` and FastAPI rejects it.
    """
    allowed = REPORT_PAPERS if report else PAPERS
    if requested in allowed:
        return requested  # type: ignore[return-value]
    default = getattr(company, "default_pdf_paper", None) if company is not None else None
    if default in allowed:
        return default  # type: ignore[return-value]
    return DEFAULT_PAPER


def _html(html: str) -> "weasyprint.HTML":
    import weasyprint

    return weasyprint.HTML(string=html, url_fetcher=safe_url_fetcher)


def _roll_page(width_mm: int, height_mm: float) -> "weasyprint.CSS":
    import weasyprint

    return weasyprint.CSS(string=f"@page {{ size: {width_mm}mm {height_mm:.2f}mm; }}")


def _content_height_mm(document) -> float:
    """How tall the laid-out content of a one-page roll document is.

    WeasyPrint 63.1 is pinned, so reading the page's root box is acceptable; a test
    in tests/services/test_pdf_paper.py pins the behaviour.
    """
    total_px = 0.0
    for page in document.pages:
        root = page._page_box.children[0]
        total_px += root.position_y + root.margin_height()
    return total_px / _PX_PER_MM


def _render_roll(html: str, width_mm: int):
    tall = _html(html).render(stylesheets=[_roll_page(width_mm, _THERMAL_LAYOUT_HEIGHT_MM)])
    # 1mm of slack so rounding can never push the last line onto a second page.
    height_mm = _content_height_mm(tall) + 1
    return _html(html).render(stylesheets=[_roll_page(width_mm, height_mm)])


def _find_chromium_binary() -> str | None:
    import os
    import shutil

    candidates = [
        "/Applications/Thorium.app/Contents/MacOS/Thorium",
        "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
        "/Applications/Chromium.app/Contents/MacOS/Chromium",
        shutil.which("chromium"),
        shutil.which("google-chrome"),
    ]
    for path in candidates:
        if path and os.path.isfile(path) and os.access(path, os.X_OK):
            return path
    return None


_CDP_LOCK = None
_CDP_PROC = None
_CDP_PORT: int | None = None


def _shutdown_cdp_browser() -> None:
    global _CDP_PROC, _CDP_PORT
    proc = _CDP_PROC
    _CDP_PROC = None
    _CDP_PORT = None
    if proc is not None:
        try:
            proc.terminate()
            proc.wait(timeout=3)
        except Exception:
            try:
                proc.kill()
            except Exception:
                pass


def _ensure_cdp_port() -> int | None:
    import atexit
    import re
    import subprocess
    import threading
    import time

    global _CDP_LOCK, _CDP_PROC, _CDP_PORT
    if _CDP_LOCK is None:
        _CDP_LOCK = threading.Lock()

    with _CDP_LOCK:
        if _CDP_PROC is not None and _CDP_PROC.poll() is None and _CDP_PORT is not None:
            return _CDP_PORT

        chrome = _find_chromium_binary()
        if not chrome:
            return None

        _shutdown_cdp_browser()
        proc = subprocess.Popen(
            [
                chrome,
                "--headless",
                "--remote-debugging-port=0",
                "--disable-gpu",
                "--no-sandbox",
                "--disable-extensions",
                "--disable-background-networking",
                "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost",
                "--disable-sync",
                "--disable-default-apps",
                "--no-first-run",
                "--disable-translate",
                "--disable-dev-shm-usage",
                "--mute-audio",
                "about:blank",
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.PIPE,
            text=True,
        )
        atexit.register(_shutdown_cdp_browser)

        port: int | None = None
        deadline = time.monotonic() + 8.0
        assert proc.stderr is not None
        while time.monotonic() < deadline:
            line = proc.stderr.readline()
            if not line:
                if proc.poll() is not None:
                    break
                continue
            m = re.search(r"DevTools listening on ws://127\.0\.0\.1:(\d+)/", line)
            if m:
                port = int(m.group(1))
                break

        if port is None:
            try:
                proc.kill()
            except Exception:
                pass
            return None

        _CDP_PROC = proc
        _CDP_PORT = port
        return port


def _render_chromium_cdp_bytes(html: str) -> bytes | None:
    import base64
    import json
    import os
    import tempfile
    import httpx
    from websockets.sync.client import connect as ws_connect

    port = _ensure_cdp_port()
    if port is None:
        return None

    tab = None
    try:
        resp = httpx.put(f"http://127.0.0.1:{port}/json/new?about:blank", timeout=5.0)
        if resp.status_code != 200:
            resp = httpx.get(f"http://127.0.0.1:{port}/json/new?about:blank", timeout=5.0)
        tab = resp.json()
        ws_url = tab["webSocketDebuggerUrl"]
        tab_id = tab["id"]

        with tempfile.TemporaryDirectory() as tmpdir:
            in_path = os.path.join(tmpdir, "doc.html")
            with open(in_path, "w", encoding="utf-8") as f:
                f.write(html)

            with ws_connect(ws_url, max_size=64 * 1024 * 1024, open_timeout=5.0) as ws:
                msg_id = 0

                def call(method: str, params: dict | None = None) -> dict:
                    nonlocal msg_id
                    msg_id += 1
                    cid = msg_id
                    ws.send(json.dumps({"id": cid, "method": method, "params": params or {}}))
                    while True:
                        raw = ws.recv(timeout=20.0)
                        data = json.loads(raw)
                        if data.get("id") == cid:
                            return data.get("result", {})

                call("Page.enable")
                call("Page.navigate", {"url": f"file://{in_path}"})
                # Wait briefly for loadEventFired
                while True:
                    raw = ws.recv(timeout=15.0)
                    ev = json.loads(raw)
                    if ev.get("method") == "Page.loadEventFired":
                        break

                pdf_res = call(
                    "Page.printToPDF",
                    {
                        "printBackground": True,
                        "preferCSSPageSize": True,
                        "marginTop": 0,
                        "marginBottom": 0,
                        "marginLeft": 0,
                        "marginRight": 0,
                    },
                )
                b64 = pdf_res.get("data")
                if not b64:
                    return None
                return base64.b64decode(b64)
    finally:
        if tab and tab.get("id"):
            try:
                httpx.get(f"http://127.0.0.1:{port}/json/close/{tab['id']}", timeout=2.0)
            except Exception:
                pass


def _render_chromium_bytes(html: str) -> bytes | None:
    import os
    import subprocess
    import tempfile

    chrome = _find_chromium_binary()
    if not chrome:
        return None

    with tempfile.TemporaryDirectory() as tmpdir:
        in_path = os.path.join(tmpdir, "doc.html")
        out_path = os.path.join(tmpdir, "doc.pdf")
        with open(in_path, "w", encoding="utf-8") as f:
            f.write(html)
        subprocess.run(
            [
                chrome,
                "--headless",
                "--disable-gpu",
                "--no-sandbox",
                "--disable-extensions",
                "--disable-background-networking",
                "--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE localhost",
                "--disable-sync",
                "--disable-default-apps",
                "--no-first-run",
                "--disable-translate",
                "--disable-dev-shm-usage",
                "--metrics-recording-only",
                "--mute-audio",
                "--no-pdf-header-footer",
                f"--print-to-pdf={out_path}",
                in_path,
            ],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=60,
            check=True,
        )
        with open(out_path, "rb") as f:
            return f.read()


def _render_xhtml2pdf_bytes(html: str) -> bytes:
    import io
    from xhtml2pdf import pisa

    buf = io.BytesIO()
    pisa.CreatePDF(io.BytesIO(html.encode("utf-8")), dest=buf, encoding="utf-8")
    return buf.getvalue()


def _render_single_fallback(html: str) -> bytes:
    try:
        pdf_bytes = _render_chromium_cdp_bytes(html)
        if pdf_bytes:
            return pdf_bytes
    except Exception:
        pass
    try:
        pdf_bytes = _render_chromium_bytes(html)
        if pdf_bytes:
            return pdf_bytes
    except Exception:
        pass
    return _render_xhtml2pdf_bytes(html)


_WEASYPRINT_AVAILABLE: bool | None = None
_PDF_CACHE_MAX = 64
_PDF_CACHE: dict[tuple[str, str], bytes] = {}
_PDF_CACHE_ORDER: list[tuple[str, str]] = []
_PDF_CACHE_LOCK = None


def _cache_key(html: str | list[str], paper: str) -> tuple[str, str]:
    import hashlib
    joined = html if isinstance(html, str) else "\n<!--SPLIT-->\n".join(html)
    return (hashlib.sha256(joined.encode("utf-8")).hexdigest(), paper)


def _get_cached_pdf(key: tuple[str, str]) -> bytes | None:
    return _PDF_CACHE.get(key)


def _set_cached_pdf(key: tuple[str, str], data: bytes) -> None:
    import threading
    global _PDF_CACHE_LOCK
    if _PDF_CACHE_LOCK is None:
        _PDF_CACHE_LOCK = threading.Lock()
    with _PDF_CACHE_LOCK:
        if key in _PDF_CACHE:
            return
        _PDF_CACHE[key] = data
        _PDF_CACHE_ORDER.append(key)
        while len(_PDF_CACHE_ORDER) > _PDF_CACHE_MAX:
            oldest = _PDF_CACHE_ORDER.pop(0)
            _PDF_CACHE.pop(oldest, None)


def _render_pdf_fallback(html: str | list[str]) -> bytes:
    if isinstance(html, str):
        return _render_single_fallback(html)
    import io
    from concurrent.futures import ThreadPoolExecutor
    from pypdf import PdfReader, PdfWriter

    parts = list(html)
    if len(parts) == 1:
        return _render_single_fallback(parts[0])

    with ThreadPoolExecutor(max_workers=min(len(parts), 3)) as pool:
        rendered = list(pool.map(_render_single_fallback, parts))

    writer = PdfWriter()
    for pdf_bytes in rendered:
        reader = PdfReader(io.BytesIO(pdf_bytes))
        for page in reader.pages:
            writer.add_page(page)
    out = io.BytesIO()
    writer.write(out)
    return out.getvalue()


def render_pdf(html: str | list[str], paper: Paper = DEFAULT_PAPER) -> bytes:
    """Render document HTML to PDF bytes for ``paper``.

    For a cut sheet ``html`` is one document (copies are already page-broken inside
    it). For a thermal roll it is one HTML string per copy, and each copy comes out
    as one page of exactly the length its content needs.
    """
    global _WEASYPRINT_AVAILABLE
    key = _cache_key(html, paper)
    cached = _get_cached_pdf(key)
    if cached is not None:
        return cached

    if _WEASYPRINT_AVAILABLE is False:
        out = _render_pdf_fallback(html)
        _set_cached_pdf(key, out)
        return out

    try:
        if is_thermal(paper):
            htmls = [html] if isinstance(html, str) else list(html)
            width_mm = thermal_width_mm(paper)
            documents = [_render_roll(h, width_mm) for h in htmls]
            pages = [page for document in documents for page in document.pages]
            _WEASYPRINT_AVAILABLE = True
            out = documents[0].copy(pages).write_pdf()
            _set_cached_pdf(key, out)
            return out

        if isinstance(html, str):
            out = _html(html).write_pdf()
            _WEASYPRINT_AVAILABLE = True
            _set_cached_pdf(key, out)
            return out
        documents = [_html(h).render() for h in html]
        pages = [page for document in documents for page in document.pages]
        _WEASYPRINT_AVAILABLE = True
        out = documents[0].copy(pages).write_pdf()
        _set_cached_pdf(key, out)
        return out
    except OSError:
        _WEASYPRINT_AVAILABLE = False
        out = _render_pdf_fallback(html)
        _set_cached_pdf(key, out)
        return out
