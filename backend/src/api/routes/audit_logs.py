from fastapi import APIRouter, Depends, Query
from sqlalchemy import distinct
from sqlalchemy.orm import Session

from src.api.deps import get_tenant_db, get_active_company, require_company_role
from src.db.session import get_db
from src.models.audit_log import AuditLog
from src.models.company import CompanyProfile
from src.models.user import User, UserRole
from src.schemas.audit_log import AuditLogOut

router = APIRouter()


@router.get("/filters")
def list_audit_filters(
    db: Session = Depends(get_tenant_db),
    _: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    company: CompanyProfile = Depends(get_active_company),
):
    categories = [
        row[0]
        for row in db.query(distinct(AuditLog.entity_type))
        .filter(AuditLog.company_id == company.id)
        .order_by(AuditLog.entity_type.asc())
        .all()
        if row[0]
    ]
    user_rows = (
        db.query(User.id, User.full_name, User.email)
        .join(AuditLog, AuditLog.actor_user_id == User.id)
        .filter(AuditLog.company_id == company.id)
        .distinct()
        .order_by(User.full_name.asc())
        .all()
    )
    return {
        "categories": categories,
        "users": [
            {"id": uid, "name": full_name or email or f"User #{uid}", "email": email}
            for uid, full_name, email in user_rows
        ],
    }


@router.get("/", response_model=list[AuditLogOut])
def list_audit_logs(
    limit: int = Query(500, ge=1, le=500),
    offset: int = Query(0, ge=0),
    entity_type: str | None = Query(None, max_length=40),
    action: str | None = Query(None, pattern="^(created|updated|deleted)$"),
    actor_user_id: int | None = Query(None),
    db: Session = Depends(get_tenant_db),
    _: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    company: CompanyProfile = Depends(get_active_company),
):
    query = (
        db.query(AuditLog, User.full_name, User.email)
        .outerjoin(User, User.id == AuditLog.actor_user_id)
        .filter(AuditLog.company_id == company.id)
    )
    if entity_type:
        query = query.filter(AuditLog.entity_type == entity_type)
    if action:
        query = query.filter(AuditLog.action == action)
    if actor_user_id is not None:
        query = query.filter(AuditLog.actor_user_id == actor_user_id)
    rows = query.order_by(AuditLog.created_at.desc(), AuditLog.id.desc()).offset(offset).limit(limit).all()
    return [
        {
            "id": row.id,
            "created_at": row.created_at,
            "actor_user_id": row.actor_user_id,
            "actor_name": actor_name or actor_email,
            "action": row.action,
            "entity_type": row.entity_type,
            "entity_id": row.entity_id,
            "summary": row.summary,
            "changes": row.changes or {},
        }
        for row, actor_name, actor_email in rows
    ]
