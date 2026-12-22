from datetime import date

from fastapi import APIRouter, Depends, HTTPException, Query, Request
from sqlalchemy import func, inspect
from sqlalchemy.orm import Session

from pydantic import BaseModel

from src.api.deps import (
    API_KEY_COMPANY_ATTR,
    act_for_company,
    company_required_error,
    get_active_company,
    get_current_user,
    get_requested_company_id,
    get_session_user,
    require_company_role,
)
from src.api.routes.financial_years import _seed_series_for_fy
from src.core.analytics import distinct_id_for, set_person_properties, track
from src.core.config import settings
from src.db.session import get_db
from src.models.company import CompanyProfile
from src.models.company_term import CompanyTerm
from src.models.financial_year import FinancialYear
from src.models.global_settings import GlobalSettings
from src.models.user import User, UserRole
from src.services.company_accounts import seed_default_cash_account
from src.services.gst_tax_service import india_today
from src.services.company_access import (
    accessible_company_ids,
    add_membership,
    admin_company_count,
    can_access_company,
    first_accessible_company,
    legacy_default_company,
)
from src.schemas.company import (
    CompanyCreationCapOut,
    CompanyListItem,
    CompanyProfileOut,
    CompanyProfileOutWithLogo,
    CompanyProfileUpdate,
    CompanySelectOut,
    CompanyTermCreate,
    CompanyTermOut,
    CompanyTermUpdate,
)

router = APIRouter()


def _get_max_companies(db: Session) -> int:
    settings_row = db.query(GlobalSettings).filter(GlobalSettings.id == 1).first()
    return settings_row.max_companies if settings_row else 1


def _get_company_creation_capability(db: Session, user: User) -> CompanyCreationCapOut:
    if settings.is_shared_hosting:
        # Per person, not per database: counting every tenant's companies would
        # let strangers use up each other's allowance.
        current_companies = admin_company_count(db, user)
        max_companies = settings.MAX_COMPANIES_PER_USER
    else:
        current_companies = db.query(func.count(CompanyProfile.id)).scalar() or 0
        max_companies = _get_max_companies(db)
    return CompanyCreationCapOut(
        max_companies=max_companies,
        current_companies=current_companies,
        can_create_company=current_companies < max_companies,
    )


def _checked_purchase_tds(enabled: bool, tan: str | None) -> bool:
    """TDS on payments to suppliers (#770) needs the company's TAN first."""
    if enabled and not tan:
        raise HTTPException(
            status_code=400,
            detail="TDS on payments to suppliers needs the company TAN. Enter the TAN first.",
        )
    return enabled


def _create_company_profile(db: Session, payload: CompanyProfileUpdate) -> CompanyProfile:
    profile = CompanyProfile(
        name=payload.name.strip(),
        address=payload.address.strip(),
        gst=payload.gst.strip().upper(),
        pan=payload.pan,
        tan=payload.tan,
        cin=payload.cin.strip().upper() if payload.cin else None,
        enable_purchase_tds=_checked_purchase_tds(bool(payload.enable_purchase_tds), payload.tan),
        phone_number=payload.phone_number.strip(),
        currency_code=payload.currency_code.strip().upper() if payload.currency_code else "INR",
        email=payload.email.strip() if payload.email else None,
        website=payload.website.strip() if payload.website else None,
        bank_name=payload.bank_name.strip() if payload.bank_name else None,
        branch_name=payload.branch_name.strip() if payload.branch_name else None,
        account_name=payload.account_name.strip() if payload.account_name else None,
        account_number=payload.account_number.strip() if payload.account_number else None,
        ifsc_code=payload.ifsc_code.strip().upper() if payload.ifsc_code else None,
        additional_company_info=payload.additional_company_info,
        show_sku_on_pdf=payload.show_sku_on_pdf,
        allow_negative_stock=payload.allow_negative_stock,
        default_pdf_paper=payload.default_pdf_paper or "a4",
        eway_enabled=payload.eway_enabled,
        eway_local_threshold=payload.eway_local_threshold,
        eway_interstate_threshold=payload.eway_interstate_threshold,
        eway_always_show_button=payload.eway_always_show_button,
        show_pay_qr_on_invoice=payload.show_pay_qr_on_invoice,
        show_upi_pay_button=payload.show_upi_pay_button,
        enable_tcs=bool(payload.enable_tcs),
    )
    db.add(profile)
    db.flush()
    return profile


def _current_indian_fy_bounds(today: date) -> tuple[str, date, date]:
    """The April-to-March financial year containing ``today``, e.g. "2026-27"."""
    start_year = today.year if today.month >= 4 else today.year - 1
    label = f"{start_year}-{str(start_year + 1)[-2:]}"
    return label, date(start_year, 4, 1), date(start_year + 1, 3, 31)


def _seed_current_financial_year(db: Session, company: CompanyProfile) -> FinancialYear:
    """Give a brand-new company an active FY and its numbering series.

    Without them its first invoice would fall back to the series-less numbering;
    with them it starts at INV-<year>-001 like any configured company.
    """
    label, start_date, end_date = _current_indian_fy_bounds(india_today())
    fy = FinancialYear(
        company_id=company.id,
        label=label,
        start_date=start_date,
        end_date=end_date,
        is_active=False,
    )
    db.add(fy)
    db.flush()
    # Seeded before activating: with no active FY yet the series get the defaults.
    _seed_series_for_fy(db, fy.id, company.id)
    fy.is_active = True
    db.flush()
    return fy


