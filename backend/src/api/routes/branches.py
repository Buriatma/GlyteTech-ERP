"""Multi-Branch / Warehouse management routes for Enterprise GST businesses."""

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from src.api.deps import get_active_company, get_tenant_db, require_company_role
from src.models.branch import CompanyBranch
from src.models.company import CompanyProfile
from src.models.user import User, UserRole

router = APIRouter()


class BranchCreateRequest(BaseModel):
    name: str = Field(min_length=2, max_length=160)
    code: str = Field(min_length=1, max_length=32)
    gstin: str | None = Field(default=None, max_length=20)
    address: str | None = Field(default=None, max_length=500)
    state_code: str | None = Field(default=None, max_length=8)
    is_default: bool = False


class BranchUpdateRequest(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=160)
    code: str | None = Field(default=None, min_length=1, max_length=32)
    gstin: str | None = Field(default=None, max_length=20)
    address: str | None = Field(default=None, max_length=500)
    state_code: str | None = Field(default=None, max_length=8)
    is_default: bool | None = None
    is_active: bool | None = None


def _serialize_branch(b: CompanyBranch) -> dict[str, object]:
    return {
        "id": b.id,
        "company_id": b.company_id,
        "name": b.name,
        "code": b.code,
        "gstin": b.gstin,
        "address": b.address,
        "state_code": b.state_code,
        "is_default": bool(b.is_default),
        "is_active": bool(b.is_active),
        "created_at": b.created_at,
    }


@router.get("")
def list_branches(
    db: Session = Depends(get_tenant_db),
    _: User = Depends(require_company_role(UserRole.admin, UserRole.manager, UserRole.staff, UserRole.viewer)),
    company: CompanyProfile = Depends(get_active_company),
):
    rows = (
        db.query(CompanyBranch)
        .filter(CompanyBranch.company_id == company.id)
        .order_by(CompanyBranch.is_default.desc(), CompanyBranch.id.asc())
        .all()
    )
    return {"items": [_serialize_branch(b) for b in rows]}


@router.post("")
def create_branch(
    payload: BranchCreateRequest,
    db: Session = Depends(get_tenant_db),
    _: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    company: CompanyProfile = Depends(get_active_company),
):
    if payload.is_default:
        db.query(CompanyBranch).filter(CompanyBranch.company_id == company.id).update({"is_default": False})
    branch = CompanyBranch(
        company_id=company.id,
        name=payload.name.strip(),
        code=payload.code.strip().upper(),
        gstin=payload.gstin.strip().upper() if payload.gstin else None,
        address=payload.address.strip() if payload.address else None,
        state_code=payload.state_code.strip() if payload.state_code else None,
        is_default=payload.is_default,
        is_active=True,
    )
    db.add(branch)
    db.commit()
    db.refresh(branch)
    return _serialize_branch(branch)


@router.patch("/{branch_id}")
def update_branch(
    branch_id: int,
    payload: BranchUpdateRequest,
    db: Session = Depends(get_tenant_db),
    _: User = Depends(require_company_role(UserRole.admin, UserRole.manager)),
    company: CompanyProfile = Depends(get_active_company),
):
    branch = db.query(CompanyBranch).filter(CompanyBranch.id == branch_id, CompanyBranch.company_id == company.id).first()
    if branch is None:
        raise HTTPException(status_code=404, detail="Branch not found")
    data = payload.model_dump(exclude_unset=True)
    if data.get("is_default"):
        db.query(CompanyBranch).filter(CompanyBranch.company_id == company.id).update({"is_default": False})
    for k, v in data.items():
        setattr(branch, k, v)
    db.commit()
    db.refresh(branch)
    return _serialize_branch(branch)


@router.delete("/{branch_id}")
def delete_branch(
    branch_id: int,
    db: Session = Depends(get_tenant_db),
    _: User = Depends(require_company_role(UserRole.admin)),
    company: CompanyProfile = Depends(get_active_company),
):
    branch = db.query(CompanyBranch).filter(CompanyBranch.id == branch_id, CompanyBranch.company_id == company.id).first()
    if branch is None:
        raise HTTPException(status_code=404, detail="Branch not found")
    db.delete(branch)
    db.commit()
    return {"ok": True}
