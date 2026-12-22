import hmac

from fastapi import Depends, Header, HTTPException, Request, status
from fastapi.security import OAuth2PasswordBearer
from jose import JWTError
from sqlalchemy import inspect
from sqlalchemy.orm import Session

from src.core.config import settings
from src.core.security import decode_token, session_revoked
from src.db.session import get_db
from src.db.tenant_context import set_tenant_context
from src.models.company import CompanyProfile
from src.models.company_membership import CompanyMembership
from src.models.user import User, UserRole
from src.services.company_accounts import seed_default_cash_account
from src.services.company_access import (
    can_access_company,
    company_role,
    first_accessible_company,
    has_platform_permission,
    is_platform_admin,
    legacy_default_company,
    platform_role_for,
)

oauth2_scheme = OAuth2PasswordBearer(tokenUrl="/api/auth/login")


# The company an `si_` API key is bound to, held on the User instance for the
# rest of this request only. A plain instance attribute, not a mapped column:
# writing active_company_id here instead would leave the user's real selection
# dirty in the session, and the next commit in the request would save it.
API_KEY_COMPANY_ATTR = "_api_key_company_id"


def _authenticate_api_key(token: str, db: Session) -> User | None:
    """Check token against company-scoped API keys stored in DB."""
    from datetime import datetime, timezone
    from src.core.security import decrypt_value
    from src.models.api_key import ApiKey

    if not token.startswith("si_"):
        return None

    # key_prefix is the first 12 chars of the raw key
    key_prefix = token[:12]
    # No company is known yet, so in shared hosting the api_keys policy admits
    # only the keys carrying this prefix -- which the caller already holds.
    set_tenant_context(db, api_key_prefix=key_prefix)
    try:
        candidates = (
            db.query(ApiKey)
            .filter(
                ApiKey.key_prefix == key_prefix,
                ApiKey.is_active.is_(True),
                ApiKey.expires_at > datetime.now(timezone.utc),
            )
            .all()
        )
    finally:
        set_tenant_context(db, api_key_prefix=None)
    for candidate in candidates:
        try:
            matches = decrypt_value(candidate.key_encrypted) == token
        except Exception:
            continue
        if not matches:
            continue

        # The key acts as the person who created it, and only while that person
        # can still reach the key's company.
        user = None
        if candidate.created_by_user_id is not None:
            user = db.query(User).filter(User.id == candidate.created_by_user_id).first()
        elif not settings.is_shared_hosting:
            # A key with no recorded creator: single tenant keeps the old
            # "first admin" behaviour. Shared hosting has no safe owner to pick.
            user = db.query(User).filter(User.role == UserRole.admin).first()
        if user is None or user.is_active is False:
            return None
        if not can_access_company(db, user, candidate.company_id):
            return None
        setattr(user, API_KEY_COMPANY_ATTR, candidate.company_id)
        return user
    return None


def get_current_user(token: str = Depends(oauth2_scheme), db: Session = Depends(get_db)) -> User:
    # Check DB-managed API keys first (company-scoped, encrypted, with expiry)
    api_key_user = _authenticate_api_key(token, db)
    if api_key_user is not None:
        return api_key_user

    # Legacy: static MCP API token via env var. It resolves to "the first admin"
    # with access to everything, which only makes sense on a single-tenant DB.
    if (
        settings.MCP_API_TOKEN
        and hmac.compare_digest(token.encode("utf-8"), settings.MCP_API_TOKEN.encode("utf-8"))
        and not settings.is_shared_hosting
    ):
        admin_user = db.query(User).filter(User.role == UserRole.admin).first()
        if admin_user:
            return admin_user
        any_user = db.query(User).first()
        if any_user:
            return any_user
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="No users found for MCP token auth",
        )

    credentials_exception = HTTPException(
        status_code=status.HTTP_401_UNAUTHORIZED,
        detail="Could not validate credentials",
    )
    try:
        payload = decode_token(token)
        email: str | None = payload.get("sub")
        token_type = payload.get("type")
        if email is None or token_type != "access":
            raise credentials_exception
    except JWTError:
        raise credentials_exception

    user = db.query(User).filter(User.email == email).first()
    if not user:
        raise credentials_exception
    # A deactivated account, or a token from before a password reset, is done
    # now -- not when the access token happens to expire.
    if user.is_active is False or session_revoked(user.sessions_valid_after, payload):
        raise credentials_exception
    db.info["audit_actor_id"] = user.id
    return user