def _create_blank_company_profile(db: Session) -> CompanyProfile:
    profile = CompanyProfile(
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
    db.add(profile)
    db.flush()
    seed_default_cash_account(db, profile)
    db.commit()
    db.refresh(profile)
    return profile


def _set_active_company(db: Session, user: User, company_id: int) -> None:
    user.active_company_id = company_id
    db.commit()
    if inspect(user).persistent:
        db.refresh(user)


def _serial_company_terms(company_id: int, db: Session) -> None:
    """Re-sequence serial numbers for a company's terms after any mutation."""
    terms = (
        db.query(CompanyTerm)
        .filter(CompanyTerm.company_id == company_id)
        .order_by(CompanyTerm.serial_number, CompanyTerm.id)
        .all()
    )
    for idx, term in enumerate(terms, start=1):
        if term.serial_number != idx:
            term.serial_number = idx
    db.commit()


def _company_to_out(company: CompanyProfile) -> CompanyProfileOut:
    """Convert company to output schema with terms eagerly loaded."""
    return CompanyProfileOut(
        id=company.id,
        name=company.name,
        address=company.address,
        gst=company.gst or "",
        pan=company.pan,
        tan=company.tan,
        cin=getattr(company, "cin", None),
        enable_purchase_tds=bool(company.enable_purchase_tds),
        phone_number=company.phone_number or "",
        currency_code=company.currency_code,
        email=company.email,
        website=company.website,
        bank_name=company.bank_name,
        branch_name=company.branch_name,
        account_name=company.account_name,
        account_number=company.account_number,
        ifsc_code=company.ifsc_code,
        logo_data=company.logo_data,
        logo_mime_type=company.logo_mime_type,
        signature_data=getattr(company, "signature_data", None),
        signature_mime_type=getattr(company, "signature_mime_type", None),
        pdf_template=getattr(company, "pdf_template", None) or "classic_gst",
        pdf_accent_color=getattr(company, "pdf_accent_color", None) or "#0f766e",
        pdf_custom_config=getattr(company, "pdf_custom_config", None),
        allow_glytetech_templates=bool(getattr(company, "allow_glytetech_templates", False)),
        additional_company_info=company.additional_company_info,
        show_sku_on_pdf=company.show_sku_on_pdf,
        allow_negative_stock=bool(getattr(company, "allow_negative_stock", False)),
        default_pdf_paper=company.default_pdf_paper or "a4",
        eway_enabled=company.eway_enabled,
        eway_local_threshold=company.eway_local_threshold,
        eway_interstate_threshold=company.eway_interstate_threshold,
        eway_always_show_button=company.eway_always_show_button,
        show_pay_qr_on_invoice=company.show_pay_qr_on_invoice,
        show_upi_pay_button=company.show_upi_pay_button,
        enable_tcs=bool(company.enable_tcs),
        terms=[
            CompanyTermOut(
                id=t.id,
                company_id=t.company_id,
                serial_number=t.serial_number,
                content=t.content,
            )
            for t in company.terms
        ],
    )


# ---------------------------------------------------------------------------
# Company listing & selection
# ---------------------------------------------------------------------------

@router.get("/companies", response_model=list[CompanyListItem])
def list_companies(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    query = db.query(CompanyProfile)
    allowed_ids = accessible_company_ids(db, current_user)
    if allowed_ids is not None:
        # An si_ key sees only the company it was issued for.
        pinned_id = getattr(current_user, API_KEY_COMPANY_ATTR, None)
        if pinned_id is not None:
            allowed_ids = allowed_ids & {pinned_id}
        query = query.filter(CompanyProfile.id.in_(allowed_ids))
    companies = query.order_by(CompanyProfile.name.asc(), CompanyProfile.id.asc()).all()
    return [
        CompanyListItem(
            id=company.id,
            name=company.name,
            gst=company.gst or "",
            currency_code=company.currency_code,
            is_active=company.id == current_user.active_company_id,
        )
        for company in companies
    ]


@router.post("/companies", response_model=CompanyProfileOut)
def create_company_profile(
    payload: CompanyProfileUpdate,
    request: Request,
    # Sent only by the first-run setup screen (#1151). Hidden from the OpenAPI
    # schema, so MCP tools and API clients keep creating companies as before.
    first_setup: bool = Query(False, include_in_schema=False),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_session_user),
):
    shared = settings.is_shared_hosting
    if shared:
        # Anyone who has proven their address may start a company of their own;
        # the global role means nothing here, since the company does not exist yet.
        if current_user.email_verified_at is None or current_user.is_active is False:
            raise HTTPException(status_code=403, detail="Insufficient permissions")
    elif current_user.role not in (UserRole.admin, UserRole.manager):
        raise HTTPException(status_code=403, detail="Insufficient permissions")

    if first_setup:
        # The setup screen is for someone with no company yet. If they already
        # have one, this is a second tab (or a stale one) that was still showing
        # the form: hand back the company they have instead of making another,
        # so that tab moves on into it. Checked before the limit, so a stale tab
        # never sees "limit reached" either.
        if shared:
            existing = first_accessible_company(db, current_user)
        else:
            # Single tenant: every company is everyone's, so any company means
            # setup is done. Keep the one already selected, if there is one.
            existing = (
                db.get(CompanyProfile, current_user.active_company_id)
                if current_user.active_company_id is not None
                else None
            ) or legacy_default_company(db)
        if existing is not None:
            # The same rule as a new company below: switch in shared hosting,
            # or fill an empty single-tenant selection.
            if "X-MCP-Tool" not in request.headers and (shared or current_user.active_company_id is None):
                _set_active_company(db, current_user, existing.id)
            return _company_to_out(existing)

    cap = _get_company_creation_capability(db, current_user)
    if not cap.can_create_company:
        raise HTTPException(
            status_code=403,
            detail=(
                f"Company creation limit reached. You can create up to {cap.max_companies} companies."
                if shared
                else (
                    "Company creation limit reached. "
                    "Update global_settings.max_companies directly in PostgreSQL to allow more companies."
                )
            ),
        )

    # One transaction: a company without its admin membership would be
    # unreachable in shared hosting, so the two are created together or not at all.
    profile = _create_company_profile(db, payload)
    # The rows seeded below (and the terms read back) belong to the new company,
    # so that is the tenant row-level security must see from here on.
    act_for_company(db, profile, current_user)
    if inspect(current_user).persistent:
        add_membership(db, current_user, profile, UserRole.admin)
    _seed_current_financial_year(db, profile)
    seed_default_cash_account(db, profile, created_by=getattr(current_user, "id", None))
    try:
        from src.services import byo_db

        byo_db.assign_least_loaded_shard(db, profile, user=current_user)
    except Exception:
        pass
    db.commit()
    db.refresh(profile)

    # Tool calls use the new company only for this request. Browser creation keeps
    # its existing rule: switch in shared hosting, or fill an empty single-tenant selection.
    if "X-MCP-Tool" not in request.headers and (shared or current_user.active_company_id is None):
        _set_active_company(db, current_user, profile.id)

    track(
        "company_created",
        distinct_id_for(current_user),
        {
            "company_id": profile.id,
            "deployment_mode": settings.DEPLOYMENT_MODE,
            "has_gst": bool(profile.gst),
            "currency_code": profile.currency_code,
        },
    )
    return _company_to_out(profile)


@router.get("/companies/capability", response_model=CompanyCreationCapOut)
def get_company_creation_capability(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return _get_company_creation_capability(db, current_user)


@router.post("/select/{company_id}", response_model=CompanySelectOut)
def select_active_company(
    company_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_session_user),
):
    if not can_access_company(db, current_user, company_id):
        raise HTTPException(status_code=403, detail="You do not have access to this company")
    company = db.query(CompanyProfile).filter(CompanyProfile.id == company_id).first()
    if not company:
        raise HTTPException(status_code=404, detail="Company not found")
    _set_active_company(db, current_user, company.id)

    # A person property, not an event: which company someone is looking at is a
    # dimension to break other events down by. Login sets it too; this keeps it
    # true for an operator who switches companies without signing out again.
    set_person_properties(
        distinct_id_for(current_user),
        {"active_company_id": company.id},
    )
    return CompanySelectOut(active_company_id=company.id)


@router.get("", response_model=CompanyProfileOut, include_in_schema=False)
@router.get("/", response_model=CompanyProfileOut)
def get_company_profile(
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    requested_company_id: int | None = Depends(get_requested_company_id),
):
    # Single tenant has always ignored X-Company-Id here, and a stale header
    # must not end in the blank-company fallback below. Shared hosting honours
    # it so an MCP grant bound to one company reads that company's profile.
    if not settings.is_shared_hosting:
        requested_company_id = None
    try:
        company = get_active_company(
            request=request,
            db=db,
            current_user=current_user,
            requested_company_id=requested_company_id,
        )
        return _company_to_out(company)
    except HTTPException as exc:
        if exc.status_code != 404:
            raise
        # Shared hosting never conjures a company up: the user creates one.
        if settings.is_shared_hosting:
            raise company_required_error() from exc
        profile = _create_blank_company_profile(db)
        _set_active_company(db, current_user, profile.id)
        return _company_to_out(profile)


@router.put("", response_model=CompanyProfileOut, include_in_schema=False)
@router.put("/", response_model=CompanyProfileOut)
def upsert_company_profile(
    payload: CompanyProfileUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    profile: CompanyProfile = Depends(get_active_company),
):

    # Read before the assignments below overwrite it. A profile with no name is
    # one nobody has filled in yet, so this save is the end of onboarding rather
    # than an established company correcting its address -- the same split the
    # browser event drew with `is_initial_setup`.
    is_initial_setup = not (profile.name or "").strip()

    profile.name = payload.name.strip()
    # The address may be left for later (#963), so it has a default. An update
    # that leaves it out (an API client or AI assistant changing only the phone
    # number) keeps the saved address; an explicit "" still clears it.
    if "address" in payload.model_fields_set:
        profile.address = payload.address.strip()
    profile.gst = payload.gst.strip().upper()
    if "pan" in payload.model_fields_set or "gst" in payload.model_fields_set:
        profile.pan = payload.pan
    if "tan" in payload.model_fields_set:
        profile.tan = payload.tan
    if "cin" in payload.model_fields_set:
        profile.cin = payload.cin.strip().upper() if payload.cin else None
    if payload.enable_purchase_tds is not None or profile.enable_purchase_tds:
        profile.enable_purchase_tds = _checked_purchase_tds(
            payload.enable_purchase_tds if payload.enable_purchase_tds is not None else bool(profile.enable_purchase_tds),
            profile.tan,
        )
    profile.phone_number = payload.phone_number.strip()
    profile.currency_code = payload.currency_code.strip().upper() if payload.currency_code else "INR"
    profile.email = payload.email.strip() if payload.email else None
    profile.website = payload.website.strip() if payload.website else None
    profile.bank_name = payload.bank_name.strip() if payload.bank_name else None
    profile.branch_name = payload.branch_name.strip() if payload.branch_name else None
    profile.account_name = payload.account_name.strip() if payload.account_name else None
    profile.account_number = payload.account_number.strip() if payload.account_number else None
    profile.ifsc_code = payload.ifsc_code.strip().upper() if payload.ifsc_code else None
    profile.additional_company_info = payload.additional_company_info
    profile.show_sku_on_pdf = payload.show_sku_on_pdf
    profile.allow_negative_stock = payload.allow_negative_stock
    if payload.default_pdf_paper is not None:
        profile.default_pdf_paper = payload.default_pdf_paper
    if payload.pdf_template is not None:
        profile.pdf_template = payload.pdf_template
    if payload.pdf_accent_color is not None:
        profile.pdf_accent_color = payload.pdf_accent_color
    if payload.pdf_custom_config is not None:
        profile.pdf_custom_config = payload.pdf_custom_config
    # Only what the client sent: an omitted eway_* field keeps its stored value
    # instead of snapping back to the schema default (an API client or AI
    # assistant sending a partial body must not silently change e-way settings).
    for field in ("eway_enabled", "eway_local_threshold", "eway_interstate_threshold", "eway_always_show_button"):
        if field in payload.model_fields_set:
            setattr(profile, field, getattr(payload, field))
    profile.show_pay_qr_on_invoice = payload.show_pay_qr_on_invoice
    profile.show_upi_pay_button = payload.show_upi_pay_button
    # Like the eway_* fields: a client that does not know the setting keeps it.
    if payload.enable_tcs is not None:
        profile.enable_tcs = payload.enable_tcs
    db.commit()
    db.refresh(profile)

    track(
        "company_profile_saved",
        distinct_id_for(current_user),
        {
            "company_id": profile.id,
            "is_initial_setup": is_initial_setup,
            "has_gst": bool(profile.gst),
            "has_logo": bool(profile.logo_data),
            "currency_code": profile.currency_code,
        },
    )
    return _company_to_out(profile)


# ---------------------------------------------------------------------------
# Logo upload / remove
# ---------------------------------------------------------------------------

try:
    from PIL import Image, UnidentifiedImageError
    _HAS_PIL = True
except ImportError:
    _HAS_PIL = False

import base64
import io


class LogoUpload(BaseModel):
    data: str  # base64-encoded image data (without data URI prefix)
    mime_type: str  # e.g. "image/png", "image/jpeg"


_MAX_LOGO_WIDTH = 400
_MAX_LOGO_HEIGHT = 150
_LOGO_QUALITY = 85


def _optimize_logo_image(data: str, mime_type: str) -> tuple[str, str]:
    """Resize and compress a base64-encoded logo image.

    Returns (optimized_base64_data, output_mime_type).
    Always outputs JPEG for best compression.
    """
    if not _HAS_PIL:
        return data, mime_type

    try:
        raw_bytes = base64.b64decode(data)
        img = Image.open(io.BytesIO(raw_bytes))

        # Convert RGBA/P to RGB for JPEG output
        if img.mode in ("RGBA", "P"):
            img = img.convert("RGB")

        # Resize down if larger than max dimensions
        original_width, original_height = img.size
        if original_width > _MAX_LOGO_WIDTH or original_height > _MAX_LOGO_HEIGHT:
            ratio = min(_MAX_LOGO_WIDTH / original_width, _MAX_LOGO_HEIGHT / original_height)
            new_width = int(original_width * ratio)
            new_height = int(original_height * ratio)
            img = img.resize((new_width, new_height), Image.LANCZOS)

        buf = io.BytesIO()
        img.save(buf, format="JPEG", quality=_LOGO_QUALITY, optimize=True)
        optimized = base64.b64encode(buf.getvalue()).decode()
        return optimized, "image/jpeg"
    except (UnidentifiedImageError, Exception):
        # If anything goes wrong, fall through to store as-is
        return data, mime_type


@router.put("/logo", response_model=CompanyProfileOut)
def upload_logo(
    payload: LogoUpload,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    profile: CompanyProfile = Depends(get_active_company),
):

    # Decode to check file size before optimization. Strict, because this string is
    # later written into PDF markup: outside the base64 alphabet it would be HTML.
    try:
        raw_bytes = base64.b64decode(payload.data, validate=True)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid base64 data.")

    file_size_kb = len(raw_bytes) / 1024
    if file_size_kb > 100:
        raise HTTPException(
            status_code=400,
            detail="Logo size cannot exceed 100 KB.",
        )

    # The bytes decide the type, not the client: mime_type is served back on the public
    # share page, where image/svg+xml would run as a script on this origin.
    if raw_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
        detected_mime = "image/png"
    elif raw_bytes.startswith(b"\xff\xd8\xff"):
        detected_mime = "image/jpeg"
    else:
        raise HTTPException(status_code=400, detail="Logo must be a PNG or JPEG image.")

    # Optimize (resize + compress)
    optimized_data, optimized_mime = _optimize_logo_image(payload.data, detected_mime)

    profile.logo_data = optimized_data
    profile.logo_mime_type = optimized_mime
    db.commit()
    db.refresh(profile)
    return _company_to_out(profile)


@router.delete("/logo", response_model=CompanyProfileOut)
def remove_logo(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    profile: CompanyProfile = Depends(get_active_company),
):
    profile.logo_data = None
    profile.logo_mime_type = None
    db.commit()
    db.refresh(profile)
    return _company_to_out(profile)


@router.post("/signature", response_model=CompanyProfileOut)
def upload_signature(
    payload: LogoUpload,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    profile: CompanyProfile = Depends(get_active_company),
):
    try:
        raw_bytes = base64.b64decode(payload.data, validate=True)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid base64 data.")
    if len(raw_bytes) / 1024 > 100:
        raise HTTPException(status_code=400, detail="Signature size cannot exceed 100 KB.")
    if raw_bytes.startswith(b"\x89PNG\r\n\x1a\n"):
        detected_mime = "image/png"
    elif raw_bytes.startswith(b"\xff\xd8\xff"):
        detected_mime = "image/jpeg"
    else:
        raise HTTPException(status_code=400, detail="Signature must be a PNG or JPEG image.")
    optimized_data, optimized_mime = _optimize_logo_image(payload.data, detected_mime)
    profile.signature_data = optimized_data
    profile.signature_mime_type = optimized_mime
    db.commit()
    db.refresh(profile)
    return _company_to_out(profile)


@router.delete("/signature", response_model=CompanyProfileOut)
def remove_signature(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    profile: CompanyProfile = Depends(get_active_company),
):
    profile.signature_data = None
    profile.signature_mime_type = None
    db.commit()
    db.refresh(profile)
    return _company_to_out(profile)


# ---------------------------------------------------------------------------
# Terms & Conditions CRUD
# ---------------------------------------------------------------------------

@router.get("/terms", response_model=list[CompanyTermOut])
def list_terms(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    company: CompanyProfile = Depends(get_active_company),
):
    terms = (
        db.query(CompanyTerm)
        .filter(CompanyTerm.company_id == company.id)
        .order_by(CompanyTerm.serial_number)
        .all()
    )
    return [
        CompanyTermOut(id=t.id, company_id=t.company_id, serial_number=t.serial_number, content=t.content)
        for t in terms
    ]


@router.post("/terms", response_model=CompanyTermOut)
def create_term(
    payload: CompanyTermCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    company: CompanyProfile = Depends(get_active_company),
):
    max_serial = (
        db.query(func.coalesce(func.max(CompanyTerm.serial_number), 0))
        .filter(CompanyTerm.company_id == company.id)
        .scalar()
    )
    term = CompanyTerm(
        company_id=company.id,
        serial_number=max_serial + 1,
        content=payload.content.strip(),
    )
    db.add(term)
    db.commit()
    db.refresh(term)
    return CompanyTermOut(id=term.id, company_id=term.company_id, serial_number=term.serial_number, content=term.content)


@router.put("/terms/{term_id}", response_model=CompanyTermOut)
def update_term(
    term_id: int,
    payload: CompanyTermUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    company: CompanyProfile = Depends(get_active_company),
):
    term = (
        db.query(CompanyTerm)
        .filter(CompanyTerm.id == term_id, CompanyTerm.company_id == company.id)
        .first()
    )
    if not term:
        raise HTTPException(status_code=404, detail="Term not found")
    term.content = payload.content.strip()
    db.commit()
    db.refresh(term)
    return CompanyTermOut(id=term.id, company_id=term.company_id, serial_number=term.serial_number, content=term.content)


@router.delete("/terms/{term_id}", response_model=list[CompanyTermOut])
def delete_term(
    term_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    company: CompanyProfile = Depends(get_active_company),
):
    term = (
        db.query(CompanyTerm)
        .filter(CompanyTerm.id == term_id, CompanyTerm.company_id == company.id)
        .first()
    )
    if not term:
        raise HTTPException(status_code=404, detail="Term not found")
    db.delete(term)
    db.commit()
    # Re-sequence serial numbers
    _serial_company_terms(company.id, db)
    # Return updated list
    terms = (
        db.query(CompanyTerm)
        .filter(CompanyTerm.company_id == company.id)
        .order_by(CompanyTerm.serial_number)
        .all()
    )
    return [
        CompanyTermOut(id=t.id, company_id=t.company_id, serial_number=t.serial_number, content=t.content)
        for t in terms
    ]


from pydantic import BaseModel as _BaseModel


_GLYTETECH_TEMPLATES = {"glytetech_innovations", "glytetech_blue"}


def _ensure_template_allowed(profile: CompanyProfile, user: User, template_id: str) -> None:
    if template_id not in _GLYTETECH_TEMPLATES:
        return
    if getattr(profile, "allow_glytetech_templates", False):
        return
    from src.services.company_access import is_platform_admin

    if is_platform_admin(user):
        return
    raise HTTPException(
        status_code=403,
        detail="GlyteTech templates are reserved for GlyteTech accounts. Please select another template.",
    )


class PdfTemplateUpdate(_BaseModel):
    pdf_template: str
    pdf_accent_color: str = "#0f766e"
    pdf_custom_config: dict | None = None


@router.put("/template", response_model=CompanyProfileOut)
def update_pdf_template(
    payload: PdfTemplateUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    profile: CompanyProfile = Depends(get_active_company),
):
    _ensure_template_allowed(profile, current_user, payload.pdf_template)
    profile.pdf_template = payload.pdf_template
    profile.pdf_accent_color = payload.pdf_accent_color
    if payload.pdf_custom_config is not None:
        profile.pdf_custom_config = payload.pdf_custom_config
    db.commit()
    db.refresh(profile)
    return _company_to_out(profile)


class CompanyIntegrationsUpdate(_BaseModel):
    gstincheck_api_key: str | None = None
    eway_gsp_provider: str | None = None
    eway_portal_username: str | None = None
    eway_gsp_client_id: str | None = None
    eway_gsp_client_secret: str | None = None


def _mask_secret(val: str | None) -> str | None:
    s = (val or "").strip()
    if not s:
        return None
    if len(s) <= 6:
        return "*" * len(s)
    return f"{s[:3]}••••{s[-3:]}"


@router.get("/integrations", include_in_schema=False)
def get_company_integrations(
    _: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    profile: CompanyProfile = Depends(get_active_company),
):
    from src.core.config import settings

    comp_gst_key = (getattr(profile, "gstincheck_api_key", None) or "").strip()
    platform_gst_key = (getattr(settings, "GSTINCHECK_API_KEY", None) or "").strip()
    gsp_client_id = (getattr(profile, "eway_gsp_client_id", None) or "").strip()
    gsp_secret = (getattr(profile, "eway_gsp_client_secret", None) or "").strip()
    return {
        "gstincheck_api_key_configured": bool(comp_gst_key),
        "gstincheck_api_key_masked": _mask_secret(comp_gst_key),
        "platform_gstincheck_configured": bool(platform_gst_key),
        "eway_enabled": bool(profile.eway_enabled),
        "eway_gsp_provider": getattr(profile, "eway_gsp_provider", None) or "",
        "eway_portal_username": getattr(profile, "eway_portal_username", None) or "",
        "eway_gsp_client_id_masked": _mask_secret(gsp_client_id),
        "eway_gsp_client_secret_configured": bool(gsp_secret),
        "eway_gsp_configured": bool(gsp_client_id and gsp_secret),
    }


@router.put("/integrations", include_in_schema=False)
def update_company_integrations(
    payload: CompanyIntegrationsUpdate,
    db: Session = Depends(get_db),
    _: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    profile: CompanyProfile = Depends(get_active_company),
):
    if payload.gstincheck_api_key is not None:
        val = payload.gstincheck_api_key.strip()
        profile.gstincheck_api_key = val or None
    if payload.eway_gsp_provider is not None:
        profile.eway_gsp_provider = payload.eway_gsp_provider.strip() or None
    if payload.eway_portal_username is not None:
        profile.eway_portal_username = payload.eway_portal_username.strip() or None
    if payload.eway_gsp_client_id is not None:
        val = payload.eway_gsp_client_id.strip()
        profile.eway_gsp_client_id = val or None
    if payload.eway_gsp_client_secret is not None:
        val = payload.eway_gsp_client_secret.strip()
        profile.eway_gsp_client_secret = val or None
    db.commit()
    db.refresh(profile)
    return get_company_integrations(_=_, profile=profile)


class CompanyByoDbUpdate(BaseModel):
    db_mode: str = "shared"
    database_url: str | None = None


class CompanyByoDbTest(BaseModel):
    database_url: str | None = None


@router.get("/database")
def get_company_database_settings(
    _: User = Depends(require_company_role(UserRole.admin)),
    profile: CompanyProfile = Depends(get_active_company),
):
    return {
        "plan_tier": getattr(profile, "plan_tier", "free") or "free",
        "can_use_byo_db": (getattr(profile, "plan_tier", "free") or "free") == "enterprise",
        "db_mode": getattr(profile, "db_mode", "shared") or "shared",
        "has_custom_db": bool(
            (getattr(profile, "db_mode", "shared") or "shared") == "byo"
            and getattr(profile, "custom_database_url_enc", None)
        ),
        "db_last_checked_at": getattr(profile, "db_last_checked_at", None),
    }


@router.put("/database")
def update_company_database_settings(
    payload: CompanyByoDbUpdate,
    db: Session = Depends(get_db),
    _: User = Depends(require_company_role(UserRole.admin)),
    profile: CompanyProfile = Depends(get_active_company),
):
    if (getattr(profile, "plan_tier", "free") or "free") != "enterprise":
        raise HTTPException(
            status_code=403,
            detail="Bring-Your-Own Database is available on Enterprise plans. Contact support to upgrade.",
        )
    if payload.db_mode not in ("shared", "byo"):
        raise HTTPException(status_code=422, detail="db_mode must be 'shared' or 'byo'")

    from datetime import datetime, timezone
    from src.core.security import encrypt_value
    from src.services import byo_db

    if payload.db_mode == "shared":
        profile.db_mode = "shared"
    else:
        if payload.database_url and payload.database_url.strip():
            try:
                clean_url = byo_db.validate_database_url(payload.database_url)
                byo_db.test_database_connection(clean_url)
            except Exception as exc:
                raise HTTPException(status_code=400, detail=f"Database connection failed: {exc}") from exc
            profile.custom_database_url_enc = encrypt_value(clean_url)
            profile.db_last_checked_at = datetime.now(timezone.utc)
        elif not profile.custom_database_url_enc:
            raise HTTPException(status_code=400, detail="Provide a PostgreSQL connection URL first.")
        profile.db_mode = "byo"

    db.commit()
    db.refresh(profile)
    return {
        "plan_tier": profile.plan_tier,
        "can_use_byo_db": True,
        "db_mode": profile.db_mode,
        "has_custom_db": bool(profile.custom_database_url_enc),
        "db_last_checked_at": profile.db_last_checked_at,
    }


@router.post("/database/test")
def test_company_database_settings(
    payload: CompanyByoDbTest,
    db: Session = Depends(get_db),
    _: User = Depends(require_company_role(UserRole.admin)),
    profile: CompanyProfile = Depends(get_active_company),
):
    if (getattr(profile, "plan_tier", "free") or "free") != "enterprise":
        raise HTTPException(status_code=403, detail="Bring-Your-Own Database is available on Enterprise plans.")

    from datetime import datetime, timezone
    from src.core.security import decrypt_value
    from src.services import byo_db

    raw_url = payload.database_url.strip() if payload.database_url else None
    if not raw_url:
        if not profile.custom_database_url_enc:
            raise HTTPException(status_code=400, detail="Save or enter a database URL first.")
        raw_url = decrypt_value(profile.custom_database_url_enc)
    try:
        result = byo_db.test_database_connection(raw_url)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Connection failed: {exc}") from exc
    profile.db_last_checked_at = datetime.now(timezone.utc)
    db.commit()
    return result



@router.post("/database/init-schema")
def init_company_database_schema(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_company_role(UserRole.admin)),
    profile: CompanyProfile = Depends(get_active_company),
):
    if (getattr(profile, "plan_tier", "free") or "free") != "enterprise":
        raise HTTPException(status_code=403, detail="Bring-Your-Own Database is available on Enterprise plans.")
    if not profile.custom_database_url_enc:
        raise HTTPException(status_code=400, detail="Save a custom database URL first.")

    from datetime import datetime, timezone
    from src.core.security import decrypt_value
    from src.services import byo_db

    raw_url = decrypt_value(profile.custom_database_url_enc)
    try:
        result = byo_db.initialize_byo_schema(raw_url, company=profile, user=current_user)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Schema initialization failed: {exc}") from exc
    profile.db_last_checked_at = datetime.now(timezone.utc)
    db.commit()
    return result


