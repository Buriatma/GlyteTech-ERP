import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Shield, Trash2, UserCheck, UserX } from 'lucide-react';
import api from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { fetchCompanyProfile } from '../../features/invoices/api';
import type {
  PermissionMap,
  PermissionModuleSpec,
  PermissionsSchemaResponse,
  UserProfile,
} from '../../types/api';

type UserRole = 'admin' | 'manager' | 'staff' | 'viewer';

type UserFormState = {
  full_name: string;
  email: string;
  password: string;
  role: UserRole;
  is_active: boolean;
  permissions: PermissionMap;
};

const ACTION_LABELS: Record<string, string> = {
  view: 'View',
  create: 'Create',
  edit: 'Edit',
  delete: 'Delete',
  export: 'Export',
  restore: 'Restore',
};

function clonePermissions(perms: PermissionMap | undefined): PermissionMap {
  if (!perms) return {};
  const copy: PermissionMap = {};
  for (const [mod, actions] of Object.entries(perms)) {
    copy[mod] = { ...actions };
  }
  return copy;
}

function countEnabledPermissions(perms: PermissionMap | undefined): number {
  if (!perms) return 0;
  let total = 0;
  for (const actions of Object.values(perms)) {
    for (const allowed of Object.values(actions)) {
      if (allowed) total += 1;
    }
  }
  return total;
}

