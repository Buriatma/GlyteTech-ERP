import { FormEvent, useEffect, useRef, useState } from 'react';
import { Camera, ChevronDown, CircleUserRound, KeyRound, LogOut, Save, Settings, ShieldCheck, UserRound, X } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import api, { getApiErrorMessage } from '../api/client';
import { fetchMe } from '../api/auth';
import { useAuth } from '../context/AuthContext';
import type { UserProfile } from '../types/api';

const EMPTY_PROFILE = { full_name: '', phone_number: '', birthday: '', address: '', avatar_data: '' };

export default function ProfileMenu() {
  const { isAdmin, canManagePlatform, logout } = useAuth();
  const queryClient = useQueryClient();
  const rootRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const me = useQuery({ queryKey: ['auth-me'], queryFn: fetchMe, retry: false });
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [profile, setProfile] = useState(EMPTY_PROFILE);

  useEffect(() => {
    if (!me.data) return;
    setProfile({
      full_name: me.data.full_name ?? '',
      phone_number: me.data.phone_number ?? '',
      birthday: me.data.birthday ?? '',
      address: me.data.address ?? '',
      avatar_data: me.data.avatar_data ?? '',
    });
  }, [me.data]);

  useEffect(() => {
    if (!open) return;
    const closeOutside = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const closeEscape = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false); };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeEscape);
    };
  }, [open]);

  const displayName = me.data?.full_name || me.data?.email || 'My profile';
  const initials = displayName.split(/[\s@._-]+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase();

  async function choosePhoto(file?: File) {
    if (!file) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      setError('Choose a JPEG, PNG, or WebP photo.');
      return;
    }
    if (file.size > 1_000_000) {
      setError('Photo must be 1 MB or smaller.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      setProfile((current) => ({ ...current, avatar_data: String(reader.result ?? '') }));
      setError('');
    };
    reader.onerror = () => setError('Could not read that photo. Try another file.');
    reader.readAsDataURL(file);
  }

  async function saveProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError('');
    try {
      const response = await api.put<UserProfile>('/auth/me/profile', {
        ...profile,
        full_name: profile.full_name.trim(),
        phone_number: profile.phone_number.trim() || null,
        birthday: profile.birthday || null,
        address: profile.address.trim() || null,
        avatar_data: profile.avatar_data || null,
      });
      queryClient.setQueryData(['auth-me'], response.data);
      await queryClient.invalidateQueries({ queryKey: ['auth-me'] });
      setEditing(false);
    } catch (err) {
      setError(getApiErrorMessage(err, 'Unable to save profile.'));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="profile-menu" ref={rootRef}>
      <button type="button" className="profile-menu__trigger" aria-label={`Open profile menu for ${displayName}`} aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <span className="profile-menu__avatar" aria-hidden="true">
          {me.data?.avatar_data ? <img src={me.data.avatar_data} alt="" /> : initials || <CircleUserRound size={19} />}
        </span>
        <span className="profile-menu__name">{me.data?.full_name || 'My profile'}</span>
        <ChevronDown size={14} aria-hidden="true" />
      </button>
      {open && (
        <div className="profile-menu__dropdown" role="menu">
          <div className="profile-menu__identity">
            <span className="profile-menu__identity-name">{displayName}</span>
            <span className="profile-menu__identity-email">
              {me.data?.email} · {isAdmin ? 'Admin' : 'User'}
            </span>
          </div>
          <button type="button" className="profile-menu__item" role="menuitem" onClick={() => { setEditing(true); setOpen(false); }}>
            <UserRound size={16} aria-hidden="true" /> Edit profile
          </button>
          <Link to="/settings/security" className="profile-menu__item" role="menuitem" onClick={() => setOpen(false)}>
            <KeyRound size={16} aria-hidden="true" /> Change password
          </Link>
          <Link to="/settings" className="profile-menu__item" role="menuitem" onClick={() => setOpen(false)}>
            <Settings size={16} aria-hidden="true" /> Settings
          </Link>
          {canManagePlatform && (
            <Link to="/admin" className="profile-menu__item" role="menuitem" onClick={() => setOpen(false)}>
              <ShieldCheck size={16} aria-hidden="true" /> Platform Console
            </Link>
          )}
          <button
            type="button"
            className="profile-menu__item profile-menu__item--danger"
            role="menuitem"
            onClick={() => { setOpen(false); logout(); }}
          >
            <LogOut size={16} aria-hidden="true" /> Logout
          </button>
        </div>
      )}

      {editing && (
        <div className="profile-dialog-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) setEditing(false); }}>
          <section className="profile-dialog" role="dialog" aria-modal="true" aria-labelledby="profile-dialog-title">
            <header className="profile-dialog__header">
              <div><p className="eyebrow">Your account</p><h2 id="profile-dialog-title">Edit profile</h2></div>
              <button type="button" className="button button--ghost button--small" aria-label="Close profile editor" onClick={() => setEditing(false)}><X size={18} /></button>
            </header>
            <form className="profile-dialog__form" onSubmit={saveProfile}>
              <div className="profile-dialog__photo-row">
                <span className="profile-menu__avatar profile-menu__avatar--large">
                  {profile.avatar_data ? <img src={profile.avatar_data} alt="Profile preview" /> : initials || <CircleUserRound size={28} />}
                </span>
                <div><button type="button" className="button button--secondary button--small" onClick={() => inputRef.current?.click()}><Camera size={15} /> Add photo</button><p className="field-hint">JPEG, PNG, or WebP · up to 1 MB</p></div>
                <input ref={inputRef} hidden type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => { void choosePhoto(event.target.files?.[0]); event.target.value = ''; }} />
                {profile.avatar_data && <button type="button" className="button button--ghost button--small" onClick={() => setProfile((value) => ({ ...value, avatar_data: '' }))}>Remove</button>}
              </div>
              <div className="field-grid">
                <div className="field field--full"><label htmlFor="profile-name">Name</label><input className="input" id="profile-name" required maxLength={120} value={profile.full_name} onChange={(event) => setProfile((value) => ({ ...value, full_name: event.target.value }))} /></div>
                <div className="field"><label htmlFor="profile-phone">Phone number</label><input className="input" id="profile-phone" type="tel" maxLength={40} value={profile.phone_number} onChange={(event) => setProfile((value) => ({ ...value, phone_number: event.target.value }))} /></div>
                <div className="field"><label htmlFor="profile-birthday">Birthday</label><input className="input" id="profile-birthday" type="date" value={profile.birthday} onChange={(event) => setProfile((value) => ({ ...value, birthday: event.target.value }))} /></div>
                <div className="field field--full"><label htmlFor="profile-address">Address</label><textarea className="input" id="profile-address" rows={3} maxLength={1000} value={profile.address} onChange={(event) => setProfile((value) => ({ ...value, address: event.target.value }))} /></div>
              </div>
              {error && <p className="profile-dialog__error" role="alert">{error}</p>}
              <footer className="profile-dialog__footer"><button type="button" className="button button--ghost" onClick={() => setEditing(false)}>Cancel</button><button type="submit" className="button button--primary" disabled={saving}><Save size={15} /> {saving ? 'Saving…' : 'Save profile'}</button></footer>
            </form>
          </section>
        </div>
      )}
    </div>
  );
}
