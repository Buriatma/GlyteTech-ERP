from fastapi import APIRouter, Depends, Query
from sqlalchemy.orm import Session

from src.api.deps import get_active_company, require_company_role
from src.db.session import get_db
from src.models.audit_log import AuditLog
from src.models.company import CompanyProfile
from src.models.user import User, UserRole
from src.schemas.audit_log import AuditLogOut

router = APIRouter()


@router.get("/", response_model=list[AuditLogOut])
def list_audit_logs(
    limit: int = Query(50, ge=1, le=200),
    offset: int = Query(0, ge=0),
    entity_type: str | None = Query(None, max_length=40),
    action: str | None = Query(None, pattern="^(created|updated|deleted)$"),
    db: Session = Depends(get_db),
    _: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    company: CompanyProfile = Depends(get_active_company),
):
    query = db.query(AuditLog, User.full_name).outerjoin(User, User.id == AuditLog.actor_user_id).filter(AuditLog.company_id == company.id)
    if entity_type:
        query = query.filter(AuditLog.entity_type == entity_type)
    if action:
        query = query.filter(AuditLog.action == action)
    rows = query.order_by(AuditLog.created_at.desc(), AuditLog.id.desc()).offset(offset).limit(limit).all()
    return [
        {
            "id": row.id,
            "created_at": row.created_at,
            "actor_user_id": row.actor_user_id,
            "actor_name": actor_name,
            "action": row.action,
            "entity_type": row.entity_type,
            "entity_id": row.entity_id,
            "summary": row.summary,
            "changes": row.changes or {},
        }
        for row, actor_name in rows
    ]
