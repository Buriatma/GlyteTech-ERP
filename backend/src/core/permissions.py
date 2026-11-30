"""Granular module/action permissions and role presets for GlyteTech-ERP."""

from __future__ import annotations

from typing import Any

from src.models.user import UserRole

PERMISSION_MODULES: list[dict[str, Any]] = [
    {
        "key": "dashboard",
        "label": "Dashboard & Overview",
        "actions": ["view"],
    },
    {
        "key": "invoices",
        "label": "Invoices & Purchases",
        "actions": ["view", "create", "edit", "delete"],
    },
    {
        "key": "quotations",
        "label": "Quotations",
        "actions": ["view", "create", "edit", "delete"],
    },
    {
        "key": "delivery_challans",
        "label": "Delivery Challans",
        "actions": ["view", "create", "edit", "delete"],
    },
    {
        "key": "credit_notes",
        "label": "Credit & Debit Notes",
        "actions": ["view", "create", "edit", "delete"],
    },
    {
        "key": "payments",
        "label": "Payments & Cash/Bank",
        "actions": ["view", "create", "edit", "delete"],
    },
    {
        "key": "ledgers",
        "label": "Ledgers & Parties",
        "actions": ["view", "create", "edit", "delete"],
    },
    {
        "key": "catalogue",
        "label": "Products, Stock & BOM",
        "actions": ["view", "create", "edit", "delete"],
    },
    {
        "key": "reports",
        "label": "Reports, GST & Analytics",
        "actions": ["view", "export"],
    },
    {
        "key": "settings_company",
        "label": "Company Profile & Series",
        "actions": ["view", "edit"],
    },
    {
        "key": "settings_users",
        "label": "Users & Permissions",
        "actions": ["view", "create", "edit", "delete"],
    },
    {
        "key": "settings_email",
        "label": "Email & SMTP",
        "actions": ["view", "edit"],
    },
    {
        "key": "settings_backups",
        "label": "Database Backups",
        "actions": ["view", "create", "restore"],
    },
    {
        "key": "settings_api_keys",
        "label": "API Keys & Integrations",
        "actions": ["view", "create", "delete"],
    },
]

_MODULE_ACTIONS: dict[str, list[str]] = {
    m["key"]: m["actions"] for m in PERMISSION_MODULES
}


def _build_full_permissions(enabled: bool) -> dict[str, dict[str, bool]]:
    return {
        m["key"]: {action: enabled for action in m["actions"]}
        for m in PERMISSION_MODULES
    }


def _preset_manager() -> dict[str, dict[str, bool]]:
    perms = _build_full_permissions(True)
    for restricted in ("settings_users", "settings_email", "settings_backups", "settings_api_keys"):
        perms[restricted] = {a: False for a in _MODULE_ACTIONS[restricted]}
    return perms


def _preset_staff() -> dict[str, dict[str, bool]]:
    perms = _build_full_permissions(False)
    perms["dashboard"] = {"view": True}
    perms["invoices"] = {"view": True, "create": True, "edit": False, "delete": False}
    perms["quotations"] = {"view": True, "create": True, "edit": False, "delete": False}
    perms["delivery_challans"] = {"view": True, "create": True, "edit": False, "delete": False}
    perms["credit_notes"] = {"view": True, "create": False, "edit": False, "delete": False}
    perms["payments"] = {"view": True, "create": True, "edit": False, "delete": False}
    perms["ledgers"] = {"view": True, "create": True, "edit": False, "delete": False}
    perms["catalogue"] = {"view": True, "create": False, "edit": False, "delete": False}
    perms["reports"] = {"view": True, "export": False}
    return perms


def _preset_viewer() -> dict[str, dict[str, bool]]:
    perms = _build_full_permissions(False)
    for module in PERMISSION_MODULES:
        key = module["key"]
        perms[key] = {action: action == "view" for action in module["actions"]}
    for restricted in ("settings_users", "settings_email", "settings_backups", "settings_api_keys"):
        perms[restricted] = {action: False for action in _MODULE_ACTIONS[restricted]}
    return perms


ROLE_PERMISSION_PRESETS: dict[UserRole, dict[str, dict[str, bool]]] = {
    UserRole.admin: _build_full_permissions(True),
    UserRole.manager: _preset_manager(),
    UserRole.staff: _preset_staff(),
    UserRole.viewer: _preset_viewer(),
}


def sanitize_permissions(raw: dict[str, Any] | None) -> dict[str, dict[str, bool]] | None:
    """Validate and normalize a custom permissions map against known modules/actions."""
    if raw is None:
        return None
    normalized: dict[str, dict[str, bool]] = {}
    for module_key, allowed_actions in _MODULE_ACTIONS.items():
        mod_val = raw.get(module_key)
        if not isinstance(mod_val, dict):
            mod_val = {}
        normalized[module_key] = {
            action: bool(mod_val.get(action, False))
            for action in allowed_actions
        }
    return normalized


def resolve_permissions(
    role: UserRole | None,
    custom_permissions: dict[str, Any] | None = None,
) -> dict[str, dict[str, bool]]:
    """Return effective permissions for a user, falling back to role presets."""
    effective_role = role or UserRole.staff
    preset = ROLE_PERMISSION_PRESETS.get(effective_role, ROLE_PERMISSION_PRESETS[UserRole.staff])
    if not custom_permissions or not isinstance(custom_permissions, dict):
        return {k: dict(v) for k, v in preset.items()}

    resolved: dict[str, dict[str, bool]] = {}
    for module_key, allowed_actions in _MODULE_ACTIONS.items():
        preset_mod = preset.get(module_key, {})
        custom_mod = custom_permissions.get(module_key)
        if isinstance(custom_mod, dict):
            resolved[module_key] = {
                action: bool(custom_mod.get(action, preset_mod.get(action, False)))
                for action in allowed_actions
            }
        else:
            resolved[module_key] = {
                action: bool(preset_mod.get(action, False))
                for action in allowed_actions
            }
    return resolved


def user_has_permission(
    role: UserRole | None,
    custom_permissions: dict[str, Any] | None,
    module: str,
    action: str,
) -> bool:
    """Check whether a user has ``action`` on ``module``."""
    # Company admins are the authority for membership and access management.
    # A stale/custom map must never lock the company owner out of Users & Permissions.
    if role == UserRole.admin:
        return True
    resolved = resolve_permissions(role, custom_permissions)
    return bool(resolved.get(module, {}).get(action, False))