def get_session_user(current_user: User = Depends(get_current_user)) -> User:
    """The signed-in person, for account-level actions an `si_` key must not take.

    A key is pinned to one company inside get_active_company, but a route that
    only asks for the user would otherwise act as the key's creator everywhere:
    approve an OAuth grant for another of their companies, list or switch
    companies, create new ones. In shared hosting those need a real session.
    """
    if settings.is_shared_hosting and getattr(current_user, API_KEY_COMPANY_ATTR, None) is not None:
        raise HTTPException(status_code=403, detail="API keys cannot be used for this action")
    return current_user


def get_requested_company_id(x_company_id: str | None = Header(default=None, alias="X-Company-Id")) -> int | None:
    if x_company_id is None:
        return None
    try:
        company_id = int(x_company_id)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail="Invalid X-Company-Id header") from exc
    if company_id <= 0:
        raise HTTPException(status_code=400, detail="Invalid X-Company-Id header")
    return company_id


def company_required_error() -> HTTPException:
    """409 for a shared-hosting user who belongs to no company yet.

    The frontend reads the code and sends them to company setup.
    """
    return HTTPException(
        status_code=status.HTTP_409_CONFLICT,
        detail={
            "code": "company_required",
            "message": "Create a company to get started.",
        },
    )


def _company_forbidden() -> HTTPException:
    return HTTPException(status_code=403, detail="You do not have access to this company")


def act_for_company(db: Session, company: CompanyProfile, user: User | None = None) -> CompanyProfile:
    """Make ``company`` the tenant for the rest of this session, and return it.

    Every row a shared-hosting query sees is filtered by row-level security to
    this company (src/db/tenant_context.py), from this transaction on and in
    every later one -- a handler's mid-request commit does not lose it.
    """
    set_tenant_context(db, company_id=company.id, user_id=getattr(user, "id", None))
    db.info["audit_company_id"] = company.id
    if user is not None:
        db.info["audit_actor_id"] = user.id
    return company


def get_active_company(
    request: Request = None,  # type: ignore[assignment]
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    requested_company_id: int | None = Depends(get_requested_company_id),
) -> CompanyProfile:
    if platform_role_for(current_user) is None:
        from src.models.global_settings import GlobalSettings

        gs = db.query(GlobalSettings).filter(GlobalSettings.id == 1).first()
        if gs is not None and getattr(gs, "maintenance_mode", False):
            raise HTTPException(
                status_code=503,
                detail=gs.maintenance_message or "GlyteTech-ERP is undergoing scheduled maintenance. Please try again shortly.",
            )
    company = _resolve_active_company(request, db, current_user, requested_company_id)
    if getattr(company, "is_suspended", False):
        reason = f" Reason: {company.suspended_reason}" if company.suspended_reason else ""
        raise HTTPException(
            status_code=403,
            detail=f"This business account has been suspended.{reason} Contact support.",
        )
    allowlist_raw = (getattr(company, "ip_allowlist", None) or "").strip()
    if allowlist_raw and request is not None:
        import ipaddress

        xff = (request.headers.get("x-forwarded-for") or "").split(",")[0].strip()
        req_ip = xff or (request.client.host if request.client else "")
        if req_ip and req_ip != "testclient":
            entries = [e.strip() for e in allowlist_raw.split(",") if e.strip()]
            allowed = False
            try:
                ip_obj = ipaddress.ip_address(req_ip)
                for entry in entries:
                    try:
                        if ip_obj in ipaddress.ip_network(entry, strict=False):
                            allowed = True
                            break
                    except ValueError:
                        if req_ip == entry:
                            allowed = True
                            break
            except ValueError:
                allowed = req_ip in entries
            if not allowed:
                raise HTTPException(
                    status_code=403,
                    detail=f"Access denied: IP {req_ip} is not in this company's IP allowlist.",
                )
    return act_for_company(db, company, current_user)


