import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { Check, X } from 'lucide-react';
import api from '../api/client';
import { canStartTour, INVOICE_PATH } from '../features/firstInvoiceTour/tourSteps';
import { useAuthStore } from '../store/useAuthStore';
import { useFirstInvoiceTourStore } from '../store/useFirstInvoiceTourStore';
import type { CompanyAccount, CompanyProfile, DashboardMetrics, PaginatedLedgers } from '../types/api';
import { COMPANY_ADDRESS_PATH, hasCompanyAddress } from '../utils/companySetup';
import {
  activeCompanyId,
  getStartedStatus,
  getStartedTitle,
  isGetStartedComplete,
  readGetStartedDismissed,
  shouldRunGetStarted,
  writeGetStartedDismissed,
  type GetStartedFacts,
  type GetStartedStatus,
} from '../utils/getStarted';

const STEPS: Array<{
  id: keyof GetStartedStatus;
  title: string;
  copy: string;
  to: string;
  action: string;
  optional?: boolean;
}> = [
  { id: 'address', title: 'Add your business address', copy: 'Printed on every bill. Needed for e-way bills.', to: COMPANY_ADDRESS_PATH, action: 'Add address' },
  { id: 'customer', title: 'Add a customer', copy: 'Who you sell to.', to: '/invoices?add=customer', action: 'Add customer' },
  {
    id: 'product',
    title: 'Add a product',
    copy: 'What you sell. Counting its stock is optional.',
    to: '/invoices?add=product',
    action: 'Add a product',
  },
  { id: 'invoice', title: 'Create your first invoice', copy: 'Needs a customer and a product.', to: '/invoices', action: 'Create invoice' },
  {
    id: 'bank',
    title: 'Add your bank details',
    copy: 'So they print on your invoices.',
    to: '/cash-bank/accounts',
    action: 'Add bank account',
    optional: true,
  },
];

type Props = {
  status: GetStartedStatus;
  onDismiss: () => void;
  /** Starts the walkthrough. Left out for people who could not finish it. */
  onStartTour?: () => void;
};

/** Presentational half: renders nothing once the required steps are done. */
export function GetStartedCard({ status, onDismiss, onStartTour }: Props) {
  if (isGetStartedComplete(status)) return null;

  return (
    <section className="panel stack get-started" aria-labelledby="get-started-title">
      <div className="panel__header">
        <div>
          <p className="eyebrow">Get started</p>
          <h2 className="nav-panel__title" id="get-started-title">{getStartedTitle(status)}</h2>
        </div>
        <button
          type="button"
          className="button button--ghost button--icon"
          onClick={onDismiss}
          title="Hide this checklist"
          aria-label="Hide this checklist"
        >
          <X size={16} />
        </button>
      </div>

      <ol className="get-started__list">
        {STEPS.map((step) => {
          const done = status[step.id];
          return (
            <li key={step.id} className={`get-started__step${done ? ' get-started__step--done' : ''}`}>
              <span className="get-started__mark" aria-hidden="true">{done ? <Check size={14} /> : null}</span>
              <div className="get-started__text">
                <strong>
                  {step.title}
                  {step.optional ? <span className="get-started__optional"> (optional)</span> : null}
                </strong>
                <span className="table-subtext">{done ? 'Done' : step.copy}</span>
              </div>
              {done ? null : (
                <Link to={step.to} className="button button--secondary button--small">{step.action}</Link>
              )}
            </li>
          );
        })}
      </ol>

      {onStartTour ? (
        <p className="table-subtext">
          New to this?{' '}
          <button type="button" className="link-button" onClick={onStartTour}>Walk me through it</button>
        </p>
      ) : null}
    </section>
  );
}

/**
 * Looks up what the dashboard metrics cannot say (customers, bank accounts) and
 * only while the card can still appear. The company profile shares the sidebar's
 * cached query. Dismissed or fully configured companies make no extra lookups.
 */
export default function GetStartedChecklist({ metrics }: { metrics: DashboardMetrics | null }) {
  const [companyId] = useState(activeCompanyId);
  const [dismissed, setDismissed] = useState(() => readGetStartedDismissed(companyId));
  const [facts, setFacts] = useState<GetStartedFacts | null>(null);
  const companyQuery = useQuery({
    queryKey: ['company-setup-required'],
    queryFn: async () => (await api.get<CompanyProfile>('/company/')).data,
    retry: false,
  });
  const run = shouldRunGetStarted(metrics, dismissed, companyQuery.isSuccess ? hasCompanyAddress(companyQuery.data) : null);
  const companyRole = useAuthStore((state) => state.companyRole);
  const startTour = useFirstInvoiceTourStore((state) => state.start);
  const navigate = useNavigate();

  useEffect(() => {
    if (!run) return;
    let active = true;
    // A failed lookup leaves the step unticked rather than hiding the card.
    const count = (req: Promise<number>) => req.catch(() => null);
    void Promise.all([
      count(api.get<PaginatedLedgers>('/ledgers/', { params: { page_size: 1 } }).then((r) => r.data.total)),
      count(api.get<CompanyAccount[]>('/company-accounts/').then((r) => r.data.filter((a) => a.account_type === 'bank').length)),
    ]).then(([ledgerCount, bankAccountCount]) => {
      if (active) setFacts({ ledgerCount, bankAccountCount });
    });
    return () => {
      active = false;
    };
  }, [run]);

  if (!run || !metrics || !facts) return null;

  return (
    <GetStartedCard
      status={getStartedStatus(metrics, { ...facts, companyAddress: companyQuery.data?.address })}
      onStartTour={
        canStartTour(companyRole)
          ? () => {
              startTour();
              navigate(INVOICE_PATH);
            }
          : undefined
      }
      onDismiss={() => {
        writeGetStartedDismissed(companyId);
        setDismissed(true);
      }}
    />
  );
}
