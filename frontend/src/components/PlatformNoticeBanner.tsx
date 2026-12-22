import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, Megaphone } from 'lucide-react';
import { Link } from 'react-router-dom';
import api from '../api/client';
import { useAuth } from '../context/AuthContext';

interface PublicNotice {
  announcement_enabled: boolean;
  announcement_message: string | null;
  announcement_level: 'info' | 'warning' | 'success';
  maintenance_mode: boolean;
  maintenance_message: string | null;
}

interface BillingPlanState {
  current: {
    expiry_state?: 'active' | 'grace' | 'expired';
    grace_days_left?: number;
  };
}

export default function PlatformNoticeBanner() {
  const { isAuthenticated } = useAuth();

  const noticeQuery = useQuery({
    queryKey: ['platform-notice'],
    queryFn: async () => (await api.get<PublicNotice>('/auth/platform-notice')).data,
    staleTime: 60_000,
    retry: false,
  });

  const billingQuery = useQuery({
    queryKey: ['billing', 'plans'],
    queryFn: async () => (await api.get<BillingPlanState>('/billing/plans')).data,
    enabled: isAuthenticated,
    staleTime: 60_000,
    retry: false,
  });

  const data = noticeQuery.data;
  const expiryState = billingQuery.data?.current?.expiry_state;
  const graceDays = billingQuery.data?.current?.grace_days_left ?? 0;

  return (
    <>
      {data?.maintenance_mode && (
        <div className="platform-notice-banner platform-notice-banner--warning" role="alert">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>
            <strong>Maintenance Mode:</strong>{' '}
            {data.maintenance_message || 'System maintenance is in progress.'}
          </span>
        </div>
      )}

      {data?.announcement_enabled && data.announcement_message && (
        <div
          className={`platform-notice-banner platform-notice-banner--${data.announcement_level || 'info'}`}
          role="status"
        >
          <Megaphone size={16} aria-hidden="true" />
          <span>{data.announcement_message}</span>
        </div>
      )}

      {expiryState === 'grace' && (
        <div className="platform-notice-banner platform-notice-banner--warning" role="status">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>
            Your subscription expired — <strong>{graceDays} day(s)</strong> left in your grace period.{' '}
            <Link to="/settings/billing" className="link-button">
              Renew now
            </Link>
          </span>
        </div>
      )}

      {expiryState === 'expired' && (
        <div className="platform-notice-banner platform-notice-banner--warning" role="alert">
          <AlertTriangle size={16} aria-hidden="true" />
          <span>
            <strong>Read-Only + Export Mode:</strong> Your plan has expired (CSV/PDF exports remain unlocked).{' '}
            <Link to="/settings/billing" className="link-button">
              Renew in Plan &amp; Billing
            </Link>
          </span>
        </div>
      )}
    </>
  );
}