class SupportAccessRequest(BaseModel):
    hours: int = 2
    scope: str = "read_only"


@router.get("/support-access")
def get_support_access_status(
    _: User = Depends(require_company_role(UserRole.admin)),
    profile: CompanyProfile = Depends(get_active_company),
):
    from datetime import datetime, timezone

    until = getattr(profile, "support_access_until", None)
    if until and until.tzinfo is None:
        until = until.replace(tzinfo=timezone.utc)
    active = bool(until and until > datetime.now(timezone.utc))
    return {
        "active": active,
        "support_access_until": until if active else None,
        "support_access_scope": getattr(profile, "support_access_scope", None) if active else None,
    }


@router.post("/support-access")
def grant_support_access(
    payload: SupportAccessRequest,
    db: Session = Depends(get_db),
    _: User = Depends(require_company_role(UserRole.admin)),
    profile: CompanyProfile = Depends(get_active_company),
):
    from datetime import datetime, timedelta, timezone

    if payload.scope not in ("read_only", "read_write"):
        raise HTTPException(status_code=422, detail="scope must be 'read_only' or 'read_write'")
    hours = max(1, min(int(payload.hours), 24))
    until = datetime.now(timezone.utc) + timedelta(hours=hours)
    profile.support_access_until = until
    profile.support_access_scope = payload.scope
    db.commit()
    db.refresh(profile)
    return {
        "active": True,
        "support_access_until": profile.support_access_until,
        "support_access_scope": profile.support_access_scope,
    }


