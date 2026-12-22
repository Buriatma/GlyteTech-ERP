from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from src.api.deps import get_active_company, require_permission
from src.core.permissions import (
    PERMISSION_MODULES,
    ROLE_PERMISSION_PRESETS,
    resolve_permissions,
    sanitize_permissions,
)
from src.core.security import get_password_hash
from src.db.session import get_db
from src.models.company import CompanyProfile
from src.models.company_membership import CompanyMembership
from src.models.user import User, UserRole
from src.services.company_access import add_membership
from src.schemas.user import UserCreate, UserOut, UserUpdate

router = APIRouter()


def _to_user_out(
    user: User,
    membership: CompanyMembership,
    active_company: CompanyProfile | None = None,
) -> UserOut:
    out = UserOut.model_validate(user)
    role = membership.role
    perms = membership.permissions
    out.role = role
    out.company_role = role
    out.company_id = membership.company_id
    out.company_name = active_company.name if active_company is not None else None
    out.permissions = resolve_permissions(role, perms)
    out.is_active = bool(user.is_active and membership.is_active)
    return out


@router.get("/permissions-schema", include_in_schema=False)
def get_permissions_schema(
    _: User = Depends(require_permission("settings_users", "view")),
):
    return {
        "modules": PERMISSION_MODULES,
        "presets": {
            role.value: perms for role, perms in ROLE_PERMISSION_PRESETS.items()
        },
    }


@router.post("", response_model=UserOut, include_in_schema=False)
@router.post("/", response_model=UserOut)
def create_user(
    payload: UserCreate,
    db: Session = Depends(get_db),
    _: User = Depends(require_permission("settings_users", "create")),
    active_company: CompanyProfile = Depends(get_active_company),
):
    custom_perms = sanitize_permissions(payload.permissions) if payload.permissions is not None else None
    normalized_email = payload.email.strip().lower()
    existing_user = db.query(User).filter(User.email == normalized_email).first()
    if existing_user is not None:
        if not existing_user.is_active:
            raise HTTPException(status_code=400, detail="This account is inactive. Reactivate it before adding company access.")
        existing_membership = db.query(CompanyMembership).filter(
            CompanyMembership.user_id == existing_user.id,
            CompanyMembership.company_id == active_company.id,
        ).first()
        if existing_membership is not None and existing_membership.is_active:
            raise HTTPException(status_code=409, detail="This user already has access to the selected company.")
        from src.services.tenant_quotas import check_user_quota

        check_user_quota(db, active_company)
        membership = (
            existing_membership
            if existing_membership is not None
            else add_membership(db, existing_user, active_company, payload.role)
        )
        membership.role = payload.role
        membership.is_active = True
        membership.permissions = custom_perms
        db.commit()
        db.refresh(existing_user)
        db.refresh(membership)
        try:
            from src.services import byo_db

            byo_db.sync_user_to_tenant_db(active_company, existing_user)
        except Exception:
            pass
        return _to_user_out(existing_user, membership, active_company)

    if not payload.password or not payload.full_name or not payload.full_name.strip():
        raise HTTPException(status_code=422, detail="Enter a full name and password when creating a new account.")

    from src.services.tenant_quotas import check_user_quota

    check_user_quota(db, active_company)

    user = User(
        email=normalized_email,
        full_name=payload.full_name.strip(),
        hashed_password=get_password_hash(payload.password) if payload.password else None,
        # Company roles and permissions live on the membership. The account-level
        # role is reserved for deployment-wide platform administration.
        role=UserRole.staff,
        permissions=None,
        # An operator vouches for the address they typed; nothing to verify.
        email_verified_at=datetime.now(timezone.utc),
    )
    db.add(user)
    try:
        db.flush()
        membership = add_membership(db, user, active_company, payload.role)
        membership.permissions = custom_perms
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=409, detail="User with this email already exists."
        )
    db.refresh(user)
    try:
        from src.services import byo_db

        byo_db.sync_user_to_tenant_db(active_company, user)
    except Exception:
        pass
    return _to_user_out(user, membership, active_company)


