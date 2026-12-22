import { defineConfig, type HeadConfig } from 'vitepress';

const SITE = 'https://books.glyte.tech/guide';
const SITE_NAME = 'GlyteTech-ERP Guide';
const OG_IMAGE = `${SITE}/og.png`;

/** `sales/invoices.md` → `/sales/invoices`, `ledgers/index.md` → `/ledgers/`, matching `cleanUrls`. */
function pageUrl(relativePath: string): string {
  const path = relativePath.replace(/(^|\/)index\.md$/, '$1').replace(/\.md$/, '');
  return `${SITE}/${path}`;
}

/** Tells search engines what the product is, so the guide can show as a software result. */
const SOFTWARE_JSON_LD = JSON.stringify({
  '@context': 'https://schema.org',
  '@type': 'SoftwareApplication',
  name: 'GlyteTech-ERP',
  applicationCategory: 'BusinessApplication',
  operatingSystem: 'Web, Windows, macOS, Linux, Android, iOS',
  description:
    'Enterprise GST billing & ERP software for Indian businesses: GST invoices, quotations, proformas, WhatsApp Baileys QR, e-invoice IRN, GSTR-1/3B, multi-branch stock, bank reconciliation, and AI assistants.',
  url: 'https://books.glyte.tech',
  downloadUrl: 'https://books.glyte.tech',
  offers: { '@type': 'Offer', price: '0', priceCurrency: 'INR', description: 'Free & Enterprise plans' },
});

export default defineConfig({
  title: SITE_NAME,
  // Short suffix so page titles stay under ~60 characters in search results.
  titleTemplate: ':title | GlyteTech-ERP',
  description: 'How to use GlyteTech-ERP: GST invoices, WhatsApp automation, GSTR-1/3B, multi-branch stock, bank reconciliation, and enterprise security.',
  lang: 'en-IN',
  cleanUrls: true,
  lastUpdated: false,
  sitemap: { hostname: SITE },
  head: [
    ['link', { rel: 'icon', href: '/favicon.svg', type: 'image/svg+xml' }],
    ['meta', { property: 'og:site_name', content: SITE_NAME }],
    ['meta', { property: 'og:type', content: 'website' }],
    ['meta', { property: 'og:locale', content: 'en_IN' }],
    ['meta', { property: 'og:image', content: OG_IMAGE }],
    ['meta', { property: 'og:image:width', content: '1200' }],
    ['meta', { property: 'og:image:height', content: '630' }],
    ['meta', { name: 'twitter:card', content: 'summary_large_image' }],
    ['meta', { name: 'twitter:image', content: OG_IMAGE }],
    ['script', { type: 'application/ld+json' }, SOFTWARE_JSON_LD],
  ],
  // Per-page canonical and share tags. VitePress already writes <title> and the
  // description meta from each page's frontmatter.
  transformHead({ pageData, title, description }): HeadConfig[] {
    if (pageData.isNotFound) return [['meta', { name: 'robots', content: 'noindex' }]];
    const url = pageUrl(pageData.relativePath);
    return [
      ['link', { rel: 'canonical', href: url }],
      ['meta', { property: 'og:url', content: url }],
      ['meta', { property: 'og:title', content: title }],
      ['meta', { property: 'og:description', content: description }],
      ['meta', { name: 'twitter:title', content: title }],
      ['meta', { name: 'twitter:description', content: description }],
    ];
  },
  themeConfig: {
    logo: '/favicon.svg',
    siteTitle: 'GlyteTech-ERP Guide',
    search: { provider: 'local' },
    outline: { level: [2, 3], label: 'On this page' },
    nav: [
      { text: 'Quick start', link: '/getting-started/' },
      { text: 'Enterprise', link: '/settings/enterprise' },
      { text: 'Troubleshooting', link: '/help/faq' },
      { text: 'Open the app', link: 'https://books.glyte.tech' },
    ],
    socialLinks: [{ icon: 'github', link: 'https://github.com/Buriatma/Glyte-ERP' }],
    sidebar: [
      {
        text: 'Getting started',
        items: [
          { text: 'Quick start', link: '/getting-started/' },
          { text: 'Finding your way around', link: '/getting-started/tour' },
          { text: 'Company setup', link: '/getting-started/company-setup' },
          { text: 'Financial years', link: '/getting-started/financial-years' },
          { text: 'Companies, roles and team', link: '/getting-started/team' },
        ],
      },
      {
        text: 'Sales',
        items: [
          { text: 'Invoices', link: '/sales/invoices' },
          { text: 'Send and share', link: '/sales/sending' },
          { text: 'Invoice Feed', link: '/sales/invoice-feed' },
          { text: 'Quotations and proforma', link: '/sales/quotations' },
          { text: 'Delivery challans', link: '/sales/delivery-challans' },
          { text: 'Invoice Dues', link: '/sales/dues' },
          { text: 'Credit and debit notes', link: '/sales/credit-notes' },
          { text: 'Cash and bank', link: '/sales/cash-bank' },
        ],
      },
      {
        text: 'Catalogue',
        items: [
          { text: 'Products and stock', link: '/catalogue/products' },
          { text: 'Serial numbers and IMEIs', link: '/catalogue/serials' },
          { text: 'Manufacturing', link: '/catalogue/manufacturing' },
        ],
      },
      { text: 'Ledgers', items: [{ text: 'Customers and suppliers', link: '/ledgers/' }] },
      {
        text: 'Reports and GST',
        items: [
          { text: 'Dashboard', link: '/reports/dashboard' },
          { text: 'Analytics', link: '/reports/analytics' },
          { text: 'Day Book', link: '/reports/day-book' },
          { text: 'Tax Ledger', link: '/reports/tax-ledger' },
          { text: 'GSTR-1 filing', link: '/reports/gstr1' },
          { text: 'GSTR-3B worksheet', link: '/reports/gstr3b' },
        ],
      },
      { text: 'Marketplace', items: [{ text: 'Trade surplus stock', link: '/marketplace/' }] },
      {
        text: 'Settings',
        items: [
          { text: 'Overview', link: '/settings/' },
          { text: 'Printing and paper size', link: '/settings/printing' },
          { text: 'Email (BYO SMTP)', link: '/settings/email' },
          { text: 'WhatsApp Business QR', link: '/settings/whatsapp' },
          { text: 'Enterprise Controls', link: '/settings/enterprise' },
          { text: 'Backups', link: '/settings/backups' },
        ],
      },
      {
        text: 'Integrations',
        items: [
          { text: 'AI assistants', link: '/integrations/ai-assistants' },
          { text: 'API and API keys', link: '/integrations/api' },
          { text: 'Run your own copy', link: '/integrations/self-hosting' },
        ],
      },
      {
        text: 'Help',
        items: [
          { text: 'Troubleshooting', link: '/help/faq' },
          { text: 'Glossary', link: '/help/glossary' },
          { text: 'Free billing software compared', link: '/help/free-billing-software-comparison' },
          { text: 'Tally alternative', link: '/help/tally-alternative' },
        ],
      },
    ],
    docFooter: { prev: 'Previous', next: 'Next' },
    footer: { message: 'Screenshots show a made-up demo business.', copyright: '© 2026 GlyteTech Innovations. All rights reserved.' },
  },
});