@router.delete("/support-access")
def revoke_support_access(
    db: Session = Depends(get_db),
    _: User = Depends(require_company_role(UserRole.admin)),
    profile: CompanyProfile = Depends(get_active_company),
):
    profile.support_access_until = None
    profile.support_access_scope = None
    db.commit()
    return {"active": False, "support_access_until": None, "support_access_scope": None}


def _company_whatsapp_headers() -> dict[str, str]:
    secret = (settings.WHATSAPP_GATEWAY_SECRET or "").strip()
    return {"x-gateway-secret": secret} if secret else {}


def _ensure_whatsapp_paid(profile: CompanyProfile) -> None:
    from src.services.tenant_quotas import effective_features_for

    features = effective_features_for(profile)
    if not features.get("whatsapp_bot", False):
        raise HTTPException(
            status_code=403,
            detail="WhatsApp Baileys QR connection is available on Pro & Enterprise plans. Upgrade your plan to connect.",
        )


@router.get("/whatsapp/status")
def get_company_whatsapp_status(
    _: User = Depends(require_company_role(UserRole.admin)),
    profile: CompanyProfile = Depends(get_active_company),
):
    from src.services.tenant_quotas import effective_features_for

    allowed = bool(effective_features_for(profile).get("whatsapp_bot", False))
    prefs = {
        "auto_send_invoice": bool(getattr(profile, "whatsapp_auto_send_invoice", False)),
        "auto_send_receipt": bool(getattr(profile, "whatsapp_auto_send_receipt", False)),
    }
    if not allowed:
        return {"allowed": False, "configured": False, "connected": False, "state": "upgrade_required", **prefs}

    base = (settings.WHATSAPP_GATEWAY_URL or "").strip().rstrip("/")
    if not base:
        return {"allowed": True, "configured": False, "connected": False, "state": "not_configured", **prefs}

    import httpx
    try:
        resp = httpx.get(
            f"{base}/sessions/company_{profile.id}/status",
            headers=_company_whatsapp_headers(),
            timeout=5.0,
        )
        if resp.status_code >= 400:
            return {"allowed": True, "configured": True, "connected": False, "state": "error", "error": resp.text, **prefs}
        return {"allowed": True, "configured": True, **resp.json(), **prefs}
    except Exception as exc:
        return {"allowed": True, "configured": True, "connected": False, "state": "unreachable", "error": str(exc), **prefs}