function getApiErrorMessage(err: unknown, fallback: string): string {
  const detail = (err as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
  return typeof detail === 'string' && detail.trim() ? detail : fallback;
}

export default function UsersPermissionsPage() {
  const queryClient = useQueryClient();
  const { userEmail, hasPermission } = useAuth();
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [modalMode, setModalMode] = useState<'create' | 'edit' | null>(null);
  const [editingUser, setEditingUser] = useState<UserProfile | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<UserProfile | null>(null);

  const [form, setForm] = useState<UserFormState>({
    full_name: '',
    email: '',
    password: '',
    role: 'staff',
    is_active: true,
    permissions: {},
  });

  const canCreate = hasPermission('settings_users', 'create');
  const canEdit = hasPermission('settings_users', 'edit');
  const canDelete = hasPermission('settings_users', 'delete');

  const usersQuery = useQuery({
    queryKey: ['users'],
    queryFn: async () => (await api.get<UserProfile[]>('/users/')).data,
  });

  const companyQuery = useQuery({
    queryKey: ['company', 'profile'],
    queryFn: fetchCompanyProfile,
    staleTime: 60_000,
  });

  const schemaQuery = useQuery({
    queryKey: ['users-permissions-schema'],
    queryFn: async () => (await api.get<PermissionsSchemaResponse>('/users/permissions-schema')).data,
  });

  const modules: PermissionModuleSpec[] = useMemo(
    () => schemaQuery.data?.modules ?? [],
    [schemaQuery.data],
  );
  const presets = schemaQuery.data?.presets;

  const totalAvailablePermissions = useMemo(
    () => modules.reduce((acc, m) => acc + m.actions.length, 0),
    [modules],
  );

  const createMutation = useMutation({
    mutationFn: async (payload: {
      full_name: string;
      email: string;
      password?: string;
      role: UserRole;
      permissions: PermissionMap;
    }) => (await api.post<UserProfile>('/users/', payload)).data,
    onSuccess: (created) => {
      queryClient.invalidateQueries({ queryKey: ['users'] });
      setModalMode(null);
      setFeedback({ type: 'success', text: `User ${created.full_name} added.` });
    },
    onError: (err) => {
      setFeedback({ type: 'error', text: getApiErrorMessage(err, 'Could not add user.') });
    },
  });

  const updateMutation = useMutation({
    mutationFn: async ({
      id,
      payload,
    }: {
      id: number;
      payload: {
        full_name: string;
        role: UserRole;
        is_active: boolean;
        password?: string;
        permissions: PermissionMap;
      };
    }) => (await api.put<UserProfile>(`/users/${id}`, payload)).data,
    onSuccess: (updated) => {
      queryClient.invalidateQueries({ queryKey: ['users'] });
      setModalMode(null);
      setEditingUser(null);
      setFeedback({ type: 'success', text: `Updated permissions for ${updated.full_name}.` });
    },
    onError: (err) => {
      setFeedback({ type: 'error', text: getApiErrorMessage(err, 'Could not update user.') });
    },
  });

  const deleteMutation = useMutation({
    mutationFn: async (id: number) => {
      await api.delete(`/users/${id}`);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['users'] });
      setDeleteTarget(null);
      setFeedback({ type: 'success', text: 'User removed.' });
    },
    onError: (err) => {
      setDeleteTarget(null);
      setFeedback({ type: 'error', text: getApiErrorMessage(err, 'Could not remove user.') });
    },
  });

  const openCreateModal = () => {
    setFeedback(null);
    const defaultRole: UserRole = 'staff';
    setEditingUser(null);
    setForm({
      full_name: '',
      email: '',
      password: '',
      role: defaultRole,
      is_active: true,
      permissions: clonePermissions(presets?.[defaultRole]),
    });
    setModalMode('create');
  };

  const openEditModal = (user: UserProfile) => {
    setFeedback(null);
    setEditingUser(user);
    setForm({
      full_name: user.full_name,
      email: user.email,
      password: '',
      role: user.role,
      is_active: user.is_active !== false,
      permissions: clonePermissions(user.permissions ?? presets?.[user.role]),
    });
    setModalMode('edit');
  };

  const handleRoleChange = (role: UserRole) => {
    setForm((prev) => ({
      ...prev,
      role,
      permissions: clonePermissions(presets?.[role] ?? prev.permissions),
    }));
  };

  const togglePermission = (moduleKey: string, action: string) => {
    setForm((prev) => ({
      ...prev,
      permissions: {
        ...prev.permissions,
        [moduleKey]: {
          ...(prev.permissions[moduleKey] ?? {}),
          [action]: !prev.permissions[moduleKey]?.[action],
        },
      },
    }));
  };

  const setAllPermissions = (enabled: boolean) => {
    const next: PermissionMap = {};
    for (const mod of modules) {
      next[mod.key] = {};
      for (const action of mod.actions) {
        next[mod.key][action] = enabled;
      }
    }
    setForm((prev) => ({ ...prev, permissions: next }));
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (modalMode === 'create') {
      createMutation.mutate({
        full_name: form.full_name.trim(),
        email: form.email.trim(),
        ...(form.password.trim() ? { password: form.password } : {}),
        role: form.role,
        permissions: form.permissions,
      });
    } else if (modalMode === 'edit' && editingUser) {
      updateMutation.mutate({
        id: editingUser.id,
        payload: {
          full_name: form.full_name.trim(),
          role: form.role,
          is_active: form.is_active,
          ...(form.password.trim() ? { password: form.password } : {}),
          permissions: form.permissions,
        },
      });
    }
  };

  const users = usersQuery.data ?? [];
  const isSaving = createMutation.isPending || updateMutation.isPending;

  return (
    <div className="page-grid">
      <section className="page-hero">
        <div>
          <p className="eyebrow">Settings · Access control</p>
          <h1 className="page-title">Users &amp; Permissions</h1>
          <p className="section-copy">
            Manage access for {companyQuery.data?.name || 'the selected company'}. Users you add here are assigned to this company; switch companies to manage another team.
          </p>
        </div>
        {canCreate && (
          <div className="page-hero__aside">
            <button type="button" className="button button--primary" onClick={openCreateModal}>
              <Plus size={16} aria-hidden="true" />
              <span>Add user</span>
            </button>
          </div>
        )}
      </section>

      {feedback && (
        <div
          className={`notice ${feedback.type === 'error' ? 'notice--danger' : 'notice--success'}`}
          role="status"
        >
          {feedback.text}
        </div>
      )}

      <section className="card">
        <div className="panel__header">
          <div>
            <h2 className="nav-panel__title">Team members</h2>
            <p className="muted-text">
              {users.length} {users.length === 1 ? 'user' : 'users'} configured
            </p>
          </div>
        </div>

        {usersQuery.isLoading ? (
          <div className="empty-state">Loading users…</div>
        ) : users.length === 0 ? (
          <div className="empty-state">No users found.</div>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th scope="col">User</th>
                  <th scope="col">Company access</th>
                  <th scope="col">Role</th>
                  <th scope="col">Status</th>
                  <th scope="col">Permissions</th>
                  <th scope="col" className="table-actions-col">Actions</th>
                </tr>
              </thead>
              <tbody>
                {users.map((u) => {
                  const isSelf = u.email.toLowerCase() === (userEmail ?? '').toLowerCase();
                  const enabledCount = countEnabledPermissions(u.permissions);
                  return (
                    <tr key={u.id}>
                      <td>
                        <div className="user-cell">
                          <strong>{u.full_name}</strong>
                          {isSelf && <span className="pill pill--accent">You</span>}
                          <div className="muted-text">{u.email}</div>
                        </div>
                      </td>
                      <td>{u.company_name ? `${u.company_name} (#${u.company_id})` : 'All companies'}</td>
                      <td>
                        <span className={`pill pill--role-${u.role}`}>{u.role}</span>
                      </td>
                      <td>
                        {u.is_active !== false ? (
                          <span className="pill pill--success">
                            <UserCheck size={12} aria-hidden="true" /> Active
                          </span>
                        ) : (
                          <span className="pill pill--muted">
                            <UserX size={12} aria-hidden="true" /> Inactive
                          </span>
                        )}
                      </td>
                      <td>
                        <span className="muted-text">
                          <Shield size={13} aria-hidden="true" style={{ verticalAlign: 'middle', marginRight: 4 }} />
                          {totalAvailablePermissions > 0
                            ? `${enabledCount} / ${totalAvailablePermissions} enabled`
                            : `${enabledCount} enabled`}
                        </span>
                      </td>
                      <td className="table-actions-col">
                        <div className="button-row">
                          {canEdit && (
                            <button
                              type="button"
                              className="button button--ghost button--small"
                              onClick={() => openEditModal(u)}
                            >
                              <Pencil size={14} aria-hidden="true" />
                              <span>Edit</span>
                            </button>
                          )}
                          {canDelete && !isSelf && (
                            <button
                              type="button"
                              className="button button--ghost button--small button--danger-text"
                              onClick={() => setDeleteTarget(u)}
                            >
                              <Trash2 size={14} aria-hidden="true" />
                              <span>Remove</span>
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {modalMode && (
        <div className="modal-backdrop" role="presentation" onClick={() => !isSaving && setModalMode(null)}>
          <div
            className="modal-card modal-card--wide"
            role="dialog"
            aria-modal="true"
            aria-labelledby="user-modal-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="modal-header">
              <h2 id="user-modal-title" className="nav-panel__title">
                {modalMode === 'create' ? 'Add user' : `Edit ${editingUser?.full_name ?? 'user'}`}
              </h2>
              <button
                type="button"
                className="button button--ghost button--small"
                onClick={() => setModalMode(null)}
                disabled={isSaving}
                aria-label="Close modal"
              >
                ✕
              </button>
            </div>

            <form onSubmit={handleSubmit} className="stack">
              {modalMode === 'create' ? (
                <p className="muted-text">
                  The user will be added to {companyQuery.data?.name || 'the selected company'}. If this email already has an account, its existing name and password are kept.
                </p>
              ) : null}
              <div className="field-grid">
                <label className="field">
                  <span className="field__label">Full name{modalMode === 'create' ? ' (new account)' : ''}</span>
                  <input
                    type="text"
                    required={modalMode === 'edit'}
                    value={form.full_name}
                    onChange={(e) => setForm((p) => ({ ...p, full_name: e.target.value }))}
                    placeholder="e.g. Priya Sharma"
                  />
                </label>

                <label className="field">
                  <span className="field__label">Email address</span>
                  <input
                    type="email"
                    required
                    disabled={modalMode === 'edit'}
                    value={form.email}
                    onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))}
                    placeholder="name@company.com"
                  />
                </label>

                <label className="field">
                  <span className="field__label">
                    {modalMode === 'create' ? 'Password (new account)' : 'New password (optional)'}
                  </span>
                  <input
                    type="password"
                    required={false}
                    minLength={8}
                    value={form.password}
                    onChange={(e) => setForm((p) => ({ ...p, password: e.target.value }))}
                    placeholder={modalMode === 'create' ? 'Minimum 8 characters' : 'Leave blank to keep current'}
                  />
                </label>

                <label className="field">
                  <span className="field__label">Role preset</span>
                  <select
                    value={form.role}
                    onChange={(e) => handleRoleChange(e.target.value as UserRole)}
                  >
                    <option value="staff">Staff (Billing &amp; View)</option>
                    <option value="viewer">Viewer (Read Only)</option>
                    <option value="manager">Manager (Operations)</option>
                    <option value="admin">Admin (Full Access)</option>
                  </select>
                </label>
              </div>

              {modalMode === 'edit' && (
                <label className="checkbox-row">
                  <input
                    type="checkbox"
                    checked={form.is_active}
                    onChange={(e) => setForm((p) => ({ ...p, is_active: e.target.checked }))}
                  />
                  <span>Account is active (uncheck to block sign-in without deleting history)</span>
                </label>
              )}

              <div className="permissions-section">
                <div className="permissions-section__header">
                  <div>
                    <h3 className="permissions-section__title">Module permissions</h3>
                    <p className="muted-text">
                      Customize exactly what this user can view or change.
                    </p>
                  </div>
                  <div className="button-row">
                    <button
                      type="button"
                      className="button button--ghost button--small"
                      onClick={() => setAllPermissions(true)}
                    >
                      Select all
                    </button>
                    <button
                      type="button"
                      className="button button--ghost button--small"
                      onClick={() => setAllPermissions(false)}
                    >
                      Clear all
                    </button>
                    <button
                      type="button"
                      className="button button--ghost button--small"
                      onClick={() => handleRoleChange(form.role)}
                    >
                      Reset to {form.role}
                    </button>
                  </div>
                </div>

                <div className="permissions-matrix">
                  {modules.map((mod) => (
                    <div className="permissions-row" key={mod.key}>
                      <div className="permissions-row__label">{mod.label}</div>
                      <div className="permissions-row__actions">
                        {mod.actions.map((action) => {
                          const checked = Boolean(form.permissions[mod.key]?.[action]);
                          return (
                            <label key={action} className="perm-chip">
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => togglePermission(mod.key, action)}
                              />
                              <span>{ACTION_LABELS[action] ?? action}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="modal-actions">
                <button
                  type="button"
                  className="button button--ghost"
                  onClick={() => setModalMode(null)}
                  disabled={isSaving}
                >
                  Cancel
                </button>
                <button type="submit" className="button button--primary" disabled={isSaving}>
                  {isSaving ? 'Saving…' : modalMode === 'create' ? 'Create user' : 'Save changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {deleteTarget && (
        <div className="modal-backdrop" role="presentation" onClick={() => !deleteMutation.isPending && setDeleteTarget(null)}>
          <div
            className="modal-card"
            role="dialog"
            aria-modal="true"
            aria-labelledby="delete-user-title"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="delete-user-title" className="nav-panel__title">Remove user</h2>
            <p className="section-copy">
              Are you sure you want to remove <strong>{deleteTarget.full_name}</strong> ({deleteTarget.email})?
              They will immediately lose access to GlyteTech-ERP.
            </p>
            <div className="modal-actions">
              <button
                type="button"
                className="button button--ghost"
                onClick={() => setDeleteTarget(null)}
                disabled={deleteMutation.isPending}
              >
                Cancel
              </button>
              <button
                type="button"
                className="button button--danger"
                onClick={() => deleteMutation.mutate(deleteTarget.id)}
                disabled={deleteMutation.isPending}
              >
                {deleteMutation.isPending ? 'Removing…' : 'Remove user'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
