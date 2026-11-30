from src.core.permissions import user_has_permission
from src.models.user import UserRole


def test_admin_retains_access_when_saved_custom_permissions_deny_users():
    assert user_has_permission(
        UserRole.admin,
        {"settings_users": {"view": False, "create": False}},
        "settings_users",
        "view",
    )
