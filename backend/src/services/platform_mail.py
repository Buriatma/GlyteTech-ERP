"""Account-lifecycle mail: address verification and password reset.

(services/mail.py also hands tenant mail to _deliver on a shared host.)

Sent through the platform mailer (PLATFORM_SMTP_*), never through a tenant's
SMTPConfig: a person who is registering has no company yet to send from, and a
password reset must not depend on the company that person works in having set up
mail. Kept apart from services/mail.py for the same reason -- that one reads its
config from the database and writes email_logs rows scoped to a company.

Every sender here is called from a FastAPI background task, after the response
has gone out. That is deliberate: if the request waited on SMTP, "this address
has an account" would take a second longer to answer than "it does not", and the
202 the routes return would leak exactly what it is there to hide. For the same
reason nothing here raises -- a failed send is logged and dropped.
"""

import logging
import smtplib
import ssl
from email.message import EmailMessage, Message
from email.utils import formataddr, make_msgid
from pathlib import Path
from urllib.parse import urlencode

from dataclasses import dataclass

from jinja2 import Environment, FileSystemLoader

from sqlalchemy.orm import Session

from src.core.config import settings
from src.core.security import decrypt_value
from src.db.session import SessionLocal
from src.models.global_settings import GlobalSettings

logger = logging.getLogger(__name__)

_TEMPLATES_DIR = Path(__file__).parent / "email_templates"
# Autoescape is decided per template by extension: the .html bodies escape the
# user's own name, the .txt bodies are plain text and must not grow &amp;s.
_jinja_env = Environment(
    loader=FileSystemLoader(str(_TEMPLATES_DIR)),
    autoescape=lambda name: bool(name) and name.endswith(".html"),
)


@dataclass
class EffectivePlatformSmtp:
    configured: bool
    source: str
    host: str | None
    port: int
    username: str | None
    password: str | None
    from_email: str | None
    from_name: str
    use_tls: bool


def get_effective_smtp_config(db: Session | None = None) -> EffectivePlatformSmtp:
    """Return DB-saved platform SMTP if set on GlobalSettings(id=1), else .env PLATFORM_SMTP_*."""
    owns_session = db is None
    try:
        session = SessionLocal() if owns_session else db
        try:
            row = session.query(GlobalSettings).filter(GlobalSettings.id == 1).first()
            if row is not None and row.platform_smtp_host:
                pw = None
                if row.platform_smtp_password_enc:
                    try:
                        pw = decrypt_value(row.platform_smtp_password_enc)
                    except Exception:
                        logger.warning("Could not decrypt global platform SMTP password")
                return EffectivePlatformSmtp(
                    configured=True,
                    source="database",
                    host=row.platform_smtp_host,
                    port=int(row.platform_smtp_port or 587),
                    username=row.platform_smtp_username,
                    password=pw,
                    from_email=row.platform_smtp_from_email or row.platform_smtp_username,
                    from_name=row.platform_smtp_from_name or settings.PLATFORM_SMTP_FROM_NAME or "GlyteTech-ERP",
                    use_tls=True if row.platform_smtp_use_starttls is None else bool(row.platform_smtp_use_starttls),
                )
        finally:
            if owns_session:
                session.close()
    except Exception:
        # DB might not be initialized during early unit tests; fall back cleanly to env.
        pass

    if settings.PLATFORM_SMTP_HOST:
        return EffectivePlatformSmtp(
            configured=True,
            source="env",
            host=settings.PLATFORM_SMTP_HOST,
            port=int(settings.PLATFORM_SMTP_PORT or 587),
            username=settings.PLATFORM_SMTP_USERNAME,
            password=settings.PLATFORM_SMTP_PASSWORD,
            from_email=settings.PLATFORM_SMTP_FROM_EMAIL or settings.PLATFORM_SMTP_USERNAME,
            from_name=settings.PLATFORM_SMTP_FROM_NAME or "GlyteTech-ERP",
            use_tls=bool(settings.PLATFORM_SMTP_USE_STARTTLS),
        )

    return EffectivePlatformSmtp(
        configured=False,
        source="none",
        host=None,
        port=587,
        username=None,
        password=None,
        from_email=None,
        from_name=settings.PLATFORM_SMTP_FROM_NAME or "GlyteTech-ERP",
        use_tls=True,
    )


