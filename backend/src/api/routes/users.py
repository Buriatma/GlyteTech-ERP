from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from src.api.deps import require_permission
from src.core.permissions import (
    PERMISSION_MODULES,
    ROLE_PERMISSION_PRESETS,
    resolve_permissions,
    sanitize_permissions,
)
from src.core.security import get_password_hash
from src.db.session import get_db
from src.models.user import User, UserRole
from src.schemas.user import UserCreate, UserOut, UserUpdate

router = APIRouter()


def _to_user_out(user: User) -> UserOut:
    out = UserOut.model_validate(user)
    out.company_role = user.role
    out.permissions = resolve_permissions(user.role, user.permissions)
    return out


def _active_admin_count(db: Session, exclude_user_id: int | None = None) -> int:
    query = db.query(User).filter(
        User.role == UserRole.admin,
        User.is_active.is_(True),
    )
    if exclude_user_id is not None:
        query = query.filter(User.id != exclude_user_id)
    return query.count()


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
):
    custom_perms = sanitize_permissions(payload.permissions) if payload.permissions is not None else None
    user = User(
        email=payload.email.strip().lower(),
        full_name=payload.full_name.strip(),
        hashed_password=get_password_hash(payload.password),
        role=payload.role,
        permissions=custom_perms,
        # An operator vouches for the address they typed; nothing to verify.
        email_verified_at=datetime.now(timezone.utc),
    )
    db.add(user)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(
            status_code=409, detail="User with this email already exists."
        )
    db.refresh(user)
    return _to_user_out(user)


@router.get("", response_model=list[UserOut], include_in_schema=False)
@router.get("/", response_model=list[UserOut])
def list_users(
    db: Session = Depends(get_db),
    _: User = Depends(require_permission("settings_users", "view")),
):
    users = db.query(User).order_by(User.id.asc()).all()
    return [_to_user_out(u) for u in users]


@router.put("/{user_id}", response_model=UserOut)
def update_user(
    user_id: int,
    payload: UserUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("settings_users", "edit")),
):
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found.")

    was_active_admin = user.role == UserRole.admin and user.is_active
    next_role = payload.role if payload.role is not None else user.role
    next_active = payload.is_active if payload.is_active is not None else user.is_active

    if was_active_admin and (next_role != UserRole.admin or not next_active):
        if _active_admin_count(db, exclude_user_id=user.id) == 0:
            raise HTTPException(
                status_code=400,
                detail="Cannot demote or deactivate the last active admin.",
            )

    if payload.full_name is not None:
        user.full_name = payload.full_name.strip()
    if payload.role is not None:
        user.role = payload.role
        # If role changed without explicit permissions in this payload, reset to new role preset
        if payload.permissions is None:
            user.permissions = None
    if payload.is_active is not None:
        if user.id == current_user.id and not payload.is_active:
            raise HTTPException(status_code=400, detail="You cannot deactivate your own account.")
        user.is_active = payload.is_active
        if not payload.is_active:
            user.sessions_valid_after = datetime.now(timezone.utc)
    if payload.password is not None:
        user.hashed_password = get_password_hash(payload.password)
        user.sessions_valid_after = datetime.now(timezone.utc)
    if payload.permissions is not None:
        user.permissions = sanitize_permissions(payload.permissions)

    db.commit()
    db.refresh(user)
    return _to_user_out(user)


@router.delete("/{user_id}")
def delete_user(
    user_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("settings_users", "delete")),
):
    if user_id == current_user.id:
        raise HTTPException(status_code=400, detail="You cannot remove your own account.")

    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="User not found.")

    if user.role == UserRole.admin and user.is_active:
        if _active_admin_count(db, exclude_user_id=user.id) == 0:
            raise HTTPException(
                status_code=400,
                detail="Cannot remove the last active admin.",
            )

    db.delete(user)
    db.commit()
    return {"message": "User removed successfully."}
