import { useEffect } from 'react';
import { motion } from 'framer-motion';

type AuthLayoutProps = {
  /** Browser tab title, without the app name. */
  title: string;
  children: React.ReactNode;
};

/** The two-column frame shared by the login, sign-up and password recovery pages. */
export default function AuthLayout({ title, children }: AuthLayoutProps) {
  useEffect(() => {
    document.title = `${title} | GlyteTech-ERP`;
  }, [title]);

  return (
    <div className="login-page">
      <motion.div
        className="login-shell"
        initial={{ opacity: 0, y: 24 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.35, ease: 'easeOut' }}
      >
        <section className="login-hero">
          <div className="login-hero__topline">
            <a className="login-brand" href="https://glyte.tech" target="_blank" rel="noreferrer" aria-label="GlyteTech home">
              <img className="login-brand__mark" src="/favicon.svg" alt="" />
              <span className="login-brand__copy">
                <strong>GlyteTech</strong>
                <span>BUSINESS SYSTEMS</span>
              </span>
            </a>
            <span className="login-hero__status"><i aria-hidden="true" /> System online</span>
          </div>
          <p className="eyebrow login-hero__eyebrow">Premium business systems · Navi Mumbai</p>
          <h1 className="login-hero__title">Your business, in sync.</h1>
          <p className="section-copy">
            GST billing, inventory, repairs, and accounts in one secure workspace, engineered for
            the way your team works.
          </p>

          <div className="login-hero__grid">
            <div className="login-metric">
              <p className="eyebrow">GST</p>
              <strong>GST-ready tax invoices</strong>
              <p className="muted-text">CGST and SGST, or IGST for sales to another state, worked out automatically.</p>
            </div>
            <div className="login-metric">
              <p className="eyebrow">Sharing</p>
              <strong>Send on WhatsApp or email</strong>
              <p className="muted-text">Get an invoice to your customer without printing or scanning it.</p>
            </div>
            <div className="login-metric">
              <p className="eyebrow">Stock</p>
              <strong>Track your stock</strong>
              <p className="muted-text">Every invoice updates your stock, so you can see what is left.</p>
            </div>
            <div className="login-metric">
              <p className="eyebrow">Payments</p>
              <strong>See who owes you</strong>
              <p className="muted-text">Track unpaid and overdue invoices, and remind customers on WhatsApp.</p>
            </div>
          </div>
          <a className="login-hero__site-link" href="https://glyte.tech" target="_blank" rel="noreferrer">
            Engineered by GlyteTech <span aria-hidden="true">↗</span>
          </a>
        </section>

        <motion.div
          initial={{ opacity: 0, scale: 0.98 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ delay: 0.08, duration: 0.28 }}
          className="login-card stack"
        >
          {children}
        </motion.div>
      </motion.div>
    </div>
  );
}