def is_configured() -> bool:
    return get_effective_smtp_config().configured


def app_link(path: str, **params: str) -> str:
    base = settings.PUBLIC_APP_BASE_URL.rstrip("/")
    return f"{base}{path}?{urlencode(params)}" if params else f"{base}{path}"


def _common_context() -> dict:
    cfg = get_effective_smtp_config()
    return {
        # base.html shows the brand mark when the ad is on and this name otherwise.
        "company_name": cfg.from_name,
        "ad": {"enabled": settings.SHARE_AD_ENABLED, "brand_name": settings.SHARE_AD_BRAND_NAME},
    }


def _build_message(to: str, subject: str, text_body: str, html_body: str) -> EmailMessage:
    cfg = get_effective_smtp_config()
    from_email = cfg.from_email or ""
    msg = EmailMessage()
    msg["Subject"] = subject
    msg["From"] = formataddr((cfg.from_name, from_email))
    msg["To"] = to
    msg["Message-ID"] = make_msgid(domain=from_email.rpartition("@")[2] or None)
    # Plain text first, HTML as the preferred alternative: a client that cannot
    # render the panel still gets a working link.
    msg.set_content(text_body)
    msg.add_alternative(html_body, subtype="html")
    return msg


def _deliver(msg: Message) -> None:
    """Hand one message to effective platform SMTP host. Raises on failure; callers log."""
    cfg = get_effective_smtp_config()
    if not cfg.host:
        raise RuntimeError("Platform SMTP host is not configured")
    host = cfg.host
    port = cfg.port
    # A verifying context, unlike smtplib's default: these mails carry live
    # credentials (a reset link is one), so a forged certificate must fail the send.
    context = ssl.create_default_context()
    if port == 465:
        server: smtplib.SMTP = smtplib.SMTP_SSL(host, port, timeout=10, context=context)
    else:
        server = smtplib.SMTP(host, port, timeout=10)
    with server:
        if port != 465 and cfg.use_tls:
            server.starttls(context=context)
        if cfg.username:
            server.login(cfg.username, cfg.password or "")
        server.send_message(msg)


def _send(to: str, subject: str, template: str, context: dict) -> None:
    if not is_configured():
        logger.warning("Platform mail not sent (%s): PLATFORM_SMTP_HOST is not set", template)
        return
    try:
        ctx = {**_common_context(), **context}
        html_body = _jinja_env.get_template(f"{template}.html").render(**ctx)
        text_body = _jinja_env.get_template(f"{template}.txt").render(**ctx)
        _deliver(_build_message(to, subject, text_body, html_body))
    except Exception:
        # The address is deliberately left out: it is the one thing these routes
        # promise not to disclose, and logs travel further than the database.
        logger.exception("Failed to send %s mail via %s", template, settings.PLATFORM_SMTP_HOST)


def send_verification_email(to: str, token: str) -> None:
    _send(
        to,
        "Confirm your email address",
        "verify_email",
        {"action_url": app_link("/verify-email", token=token), "valid_for": "24 hours"},
    )


def send_password_reset_email(to: str, token: str) -> None:
    _send(
        to,
        "Reset your password",
        "reset_password",
        {"action_url": app_link("/reset-password", token=token), "valid_for": "1 hour"},
    )


def send_account_exists_email(to: str, uses_google: bool) -> None:
    """Why no confirmation link came: the address already has an account.

    Sign-up answers the same for every address, so this goes only to the address
    on the account and carries nothing that signs anyone in: a sign-in link and the
    forgot-password page, neither of which expires.
    """
    _send(
        to,
        "You already have an account",
        "account_exists",
        {"login_url": app_link("/login"), "forgot_url": app_link("/forgot-password"), "uses_google": uses_google},
    )
