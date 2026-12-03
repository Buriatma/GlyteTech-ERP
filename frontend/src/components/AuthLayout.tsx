import { useEffect } from 'react';
import { motion } from 'framer-motion';
import { BellRing, Boxes, FileText, ShieldCheck, Wallet, Wrench } from 'lucide-react';

type AuthLayoutProps = {
  /** Browser tab title, without the app name. */
  title: string;
  children: React.ReactNode;
};

const FEATURES = [
  {
    icon: FileText,
    tag: 'GST & Billing',
    title: 'GST Invoices & E-Way',
    copy: 'Auto CGST/SGST/IGST, GSTR-1, GSTR-2B ITC & GSTR-3B exports.',
  },
  {
    icon: Wallet,
    tag: 'Accounting',
    title: 'Double-Entry Books',
    copy: 'Live P&L, Trial Balance, Balance Sheet, Journal & Cash/Bank.',
  },
  {
    icon: Wrench,
    tag: 'Service Desk',
    title: 'Job Sheets & AMC',
    copy: 'Device repairs, parts, technician payouts & AMC renewals.',
  },
  {
    icon: BellRing,
    tag: 'Automation',
    title: 'WhatsApp & Email',
    copy: 'Scheduled overdue reminders, ledger emails & share links.',
  },
  {
    icon: Boxes,
    tag: 'Inventory',
    title: 'Stock, BOM & Serials',
    copy: 'Multi-unit stock, manufacturing BOM & IMEI warranty tracking.',
  },
  {
    icon: ShieldCheck,
    tag: 'Enterprise',
    title: 'Roles & Backups',
    copy: 'Granular Admin/Manager/Staff roles & 1-click Neon DB backups.',
  },
];

/** The two-column frame shared by the login, sign-up and password recovery pages. */
export default function AuthLayout({ title, children }: AuthLayoutProps) {
  useEffect(() => {
    document.title = `${title} | GlyteTech-ERP`;
  }, [title]);

  return (
    <div className="login-page">
      <motion.div
        className="login-shell"
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.4, ease: 'easeOut' }}
      >
        <section className="login-hero">
          <div className="login-hero__topline">
            <a className="login-brand" href="https://glyte.tech" target="_blank" rel="noreferrer" aria-label="GlyteTech home">
              <img className="login-brand__mark" src="https://ik.imagekit.io/ecuuhbi4w/favicon.png?updatedAt=1745346751624" alt="GlyteTech" />
              <span className="login-brand__copy">
                <strong>GlyteTech-ERP</strong>
                <span>GLYTETECH ENGINEERING</span>
              </span>
            </a>
            <span className="login-hero__status"><i aria-hidden="true" /> System online</span>
          </div>

          <motion.p
            className="eyebrow login-hero__eyebrow"
            initial={{ opacity: 0, x: -10 }}
            animate={{ opacity: 1, x: 0 }}
            transition={{ delay: 0.08, duration: 0.3 }}
          >
            GlyteTech Engineering · Navi Mumbai
          </motion.p>
          <motion.h1
            className="login-hero__title"
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.14, duration: 0.36 }}
          >
            One ERP. <span className="login-hero__title-accent">Zero friction.</span>
          </motion.h1>
          <motion.p
            className="section-copy"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.2, duration: 0.35 }}
          >
            Empowering businesses with GST billing, double-entry accounting, hardware repair job sheets,
            and cloud engineering — Seawoods &amp; Ulwe, Navi Mumbai.
          </motion.p>

          <div className="login-hero__grid">
            {FEATURES.map((feat, idx) => {
              const Icon = feat.icon;
              return (
                <motion.div
                  key={feat.tag}
                  className="login-metric"
                  initial={{ opacity: 0, y: 14 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ delay: 0.18 + idx * 0.05, duration: 0.32 }}
                  whileHover={{ y: -3 }}
                >
                  <div className="login-metric__head">
                    <span className="login-metric__icon" aria-hidden="true">
                      <Icon size={15} />
                    </span>
                    <p className="eyebrow">{feat.tag}</p>
                  </div>
                  <strong>{feat.title}</strong>
                  <p className="muted-text">{feat.copy}</p>
                </motion.div>
              );
            })}
          </div>

          <div className="login-hero__footer">
            <a className="login-hero__site-link" href="https://glyte.tech" target="_blank" rel="noreferrer">
              glyte.tech <span aria-hidden="true">↗</span>
            </a>
            <span className="login-hero__dot" aria-hidden="true">·</span>
            <a className="login-hero__site-link" href="mailto:info@glyte.tech">info@glyte.tech</a>
            <span className="login-hero__dot" aria-hidden="true">·</span>
            <a className="login-hero__site-link" href="tel:+918879983939">+91 88799 83939</a>
          </div>
        </section>

        <motion.div
          initial={{ opacity: 0, scale: 0.98, y: 12 }}
          animate={{ opacity: 1, scale: 1, y: 0 }}
          transition={{ delay: 0.12, duration: 0.34, ease: 'easeOut' }}
          className="login-card stack"
        >
          {children}
        </motion.div>
      </motion.div>
    </div>
  );
}