class CompanyWhatsAppPrefsRequest(BaseModel):
    auto_send_invoice: bool | None = None
    auto_send_receipt: bool | None = None


@router.put("/whatsapp/preferences")
def update_company_whatsapp_preferences(
    payload: CompanyWhatsAppPrefsRequest,
    db: Session = Depends(get_db),
    _: User = Depends(require_company_role(UserRole.admin)),
    profile: CompanyProfile = Depends(get_active_company),
):
    _ensure_whatsapp_paid(profile)
    if payload.auto_send_invoice is not None:
        profile.whatsapp_auto_send_invoice = payload.auto_send_invoice
    if payload.auto_send_receipt is not None:
        profile.whatsapp_auto_send_receipt = payload.auto_send_receipt
    db.commit()
    db.refresh(profile)
    return {
        "auto_send_invoice": bool(profile.whatsapp_auto_send_invoice),
        "auto_send_receipt": bool(profile.whatsapp_auto_send_receipt),
    }


@router.post("/whatsapp/connect")
def connect_company_whatsapp(
    _: User = Depends(require_company_role(UserRole.admin)),
    profile: CompanyProfile = Depends(get_active_company),
):
    _ensure_whatsapp_paid(profile)
    base = (settings.WHATSAPP_GATEWAY_URL or "").strip().rstrip("/")
    if not base:
        raise HTTPException(status_code=400, detail="WhatsApp gateway is not configured on this server.")
    import httpx
    try:
        resp = httpx.post(
            f"{base}/sessions/company_{profile.id}/connect",
            headers=_company_whatsapp_headers(),
            timeout=10.0,
        )
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"WhatsApp gateway unreachable: {exc}") from exc
    if resp.status_code >= 400:
        raise HTTPException(status_code=502, detail=resp.text)
    return {"allowed": True, "configured": True, **resp.json()}


