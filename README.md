<div align="center">

<a href="https://books.glyte.tech">
  <img src="docs/assets/hero-banner.svg" alt="GlyteTech-ERP Animated Banner" width="100%" />
</a>

<br />

[![Live App](https://img.shields.io/badge/Live_App-books.glyte.tech-10b981?style=for-the-badge&logo=rocket&logoColor=white)](https://books.glyte.tech)
[![Website](https://img.shields.io/badge/GlyteTech-glyte.tech-0f172a?style=for-the-badge&logo=vercel&logoColor=10b981)](https://glyte.tech)
[![Support](https://img.shields.io/badge/Email-info@glyte.tech-06b6d4?style=for-the-badge&logo=gmail&logoColor=white)](mailto:info@glyte.tech)
[![WhatsApp](https://img.shields.io/badge/Phone_+91_88799839393-25D366?style=for-the-badge&logo=whatsapp&logoColor=white)](tel:+9188799839393)

<br />

[![FastAPI](https://img.shields.io/badge/Backend-FastAPI-009688?style=flat-square&logo=fastapi)](https://fastapi.tiangolo.com/)
[![React + TypeScript](https://img.shields.io/badge/Frontend-React_18_+_TS-3178C6?style=flat-square&logo=react)](https://react.dev/)
[![PostgreSQL](https://img.shields.io/badge/Database-PostgreSQL_/_Neon-4169E1?style=flat-square&logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![MCP Ready](https://img.shields.io/badge/AI-MCP_Server-8b5cf6?style=flat-square&logo=anthropic&logoColor=white)](#-api-mcp--ai-integrations)
[![License: MIT](https://img.shields.io/badge/License-MIT-10b981?style=flat-square)](LICENSE)

</div>

---

> [!TIP]
> **Built for Indian Businesses, IT & CCTV Integrators, Repair Centres, Traders & Manufacturers.**
> Run it in the cloud on **PostgreSQL / Neon**, deploy via **Docker** on your own VPS, or run **100% offline** across your shop's local Wi-Fi / LAN.

---

## Interactive Architecture Flow

<div align="center">
  <img src="docs/assets/architecture-flow.svg" alt="GlyteTech-ERP Animated Architecture Flow" width="100%" />
</div>

---

## Explore Every Module *(Click to Expand)*

<details open>
<summary><strong>1. GST Billing, POS &amp; Sales Pipeline</strong> — Invoices, Quotations, Challans, Credit Notes &amp; E-Way Bill</summary>

- **Sales & Purchase Invoices**: Drag-and-drop & up/down line reordering, per-line and bill-level discounts, rich-text item descriptions, automatic CGST/SGST/IGST & round-off, cancel/restore/duplicate, and quick row actions.
- **Quotations & Proforma Invoices**: Dedicated numbering series with 1-click conversion into tax invoices.
- **Delivery Challans**: Track outward/inward goods movement and convert directly to invoices.
- **Credit & Debit Notes**: Linked invoice adjustments with automatic stock and party ledger reversals.
- **Custom Series & Financial Years**: Multi-prefix numbering (`INV-2026-27/...`) with financial year rollover.
- **E-Way Bill JSON**: Generate GSTN-ready E-Way Bill JSON payloads directly from invoices and challans.

</details>

<details>
<summary><strong>2. Branded PDF Engine &amp; Live Public Share Links</strong> — ERPNext-Style Templates, Thermal POS &amp; UPI QR</summary>

- **Multi-Theme PDFs**: GlyteTech Green (`glytetech_innovations`), GlyteTech Blue (`glytetech_blue`), Custom Accent, Classic GST, and **58mm / 80mm Thermal POS** receipts.
- **High-Speed Rendering**: WeasyPrint primary engine with parallel headless Chromium/Thorium multi-copy rendering (`ThreadPoolExecutor`), `xhtml2pdf` fallback, and LRU caching.
- **Mobile-First Share Pages (`/s/{token}`)**: Server-rendered (`script-src 'none'`) public invoice/quotation pages with live UPI QR payment codes, PDF download, and 1-click WhatsApp sharing.

</details>

<details>
<summary><strong>3. GST Compliance &amp; Tax Reporting</strong> — GSTR-1, GSTR-2B, GSTR-3B, TDS &amp; TCS</summary>

- **GSTR-1**: Built-in validation and GSTN-compliant JSON, CSV, and PDF exports (B2B, B2CL, B2CS, CDNR, HSN summary, Document summary).
- **GSTR-2B & ITC Reconciliation**: Match supplier portal filings against recorded purchase bills.
- **GSTR-3B Worksheet**: Consolidated outward/inward tax liability and input credit summary.
- **Tax Ledger, TDS & TCS**: Unified Sales + Purchase tax ledger, TDS deduction tracking, and TCS collected reports.

</details>

<details>
<summary><strong>4. Double-Entry Accounting &amp; Banking</strong> — P&amp;L, Balance Sheet, Contra &amp; Bank Reconciliation</summary>

- **Financial Statements**: Live Profit & Loss, Trial Balance, Balance Sheet, and Cross-Ledger Day Book.
- **Journal & Contra Vouchers**: Manual double-entry vouchers for cash-to-bank deposits, capital, depreciation, and adjustments.
- **Cash & Bank Accounts**: Manage multiple Cash & Bank accounts with UPI VPAs (`upi_vpa`) for dynamic invoice QR codes.
- **Bank Reconciliation & Expenses**: Import bank statement CSVs, auto-match receipts/expenses, and categorize business overheads.

</details>

<details>
<summary><strong>5. Repair Job Sheets, Inventory &amp; Manufacturing (BOM)</strong> — Device Service Desk, Serials &amp; Production</summary>

- **Repair / Service Job Sheets**: Track device intake, PIN/pattern/password, accessories, diagnosis, replacement parts, technician commissions/payouts, and printable customer slips.
- **Real-Time Stock & IMEI/Serial Tracking**: Automatic stock updates across invoices, challans, and credit notes with per-unit serial/IMEI history.
- **Bill of Materials (BOM)**: Define component assemblies and manufacture/produce finished goods.
- **Unified CSV Import & Export**: Bulk import/export Customers, Suppliers, and Products (with HSN/SAC, GST slabs, and opening stock).

</details>

<details>
<summary><strong>6. Parties, Automated Reminders &amp; Communications</strong> — GSTIN Decode, AMC Alerts, Email &amp; WhatsApp</summary>

- **Smart Party Registry**: Auto-decode PAN, State & Party Type from GSTIN (plus live GSTIN lookup when `GSTINCHECK_API_KEY` is configured), separate shipping addresses, and customer/vendor segregations (`Retail`, `Wholesale`, `Enterprise`, `Dealer`, `VIP`).
- **Automated Payment & AMC Reminders**: Scheduled background checks for overdue invoices and expiring AMC contracts.
- **Email & WhatsApp Delivery**: Per-company SMTP (`smtp-configs`) with global platform SMTP fallback (`PLATFORM_SMTP_*`), email delivery logs, and 1-click `wa.me` sharing.

</details>

<details>
<summary><strong>7. Enterprise RBAC, Mobile PWA &amp; Built-in MCP AI</strong> — Multi-Company, Audit Trail &amp; AI Assistants</summary>

- **Multi-Company & Granular RBAC**: Switch across companies under one login with `Admin`, `Manager`, `Staff`, and `Viewer` roles plus per-module permissions (`/settings/users`).
- **Audit Logs & Backups**: Activity audit trail and 1-click PostgreSQL backups.
- **Mobile PWA Shell**: Installable Progressive Web App (`manifest.webmanifest`) with adaptive sidebar, mobile bottom tab bar, and instant HTML invoice preview.
- **Interactive MCP Setup Guide**: Built-in animated 4-step walkthrough inside **Settings -> Connect an AI assistant** to link Claude, ChatGPT, or Cursor via `/mcp`.

</details>

---

## Choose Your Deployment Mode *(Click to Expand)*

<details open>
<summary><strong>Option 1: Docker Setup</strong> — Recommended for VPS &amp; Production</summary>

1. **Clone & configure environment files**
   ```bash
   git clone https://github.com/Buriatma/GlyteTech-ERP.git
   cd GlyteTech-ERP
   cp .env.example .env
   cp backend/.env.example backend/.env.production
   ```
   Update `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` in `.env`, and set `DATABASE_URL` + a strong `SECRET_KEY` in `backend/.env.production`.

2. **Launch Production stack** (PostgreSQL + FastAPI + Nginx Frontend)
   ```bash
   docker compose --profile prod up -d --build
   ```
   - App UI: `http://localhost` (or `https://books.glyte.tech`)
   - Backend API & Swagger: `http://localhost:8000/docs`

3. **Or launch Development stack** (hot-reload on `:5173` & `:8000`)
   ```bash
   cp backend/.env.example backend/.env.development
   docker compose --profile dev up -d --build
   ```

</details>

<details>
<summary><strong>Option 2: Bare-Metal Setup</strong> — Linux / macOS</summary>

**Prerequisites**: Python 3.11+, Node.js 20+, PostgreSQL 15+ (or Neon DB), WeasyPrint libraries or Chrome/Chromium.

```bash
# 1. Backend
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env.development
uvicorn app_main:app --host 0.0.0.0 --port 8000

# 2. Frontend (new terminal)
cd frontend
npm ci
npm run dev -- --host 0.0.0.0 --port 5173
```

</details>

<details>
<summary><strong>Option 3: 100% Offline / Local LAN Setup</strong> — Zero Internet Required</summary>

1. **Create a local PostgreSQL database**
   ```bash
   createdb glytetech_erp
   ```
2. **Configure `backend/.env.production`**
   ```env
   DATABASE_URL=postgresql://postgres:yourpassword@localhost:5432/glytetech_erp
   SECRET_KEY=replace-with-a-long-random-secret
   DEPLOYMENT_MODE=single_tenant
   AUTO_BACKUP_EMAIL_ENABLED=false
   ```
3. **Leave external cloud keys blank** (`GSTINCHECK_API_KEY`, `OAUTH_GOOGLE_*`, `PLATFORM_SMTP_*`). GSTIN checksum/PAN/state decoding, UPI QR codes, PDF rendering, accounting, job sheets, and backups all run 100% locally.
4. **Share over shop Wi-Fi**: Bind backend to `0.0.0.0:8000` and frontend to `0.0.0.0:5173` (or Nginx on `:80`), then open `http://<server-lan-ip>` on any counter PC, tablet, or phone and tap **Add to Home Screen**.

</details>

<details>
<summary><strong>One-Command Update</strong> — Docker &amp; Bare-Metal</summary>

- **Docker (VPS / `docker-compose.deploy.yml`)**:
  ```bash
  git fetch origin && git reset --hard origin/main && docker compose -f docker-compose.deploy.yml up -d --build --force-recreate --remove-orphans
  ```
- **Docker (Standard `docker-compose.yml`)**:
  ```bash
  git fetch origin && git reset --hard origin/main && docker compose --profile prod up -d --build --force-recreate --remove-orphans
  ```
- **Bare-Metal (Linux / macOS)**:
  ```bash
  git pull origin main && (cd backend && .venv/bin/pip install -r requirements.txt) && (cd frontend && npm ci && npm run build)
  ```

</details>

---

## Project Structure & Environment Reference

<details>
<summary><strong>Repository Layout &amp; Key Environment Variables</strong></summary>

```text
.
├── backend/                  # FastAPI + SQLAlchemy + PostgreSQL backend
│   ├── app_main.py           # Entry point & API router registration
│   └── src/
│       ├── api/routes/       # REST endpoints (invoices, ledgers, gstr3b, job_sheets, bom, etc.)
│       ├── core/             # Config, security, DB, Row-Level Security & dependencies
│       ├── models/           # SQLAlchemy ORM models
│       ├── schemas/          # Pydantic schemas
│       └── services/         # PDF engine, mail, GST exports, reminders, share pages
├── frontend/                 # React 18 + TypeScript + Vite SPA & PWA
│   ├── public/               # Icons, manifest.webmanifest, static assets
│   ├── src/                  # API client, components, pages, Zustand stores
│   └── tests/                # Vitest unit & SSR component tests
├── docs/assets/              # Animated SVG banners & architecture diagrams
├── guide/                    # VitePress documentation source
└── .github/workflows/        # CI (backend, frontend, e2e) & VPS auto-deploy
```

| Variable | Purpose |
| :--- | :--- |
| `DATABASE_URL` | PostgreSQL / Neon connection string |
| `SECRET_KEY` | JWT & session signing secret |
| `DEPLOYMENT_MODE` | `single_tenant` or `multi_tenant` |
| `PLATFORM_SMTP_HOST` / `PORT` / `USER` / `PASSWORD` / `FROM_EMAIL` | Global fallback SMTP when per-company SMTP is unset |
| `GSTINCHECK_API_KEY` | Optional live GSTIN business name & address lookup |
| `SHARE_AD_*` | Optional banner/CTA configuration for `/s/{token}` public share pages |

</details>

---

## Testing & Verification

```bash
# Frontend tests & production build
cd frontend && npm test -- --run && npm run build

# Backend tests (requires PostgreSQL; see CONTRIBUTING.md)
cd backend && .venv/bin/python -m pytest tests/ -v
```

---

## API, MCP & AI Integrations

- **Interactive Swagger Docs**: `/docs` when the backend is running.
- **Scoped API Keys**: Generate keys in **Settings -> API Keys**.
- **Built-in MCP Server (`/mcp`)**: Connect Claude, ChatGPT, or Cursor with OAuth consent and an interactive 4-step walkthrough built right into the app.

---

<div align="center">

Engineered with precision by **[GlyteTech](https://glyte.tech)** · `info@glyte.tech` · `+91 88799839393` · Licensed under [MIT](LICENSE)

</div>