@router.get("", response_model=list[UserOut], include_in_schema=False)
@router.get("/", response_model=list[UserOut])
def list_users(
    db: Session = Depends(get_db),
    _: User = Depends(require_permission("settings_users", "view")),
    active_company: CompanyProfile = Depends(get_active_company),
):
    rows = (
        db.query(User, CompanyMembership)
        .join(CompanyMembership, CompanyMembership.user_id == User.id)
        .filter(CompanyMembership.company_id == active_company.id)
        .order_by(User.id.asc())
        .all()
    )
    return [_to_user_out(user, membership, active_company) for user, membership in rows]


@router.put("/{user_id}", response_model=UserOut)
def update_user(
    user_id: int,
    payload: UserUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("settings_users", "edit")),
    active_company: CompanyProfile = Depends(get_active_company),
):
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found.")

    membership = db.query(CompanyMembership).filter(
        CompanyMembership.user_id == user.id,
        CompanyMembership.company_id == active_company.id,
    ).with_for_update().first()
    if membership is None:
        raise HTTPException(status_code=404, detail="User does not belong to this company.")

    current_role = membership.role
    current_active = membership.is_active
    was_active_admin = current_role == UserRole.admin and current_active and user.is_active
    next_role = payload.role if payload.role is not None else current_role
    next_active = payload.is_active if payload.is_active is not None else current_active

    if was_active_admin and (next_role != UserRole.admin or not next_active):
        admin_count = db.query(CompanyMembership).join(User, User.id == CompanyMembership.user_id).filter(
            CompanyMembership.company_id == active_company.id,
            CompanyMembership.role == UserRole.admin,
            CompanyMembership.is_active.is_(True),
            CompanyMembership.user_id != user.id,
            User.is_active.is_(True),
        ).count()
        if admin_count == 0:
            raise HTTPException(
                status_code=400,
                detail="Cannot demote or deactivate the last active admin.",
            )

    if payload.full_name is not None:
        user.full_name = payload.full_name.strip()
    if payload.role is not None:
        membership.role = payload.role
        if payload.permissions is None:
            membership.permissions = None
    if payload.is_active is not None:
        if user.id == current_user.id and not payload.is_active:
            raise HTTPException(status_code=400, detail="You cannot deactivate your own account.")
        membership.is_active = payload.is_active
    if payload.password is not None:
        user.hashed_password = get_password_hash(payload.password)
        user.sessions_valid_after = datetime.now(timezone.utc)
    if payload.permissions is not None:
        membership.permissions = sanitize_permissions(payload.permissions)

    db.commit()
    db.refresh(user)
    try:
        from src.services import byo_db

        byo_db.sync_user_to_tenant_db(active_company, user)
    except Exception:
        pass
    return _to_user_out(user, membership, active_company)


@router.delete("/{user_id}")
def delete_user(
    user_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("settings_users", "delete")),
    active_company: CompanyProfile = Depends(get_active_company),
):
    if user_id == current_user.id:
        raise HTTPException(status_code=400, detail="You cannot remove your own account.")

    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found.")

    membership = db.query(CompanyMembership).filter(
        CompanyMembership.user_id == user_id,
        CompanyMembership.company_id == active_company.id,
    ).first()
    if membership is None:
        raise HTTPException(status_code=404, detail="User does not belong to this company.")
    if membership.role == UserRole.admin and membership.is_active:
        admin_count = db.query(CompanyMembership).join(User, User.id == CompanyMembership.user_id).filter(
            CompanyMembership.company_id == active_company.id,
            CompanyMembership.role == UserRole.admin,
            CompanyMembership.is_active.is_(True),
            CompanyMembership.user_id != user_id,
            User.is_active.is_(True),
        ).count()
        if admin_count == 0:
            raise HTTPException(status_code=400, detail="Cannot remove the last active company admin.")
    db.delete(membership)
    db.commit()
    return {"message": "User removed from this company."}