def _resolve_active_company(
    request: Request | None,
    db: Session,
    current_user: User,
    requested_company_id: int | None,
) -> CompanyProfile:
    shared = settings.is_shared_hosting
    user_state = inspect(current_user)
    # An MCP tool call addresses a company via X-Company-Id for the duration of that call
    # only. Without this guard a read-only tool would commit a new active_company_id and
    # silently change which company the human sees in the web UI on their next page load.
    ephemeral = request is not None and "X-MCP-Tool" in request.headers

    # An `si_` API key is pinned to the company it was issued for. It never
    # changes the creator's own selection, and it cannot be pointed elsewhere.
    api_key_company_id = getattr(current_user, API_KEY_COMPANY_ATTR, None)
    if api_key_company_id is not None:
        if requested_company_id is not None and requested_company_id != api_key_company_id:
            raise _company_forbidden()
        company = db.query(CompanyProfile).filter(CompanyProfile.id == api_key_company_id).first()
        if company is None:
            raise HTTPException(status_code=404, detail="Company not found")
        return company

    def _persist_active_company(company_id: int) -> None:
        if user_state.persistent and not ephemeral:
            current_user.active_company_id = company_id
            db.commit()
            db.refresh(current_user)

    if requested_company_id is not None:
        # Answer 403 before looking the id up, so a missing company and one the
        # user cannot access are indistinguishable.
        if not can_access_company(db, current_user, requested_company_id):
            raise _company_forbidden()
        requested_company = db.query(CompanyProfile).filter(CompanyProfile.id == requested_company_id).first()
        if not requested_company:
            raise HTTPException(status_code=404, detail="Company not found")
        if current_user.active_company_id != requested_company.id:
            _persist_active_company(requested_company.id)
        return requested_company

    if current_user.active_company_id is not None and (
        can_access_company(db, current_user, current_user.active_company_id)
    ):
        active_company = db.query(CompanyProfile).filter(CompanyProfile.id == current_user.active_company_id).first()
        if active_company:
            return active_company

    fallback_company = first_accessible_company(db, current_user)
    if fallback_company is None:
        if shared:
            # Never another tenant's company, and never a blank one conjured up
            # on a shared tenant's behalf.
            raise company_required_error()
        fallback_company = legacy_default_company(db)
        if fallback_company is not None:
            # Preserve the old single-tenant landing company for a newly
            # authenticated user, while recording that access explicitly.
            from src.services.company_access import add_membership
            add_membership(db, current_user, fallback_company, current_user.role)
            db.commit()
        # The first company for a single-tenant installation belongs to its first
        # authenticated user. Give that user an explicit admin membership.
        if fallback_company is None:
            from src.services.company_access import add_membership
            fallback_company = CompanyProfile(
                name="",
                address="",
                gst="",
                phone_number="",
                currency_code="INR",
                email="",
                website="",
                bank_name="",
                branch_name="",
                account_name="",
                account_number="",
                ifsc_code="",
            )
            db.add(fallback_company)
            db.flush()
            add_membership(db, current_user, fallback_company, UserRole.admin)
            seed_default_cash_account(db, fallback_company)
            db.commit()
            db.refresh(fallback_company)

    _persist_active_company(fallback_company.id)
    return fallback_company


def require_roles(*roles: UserRole):
    """Check the user's global role. For deployment-wide checks only.

    Anything that acts inside a company wants require_company_role, which reads
    the membership role in shared hosting.
    """
    def checker(current_user: User = Depends(get_current_user)):
        if current_user.role not in roles:
            raise HTTPException(status_code=403, detail="Insufficient permissions")
        return current_user

    return checker


def require_company_role(*roles: UserRole):
    """Require one of ``roles`` in the active company membership."""
    def checker(
        request: Request = None,  # type: ignore[assignment]
        db: Session = Depends(get_db),
        current_user: User = Depends(get_current_user),
        requested_company_id: int | None = Depends(get_requested_company_id),
    ):
        company = get_active_company(
            request=request,
            db=db,
            current_user=current_user,
            requested_company_id=requested_company_id,
        )
        if company_role(db, current_user, company.id) not in roles:
            raise HTTPException(status_code=403, detail="Insufficient permissions")
        return current_user

    return checker


