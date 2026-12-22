import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Edit3, KeyRound, LogOut, UserPlus } from 'lucide-react';
import { FormEvent, useState } from 'react';
import { getApiErrorMessage } from '../../api/client';
import {
  assignPlatformTeamMember,
  fetchPlatformTeam,
  forceLogoutPlatformUser,
  revokePlatformTeamMember,
  setPlatformUserPassword,
  updatePlatformTeamMember,
  type PlatformTeamMember,
} from '../../api/superAdmin';

export default function AdminTeamPage() {
  const queryClient = useQueryClient();
  const [notice, setNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [teamEmail, setTeamEmail] = useState('');
  const [teamName, setTeamName] = useState('');
  const [teamPassword, setTeamPassword] = useState('');
  const [teamRole, setTeamRole] = useState<'super_admin' | 'sales' | 'support'>('sales');

  const [editingMember, setEditingMember] = useState<PlatformTeamMember | null>(null);
  const [editName, setEditName] = useState('');
  const [editRole, setEditRole] = useState<'super_admin' | 'sales' | 'support'>('support');
  const [editActive, setEditActive] = useState(true);

  const [resetTarget, setResetTarget] = useState<PlatformTeamMember | null>(null);
  const [tempPassword, setTempPassword] = useState('');

  const teamQuery = useQuery({
    queryKey: ['super-admin', 'team'],
    queryFn: fetchPlatformTeam,
  });

  const assignMutation = useMutation({
    mutationFn: assignPlatformTeamMember,
    onSuccess: (member) => {
      setError(null);
      setNotice(`Added ${member.email} as ${member.platform_role}.`);
      setTeamEmail('');
      setTeamName('');
      setTeamPassword('');
      void queryClient.invalidateQueries({ queryKey: ['super-admin', 'team'] });
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Failed to add platform team member.')),
  });

  const updateMutation = useMutation({
    mutationFn: ({ id, payload }: { id: number; payload: Parameters<typeof updatePlatformTeamMember>[1] }) =>
      updatePlatformTeamMember(id, payload),
    onSuccess: (member) => {
      setError(null);
      setNotice(`Updated ${member.email}.`);
      setEditingMember(null);
      void queryClient.invalidateQueries({ queryKey: ['super-admin', 'team'] });
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Failed to update platform team member.')),
  });

  const revokeMutation = useMutation({
    mutationFn: revokePlatformTeamMember,
    onSuccess: () => {
      setError(null);
      setNotice('Revoked platform role.');
      void queryClient.invalidateQueries({ queryKey: ['super-admin', 'team'] });
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Failed to revoke role.')),
  });

  const forceLogoutMutation = useMutation({
    mutationFn: forceLogoutPlatformUser,
    onSuccess: () => {
      setError(null);
      setNotice('Forced active sessions to log out.');
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Failed to force logout.')),
  });

  const setPasswordMutation = useMutation({
    mutationFn: ({ id, pw }: { id: number; pw: string }) => setPlatformUserPassword(id, pw),
    onSuccess: () => {
      setError(null);
      setNotice('Temporary password updated.');
      setResetTarget(null);
      setTempPassword('');
    },
    onError: (err) => setError(getApiErrorMessage(err, 'Failed to set password.')),
  });

  const handleAssign = (e: FormEvent) => {
    e.preventDefault();
    assignMutation.mutate({
      email: teamEmail.trim(),
      full_name: teamName.trim() || undefined,
      password: teamPassword.trim() || undefined,
      platform_role: teamRole,
    });
  };

  const openEditor = (m: PlatformTeamMember) => {
    setEditingMember(m);
    setEditName(m.full_name);
    setEditRole(m.platform_role);
    setEditActive(m.is_active);
  };

  return (
    <div className="stack">
      <div className="page-head">
        <div>
          <p className="eyebrow">Access Control</p>
          <h1>Platform Team</h1>
          <p className="page-head__sub">
            Manage Super Admin, Sales, and Support operators. Tenant business users stay isolated inside their own companies.
          </p>
        </div>
      </div>

      {notice && <div className="banner banner--success">{notice}</div>}
      {error && <div className="banner banner--error">{error}</div>}

      <form className="surface-card stack" onSubmit={handleAssign}>
        <div className="section-head">
          <div>
            <h2>Add or Promote Platform Operator</h2>
            <p className="table-subtext">
              Grant platform access to an existing verified account, or create a new Sales / Support / Super Admin operator.
            </p>
          </div>
        </div>
        <div className="sa-form-grid">
          <div className="field">
            <label htmlFor="team-email">Operator Email</label>
            <input id="team-email" type="email" className="input" required value={teamEmail} onChange={(e) => setTeamEmail(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="team-name">Full Name (for new account)</label>
            <input id="team-name" className="input" value={teamName} onChange={(e) => setTeamName(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="team-pw">Password (for new account)</label>
            <input id="team-pw" type="password" className="input" value={teamPassword} onChange={(e) => setTeamPassword(e.target.value)} />
          </div>
          <div className="field">
            <label htmlFor="team-role">Platform Role</label>
            <select id="team-role" className="input" value={teamRole} onChange={(e) => setTeamRole(e.target.value as 'super_admin' | 'sales' | 'support')}>
              <option value="sales">Sales (Create businesses, plans, quotas)</option>
              <option value="support">Support (View tenants, audit logs)</option>
              <option value="super_admin">Super Admin (Full platform control)</option>
            </select>
          </div>
        </div>
        <div className="button-row">
          <button type="submit" className="button button--primary" disabled={assignMutation.isPending}>
            <UserPlus size={15} aria-hidden="true" /> {assignMutation.isPending ? 'Saving…' : 'Assign Platform Role'}
          </button>
        </div>
      </form>

      {editingMember && (
        <form
          className="surface-card stack"
          onSubmit={(e) => {
            e.preventDefault();
            updateMutation.mutate({
              id: editingMember.id,
              payload: {
                full_name: editName.trim(),
                platform_role: editRole,
                is_active: editActive,
              },
            });
          }}
        >
          <h2>Edit Operator: {editingMember.email}</h2>
          <div className="sa-form-grid">
            <div className="field">
              <label htmlFor="edit-team-name">Full Name</label>
              <input id="edit-team-name" className="input" required value={editName} onChange={(e) => setEditName(e.target.value)} />
            </div>
            <div className="field">
              <label htmlFor="edit-team-role">Platform Role</label>
              <select
                id="edit-team-role"
                className="input"
                value={editRole}
                onChange={(e) => setEditRole(e.target.value as 'super_admin' | 'sales' | 'support')}
              >
                <option value="sales">Sales</option>
                <option value="support">Support</option>
                <option value="super_admin">Super Admin</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="edit-team-active">Account Status</label>
              <select
                id="edit-team-active"
                className="input"
                value={editActive ? 'active' : 'disabled'}
                onChange={(e) => setEditActive(e.target.value === 'active')}
              >
                <option value="active">Active</option>
                <option value="disabled">Disabled</option>
              </select>
            </div>
          </div>
          <div className="button-row">
            <button type="submit" className="button button--primary" disabled={updateMutation.isPending}>
              {updateMutation.isPending ? 'Saving…' : 'Save Changes'}
            </button>
            <button type="button" className="button button--ghost" onClick={() => setEditingMember(null)}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {resetTarget && (
        <form
          className="surface-card stack"
          onSubmit={(e) => {
            e.preventDefault();
            setPasswordMutation.mutate({ id: resetTarget.id, pw: tempPassword });
          }}
        >
          <h2>Set Temporary Password for {resetTarget.email}</h2>
          <div className="sa-toolbar">
            <input
              type="password"
              className="input"
              required
              minLength={6}
              placeholder="New temporary password (min 6 chars)"
              value={tempPassword}
              onChange={(e) => setTempPassword(e.target.value)}
            />
            <button type="submit" className="button button--primary" disabled={setPasswordMutation.isPending}>
              Save Password
            </button>
            <button type="button" className="button button--ghost" onClick={() => setResetTarget(null)}>
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="surface-card">
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Operator</th>
                <th>Role</th>
                <th>Verified</th>
                <th>Status</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {(teamQuery.data ?? []).map((member) => (
                <tr key={member.id}>
                  <td>
                    <strong>{member.full_name}</strong>
                    <div className="table-subtext">{member.email}</div>
                  </td>
                  <td>
                    <span className="status-pill status-pill--accent">{member.platform_role.toUpperCase()}</span>
                  </td>
                  <td>{member.email_verified ? 'Yes' : 'No'}</td>
                  <td>
                    <span className={`status-pill ${member.is_active ? 'status-pill--success' : 'status-pill--danger'}`}>
                      {member.is_active ? 'Active' : 'Disabled'}
                    </span>
                  </td>
                  <td>
                    <div className="button-row">
                      <button type="button" className="button button--ghost button--small" onClick={() => openEditor(member)}>
                        <Edit3 size={13} aria-hidden="true" /> Edit
                      </button>
                      <button
                        type="button"
                        className="button button--ghost button--small"
                        onClick={() => {
                          setResetTarget(member);
                          setTempPassword('');
                        }}
                      >
                        <KeyRound size={13} aria-hidden="true" /> Password
                      </button>
                      <button
                        type="button"
                        className="button button--ghost button--small"
                        onClick={() => forceLogoutMutation.mutate(member.id)}
                      >
                        <LogOut size={13} aria-hidden="true" /> Force Logout
                      </button>
                      <button
                        type="button"
                        className="button button--ghost button--small"
                        disabled={revokeMutation.isPending}
                        onClick={() => revokeMutation.mutate(member.id)}
                      >
                        Revoke
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