@router.post("/whatsapp/disconnect")
def disconnect_company_whatsapp(
    _: User = Depends(require_company_role(UserRole.admin)),
    profile: CompanyProfile = Depends(get_active_company),
):
    _ensure_whatsapp_paid(profile)
    base = (settings.WHATSAPP_GATEWAY_URL or "").strip().rstrip("/")
    if not base:
        raise HTTPException(status_code=400, detail="WhatsApp gateway is not configured on this server.")
    import httpx
    resp = httpx.post(
        f"{base}/sessions/company_{profile.id}/disconnect",
        headers=_company_whatsapp_headers(),
        timeout=5.0,
    )
    if resp.status_code >= 400:
        raise HTTPException(status_code=502, detail=resp.text)
    return resp.json()


@router.post("/database/migrate-and-clean")
def migrate_and_clean_company_database(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_company_role(UserRole.admin)),
    profile: CompanyProfile = Depends(get_active_company),
):
    if (getattr(profile, "plan_tier", "free") or "free") != "enterprise":
        raise HTTPException(status_code=403, detail="Bring-Your-Own Database is available on Enterprise plans.")
    if not profile.custom_database_url_enc:
        raise HTTPException(status_code=400, detail="Save a custom database URL first.")

    from datetime import datetime, timezone
    from src.core.security import decrypt_value
    from src.services import byo_db

    raw_url = decrypt_value(profile.custom_database_url_enc)
    try:
        res = byo_db.migrate_and_clean_company_db(db, profile, raw_url, owner_user=current_user)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Migration failed: {exc}") from exc

    profile.db_mode = "byo"
    profile.db_last_checked_at = datetime.now(timezone.utc)
    db.commit()
    return {"ok": True, **res}