def _check_platform_ip_allowlist(request: Request | None) -> None:
    raw = (settings.PLATFORM_ADMIN_ALLOWED_IPS or "").strip()
    if not raw or request is None:
        return
    allowed = {ip.strip() for ip in raw.split(",") if ip.strip()}
    forwarded = request.headers.get("cf-connecting-ip") or request.headers.get("x-forwarded-for", "").split(",")[0].strip()
    client_ip = forwarded or (request.client.host if request.client else "")
    if client_ip not in allowed:
        raise HTTPException(status_code=403, detail="Platform access restricted to allowlisted IPs")


def require_platform_admin(*roles: UserRole):
    """Guard a surface that spans every company: backups, SMTP, users, sync-all."""
    def checker(request: Request, current_user: User = Depends(get_current_user)):
        _check_platform_ip_allowlist(request)
        if is_platform_admin(current_user):
            return current_user
        if settings.is_shared_hosting:
            raise HTTPException(status_code=403, detail="Insufficient permissions")
        if roles and current_user.role not in roles:
            raise HTTPException(status_code=403, detail="Insufficient permissions")
        return current_user

    return checker


def require_platform_permission(permission: str):
    """Guard a platform console endpoint by SaaS team role/permission + IP allowlist + rate limit."""
    def checker(request: Request, current_user: User = Depends(get_current_user)):
        from src.services.rate_limit import enforce_rate_limit

        enforce_rate_limit(request, bucket="super_admin", limit=180, window_seconds=60)
        _check_platform_ip_allowlist(request)
        if platform_role_for(current_user) is None or not has_platform_permission(current_user, permission):
            raise HTTPException(status_code=403, detail="Insufficient platform permissions")
        return current_user

    return checker


def get_tenant_db(
    db: Session = Depends(get_db),
    company: CompanyProfile = Depends(get_active_company),
):
    """Route tenant-scoped queries to the tenant's shard or BYO database when db_mode in ('shard', 'byo')."""
    if getattr(company, "db_mode", "shared") in ("byo", "shard") and getattr(company, "custom_database_url_enc", None):
        from src.services.byo_db import get_byo_session_factory

        factory = get_byo_session_factory(company.custom_database_url_enc)
        byo_sess = factory()
        try:
            yield byo_sess
        finally:
            byo_sess.close()
        return
    yield db


def get_read_tenant_db(
    db: Session = Depends(get_db),
    company: CompanyProfile = Depends(get_active_company),
):
    """Route heavy read-only queries to shard/BYO DB if enabled, else READ_DATABASE_URL replica if set."""
    if getattr(company, "db_mode", "shared") in ("byo", "shard") and getattr(company, "custom_database_url_enc", None):
        from src.services.byo_db import get_byo_session_factory

        factory = get_byo_session_factory(company.custom_database_url_enc)
        byo_sess = factory()
        try:
            yield byo_sess
        finally:
            byo_sess.close()
        return
    if settings.READ_DATABASE_URL:
        from src.db.session import ReadSessionLocal

        read_sess = ReadSessionLocal()
        try:
            yield read_sess
        finally:
            read_sess.close()
        return
    yield db


def require_permission(module: str, action: str):
    """Require a granular module/action permission for the current user."""
    from src.core.permissions import user_has_permission

    def checker(
        request: Request = None,  # type: ignore[assignment]
        db: Session = Depends(get_db),
        current_user: User = Depends(get_current_user),
        requested_company_id: int | None = Depends(get_requested_company_id),
    ):
        company = get_active_company(
            request=request,
            db=db,
            current_user=current_user,
            requested_company_id=requested_company_id,
        )
        effective_role = company_role(db, current_user, company.id)
        membership = db.query(CompanyMembership).filter(
            CompanyMembership.user_id == current_user.id,
            CompanyMembership.company_id == company.id,
        ).first()
        effective_permissions = membership.permissions if membership else None

        if not user_has_permission(effective_role, effective_permissions, module, action):
            raise HTTPException(
                status_code=403,
                detail=f"Missing permission: {module}.{action}",
            )
        return current_user

    return checker
