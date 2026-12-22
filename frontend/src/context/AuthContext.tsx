import { useEffect } from 'react';
import { useShallow } from 'zustand/shallow';
import type { AuthToken, PermissionMap, UserProfile } from '../types/api';
import { deriveIsAdmin } from '../utils/authRole';
import { useAuthStore } from '../store/useAuthStore';

type AuthContextType = {
  token: string | null;
  userEmail: string | null;
  userRole: UserProfile['role'] | null;
  companyRole: UserProfile['role'] | null;
  /** Admin of the active company (not necessarily of the platform). */
  isAdmin: boolean;
  /** Runs the deployment itself: SMTP, backups. See require_platform_admin. */
  canManagePlatform: boolean;
  platformRole: UserProfile['platform_role'];
  platformPermissions: string[];
  hasPlatformPermission: (permission: string) => boolean;
  permissions: PermissionMap;
  hasPermission: (module: string, action: string) => boolean;
  /** /auth/me has answered; until then the role fields above are placeholders. */
  profileLoaded: boolean;
  isAuthenticated: boolean;
  setSession: (tokens: AuthToken) => Promise<void>;
  login: (email: string, password: string, totpCode?: string) => Promise<void>;
  logout: () => void;
};

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const { token, hydrateUserRole, setUserRole } = useAuthStore(useShallow((s) => ({
    token: s.token,
    hydrateUserRole: s.hydrateUserRole,
    setUserRole: s.setUserRole,
  })));

  useEffect(() => {
    if (!token) {
      setUserRole(null);
      return;
    }
    void hydrateUserRole();
  }, [token, hydrateUserRole, setUserRole]);

  return <>{children}</>;
}

export function useAuth() {
  const state = useAuthStore(useShallow((s) => ({
    token: s.token,
    userEmail: s.userEmail,
    userRole: s.userRole,
    companyRole: s.companyRole,
    canManagePlatform: s.canManagePlatform,
    platformRole: s.platformRole,
    platformPermissions: s.platformPermissions,
    permissions: s.permissions,
    profileLoaded: s.profileLoaded,
    setSession: s.setSession,
    login: s.login,
    logout: s.logout,
  })));

  const isAdmin = deriveIsAdmin(state.companyRole, state.userRole);

  return {
    ...state,
    isAdmin,
    hasPlatformPermission: (permission: string) => {
      if (!state.canManagePlatform) return false;
      if (!state.platformPermissions || state.platformPermissions.length === 0) return true;
      return state.platformPermissions.includes(permission);
    },
    hasPermission: (module: string, action: string) => {
      if (isAdmin) return true;
      if (state.permissions && state.permissions[module] && action in state.permissions[module]) {
        return Boolean(state.permissions[module][action]);
      }
      return isAdmin;
    },
    isAuthenticated: Boolean(state.token),
  } as AuthContextType;
}