class CompanyStorageUpdate(BaseModel):
    storage_mode: str = "shared"
    endpoint_url: str | None = None
    bucket_name: str | None = None
    access_key_id: str | None = None
    secret_access_key: str | None = None
    region: str = "auto"


@router.get("/storage")
def get_company_storage_settings(
    _: User = Depends(require_company_role(UserRole.admin)),
    profile: CompanyProfile = Depends(get_active_company),
):
    return {
        "plan_tier": getattr(profile, "plan_tier", "free") or "free",
        "can_use_byo_storage": (getattr(profile, "plan_tier", "free") or "free") == "enterprise",
        "storage_mode": getattr(profile, "storage_mode", "shared") or "shared",
        "has_custom_storage": bool(getattr(profile, "custom_storage_config_enc", None)),
        "storage_last_checked_at": getattr(profile, "storage_last_checked_at", None),
    }


@router.put("/storage")
def update_company_storage_settings(
    payload: CompanyStorageUpdate,
    db: Session = Depends(get_db),
    _: User = Depends(require_company_role(UserRole.admin)),
    profile: CompanyProfile = Depends(get_active_company),
):
    if (getattr(profile, "plan_tier", "free") or "free") != "enterprise":
        raise HTTPException(status_code=403, detail="Bring-Your-Own R2/S3 Storage is available on Enterprise plans.")
    if payload.storage_mode not in ("shared", "byo"):
        raise HTTPException(status_code=422, detail="storage_mode must be 'shared' or 'byo'")

    from datetime import datetime, timezone
    from src.services.object_storage import StorageConfig, encrypt_storage_config

    if payload.storage_mode == "shared":
        profile.storage_mode = "shared"
    else:
        if payload.endpoint_url and payload.bucket_name and payload.access_key_id and payload.secret_access_key:
            cfg = StorageConfig(
                endpoint_url=payload.endpoint_url.strip().rstrip("/"),
                bucket_name=payload.bucket_name.strip(),
                access_key_id=payload.access_key_id.strip(),
                secret_access_key=payload.secret_access_key.strip(),
                region=payload.region.strip() or "auto",
            )
            profile.custom_storage_config_enc = encrypt_storage_config(cfg)
            profile.storage_last_checked_at = datetime.now(timezone.utc)
        elif not profile.custom_storage_config_enc:
            raise HTTPException(status_code=400, detail="Provide endpoint_url, bucket_name, access_key_id, and secret_access_key.")
        profile.storage_mode = "byo"

    db.commit()
    db.refresh(profile)
    return {
        "plan_tier": profile.plan_tier,
        "can_use_byo_storage": True,
        "storage_mode": profile.storage_mode,
        "has_custom_storage": bool(profile.custom_storage_config_enc),
        "storage_last_checked_at": profile.storage_last_checked_at,
    }


@router.post("/storage/test")
def test_company_storage_settings(
    payload: CompanyStorageUpdate,
    db: Session = Depends(get_db),
    _: User = Depends(require_company_role(UserRole.admin)),
    profile: CompanyProfile = Depends(get_active_company),
):
    if (getattr(profile, "plan_tier", "free") or "free") != "enterprise":
        raise HTTPException(status_code=403, detail="Bring-Your-Own R2/S3 Storage is available on Enterprise plans.")

    from datetime import datetime, timezone
    from src.core.security import decrypt_value
    from src.services.object_storage import StorageConfig, parse_storage_config, test_storage_connection

    if payload.endpoint_url and payload.bucket_name and payload.access_key_id and payload.secret_access_key:
        cfg = StorageConfig(
            endpoint_url=payload.endpoint_url.strip().rstrip("/"),
            bucket_name=payload.bucket_name.strip(),
            access_key_id=payload.access_key_id.strip(),
            secret_access_key=payload.secret_access_key.strip(),
            region=payload.region.strip() or "auto",
        )
    elif profile.custom_storage_config_enc:
        cfg = parse_storage_config(decrypt_value(profile.custom_storage_config_enc))
    else:
        raise HTTPException(status_code=400, detail="Enter or save storage credentials first.")

    try:
        res = test_storage_connection(cfg)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Storage connection failed: {exc}") from exc
    profile.storage_last_checked_at = datetime.now(timezone.utc)
    db.commit()
    return res


@router.post("/storage/migrate-and-clean")
def migrate_and_clean_company_storage_route(
    db: Session = Depends(get_db),
    _: User = Depends(require_company_role(UserRole.admin)),
    profile: CompanyProfile = Depends(get_active_company),
):
    if (getattr(profile, "plan_tier", "free") or "free") != "enterprise":
        raise HTTPException(status_code=403, detail="Bring-Your-Own R2/S3 Storage is available on Enterprise plans.")
    if not profile.custom_storage_config_enc:
        raise HTTPException(status_code=400, detail="Save your BYO R2/S3 credentials first.")

    from datetime import datetime, timezone
    from src.core.security import decrypt_value
    from src.services.object_storage import (
        get_default_platform_storage_config,
        migrate_and_clean_company_storage,
        parse_storage_config,
    )

    target_cfg = parse_storage_config(decrypt_value(profile.custom_storage_config_enc))
    source_cfg = get_default_platform_storage_config()
    try:
        res = migrate_and_clean_company_storage(profile, target_cfg, source_cfg=source_cfg)
    except Exception as exc:
        raise HTTPException(status_code=400, detail=f"Storage migration failed: {exc}") from exc

    profile.storage_mode = "byo"
    profile.storage_last_checked_at = datetime.now(timezone.utc)
    db.commit()
    return {"ok": True, **res}



class CompanyWhatsAppTestRequest(BaseModel):
    to: str
    message: str


@router.post("/whatsapp/test")
def test_company_whatsapp(
    payload: CompanyWhatsAppTestRequest,
    _: User = Depends(require_company_role(UserRole.admin)),
    profile: CompanyProfile = Depends(get_active_company),
):
    _ensure_whatsapp_paid(profile)
    base = (settings.WHATSAPP_GATEWAY_URL or "").strip().rstrip("/")
    if not base:
        raise HTTPException(status_code=400, detail="WhatsApp gateway is not configured on this server.")
    import httpx
    resp = httpx.post(
        f"{base}/sessions/company_{profile.id}/send",
        headers=_company_whatsapp_headers(),
        json={"to": payload.to, "message": payload.message},
        timeout=10.0,
    )
    if resp.status_code >= 400:
        raise HTTPException(status_code=502, detail=resp.text)
    return resp.json()


